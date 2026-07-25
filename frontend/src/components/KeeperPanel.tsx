import { useState } from "react";
import { Contract, type JsonRpcSigner } from "ethers";
import type { Handle, HandleClient } from "@iexec-nox/handle";
import { DEMO_TOKENS, DUSKPOOL_INTENT_ABI, DUSKPOOL_INTENT_ADDRESS } from "../config/contracts";

interface KeeperPanelProps {
    signer: JsonRpcSigner | null;
    handleClient: HandleClient | null;
    onAction?: () => void;
}

const [tokenA, tokenB] = DEMO_TOKENS;

export function KeeperPanel({ signer, handleClient, onAction }: KeeperPanelProps) {
    const [log, setLog] = useState<string[]>([]);
    const [busy, setBusy] = useState<"close" | "reveal" | null>(null);

    function pushLog(line: string) {
        setLog((l) => [line, ...l].slice(0, 12));
    }

    async function handleCloseBatch() {
        if (!signer) return;
        setBusy("close");
        try {
            const contract = new Contract(DUSKPOOL_INTENT_ADDRESS, DUSKPOOL_INTENT_ABI, signer);
            const tx = await contract.closeBatch(tokenA.address, tokenB.address);
            pushLog(`closeBatch sent -- ${tx.hash.slice(0, 10)}...`);
            await tx.wait();
            pushLog(`closeBatch confirmed. Matched flow stays encrypted forever; only the residual is now marked publicly decryptable.`);
            onAction?.();
        } catch (err) {
            pushLog(`closeBatch failed: ${err instanceof Error ? err.message : "unknown error"}`);
        } finally {
            setBusy(null);
        }
    }

    async function handleRevealResidual() {
        if (!signer || !handleClient) return;
        setBusy("reveal");
        try {
            const contract = new Contract(DUSKPOOL_INTENT_ADDRESS, DUSKPOOL_INTENT_ABI, signer);
            const key: string = await contract.pairKey(tokenA.address, tokenB.address);
            const batchId: bigint = await contract.currentBatchId(key);
            const b = await contract.batches(key, batchId);

            if (!b.closed) {
                pushLog("Batch isn't closed yet -- run closeBatch first.");
                return;
            }
            if (b.residualRevealed) {
                pushLog("Residual already revealed for this batch.");
                return;
            }

            pushLog("Fetching decryption proofs from the Nox gateway...");
            // Two separate handles, two separate proofs -- amount and direction
            // are each their own aggregate fact, never an individual user's data.
            const amountResult = await handleClient.publicDecrypt(b.residualAmountHandle as Handle<"uint256">);
            const isBuyResult = await handleClient.publicDecrypt(b.residualIsBuyHandle as Handle<"bool">);

            pushLog(`Proofs received. Revealing residual: ${amountResult.value.toString()} (${isBuyResult.value ? "buy" : "sell"})`);

            const tx = await contract.revealResidual(
                tokenA.address,
                tokenB.address,
                batchId,
                amountResult.decryptionProof,
                isBuyResult.decryptionProof
            );
            pushLog(`revealResidual sent -- ${tx.hash.slice(0, 10)}...`);
            await tx.wait();
            pushLog("revealResidual confirmed on-chain.");
            onAction?.();
        } catch (err) {
            pushLog(`revealResidual failed: ${err instanceof Error ? err.message : "unknown error"}`);
        } finally {
            setBusy(null);
        }
    }

    return (
        <section className="card keeper">
            <div className="card-title">
                <h2>Keeper controls</h2>
                <span className="card-tag">operator</span>
            </div>
            <p className="card-sub">
                Closing a batch computes the net residual entirely on encrypted handles and marks only that residual as
                publicly decryptable. Revealing it fetches a decryption proof off-chain via the Nox gateway, then submits
                that proof on-chain -- this is the only step where anything about the batch becomes plaintext.
            </p>
            <div className="form-actions">
                <button onClick={handleCloseBatch} disabled={!signer || busy !== null}>
                    {busy === "close" ? "Closing..." : "Close batch"}
                </button>
                <button onClick={handleRevealResidual} disabled={!signer || !handleClient || busy !== null}>
                    {busy === "reveal" ? "Revealing..." : "Reveal residual"}
                </button>
            </div>
            {log.length > 0 && (
                <div className="event-feed">
                    {log.map((line, i) => (
                        <div key={i}>{line}</div>
                    ))}
                </div>
            )}
            {!signer && <p className="divider-note">Connect the keeper wallet to use these controls.</p>}
        </section>
    );
}
