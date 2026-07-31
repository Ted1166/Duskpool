import { useEffect, useState, useCallback } from "react";
import { Contract, JsonRpcProvider, formatUnits, type BrowserProvider } from "ethers";
import { DEMO_TOKENS, DUSKPOOL_INTENT_ABI, DUSKPOOL_INTENT_ADDRESS, canonicalOrder } from "../config/contracts";
import { NettingVisual } from "./NettingVisual";

interface BatchExplorerProps {
    provider: BrowserProvider | null;
    refreshKey: number;
}

interface BatchView {
    batchId: bigint;
    intentCount: bigint;
    closed: boolean;
    residualAmount: bigint;
    residualIsBuy: boolean;
    residualRevealed: boolean;
}

// Falls back to a public read-only RPC so batch status is viewable even
// before a wallet is connected.
const READ_ONLY_RPC = "https://ethereum-sepolia-rpc.publicnode.com";

// token0/token1 here means what DuskpoolIntent.pairKey() actually means by
// it (lower address value = token0) -- NOT just "first entry in DEMO_TOKENS".
// For the current WETH/USDC pair these come out reversed from array order,
// since WETH's address is numerically larger than USDC's.
const [tokenA, tokenB] = DEMO_TOKENS;
const [token0, token1] = canonicalOrder(tokenA, tokenB);

export function BatchExplorer({ provider, refreshKey }: BatchExplorerProps) {
    const [batch, setBatch] = useState<BatchView | null>(null);
    const [pairKey, setPairKey] = useState<string | null>(null);
    const [events, setEvents] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const readProvider = provider ?? new JsonRpcProvider(READ_ONLY_RPC);
            const contract = new Contract(DUSKPOOL_INTENT_ADDRESS, DUSKPOOL_INTENT_ABI, readProvider);

            const key: string = await contract.pairKey(tokenA.address, tokenB.address);
            setPairKey(key);

            const batchId: bigint = await contract.currentBatchId(key);
            // currentBatchId starts at 0 and only increments once a batch has ever
            // been opened -- if it's still 0, nothing has happened for this pair yet.
            if (batchId === 0n) {
                setBatch(null);
                return;
            }
            const b = await contract.batches(key, batchId);
            setBatch({
                batchId,
                intentCount: b.intentCount,
                closed: b.closed,
                residualAmount: b.residualAmount,
                residualIsBuy: b.residualIsBuy,
                residualRevealed: b.residualRevealed,
            });

            // Pull recent events for a simple activity feed -- last ~5000 blocks
            // is plenty for a hackathon demo window.
            const currentBlock = await readProvider.getBlockNumber();
            const fromBlock = Math.max(0, currentBlock - 5000);
            const [submitted, closedEvents, revealed] = await Promise.all([
                contract.queryFilter(contract.filters.IntentSubmitted(), fromBlock),
                contract.queryFilter(contract.filters.BatchClosed(), fromBlock),
                contract.queryFilter(contract.filters.ResidualRevealed(), fromBlock),
            ]);
            const lines = [
                ...submitted.map((e) => `intent #${"args" in e ? e.args?.intentId : "?"} submitted (batch ${"args" in e ? e.args?.batchId : "?"})`),
                ...closedEvents.map((e) => `batch ${"args" in e ? e.args?.batchId : "?"} closed -- ${"args" in e ? e.args?.intentCount : "?"} intents netted`),
                ...revealed.map(
                    (e) =>
                        `batch ${"args" in e ? e.args?.batchId : "?"} residual revealed: ${"args" in e ? e.args?.amount?.toString() : "?"} (${"args" in e && e.args?.isBuy ? "buy" : "sell"
                        })`
                ),
            ];
            setEvents(lines.slice(-15).reverse());
        } catch {
            // Read-only view -- fail quietly, this section is non-critical to the
            // rest of the app functioning.
        } finally {
            setLoading(false);
        }
    }, [provider]);

    useEffect(() => {
        load();
        const interval = setInterval(load, 15000);
        return () => clearInterval(interval);
    }, [load, refreshKey]);

    return (
        <section className="card">
            <div className="card-title">
                <h2>Batch status</h2>
                <span className="pill">{tokenA.symbol}/{tokenB.symbol}</span>
            </div>
            <p className="card-sub">
                {loading && !batch ? "Loading..." : "Live view of the current batch for this pair. Sell/buy demand stays obscured until a batch closes and its residual is actually revealed."}
            </p>

            <NettingVisual
                intentCount={batch ? Number(batch.intentCount) : 0}
                closed={batch?.closed ?? false}
                residualRevealed={batch?.residualRevealed ?? false}
                // residualIsBuy == true means the residual is denominated in token1
                // units (pool needs to spend token1 to acquire token0); false means
                // token0 units. Using the matching decimals here, not always
                // tokenA's -- this is the actual bug that produced "buy 0.001 WETH"
                // when the intent was "sell WETH."
                residualAmount={
                    batch ? formatUnits(batch.residualAmount, batch.residualIsBuy ? token1.decimals : token0.decimals) : undefined
                }
                residualIsBuy={batch?.residualIsBuy}
                token0Symbol={token0.symbol}
                token1Symbol={token1.symbol}
            />

            {batch && (
                <div className="batch-row">
                    <span className="batch-meta">batch #{batch.batchId.toString()}</span>
                    <span className={`pill ${batch.residualRevealed ? "revealed" : batch.closed ? "open" : ""}`}>
                        {batch.residualRevealed ? "revealed" : batch.closed ? "closed, pending reveal" : "open"}
                    </span>
                </div>
            )}

            {events.length > 0 && (
                <div className="event-feed">
                    {events.map((line, i) => (
                        <div key={i}>{line}</div>
                    ))}
                </div>
            )}

            {pairKey && <p className="divider-note">pairKey: {pairKey}</p>}
        </section>
    );
}
