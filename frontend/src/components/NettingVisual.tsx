interface NettingVisualProps {
    intentCount: number;
    closed: boolean;
    residualRevealed: boolean;
    residualAmount?: string;
    residualIsBuy?: boolean;
    // Real canonical token0/token1 (per DuskpoolIntent.pairKey()'s own
    // ordering -- lower address value wins), NOT just "first token in the UI's
    // dropdown." A single `tokenSymbol` here previously assumed those were the
    // same thing, which is what produced a mislabeled "buy WETH" when the
    // pair's real token0 was USDC.
    token0Symbol?: string;
    token1Symbol?: string;
}

/**
 * Deliberately does NOT show sellFlow/buyFlow magnitude -- those are
 * encrypted on-chain and this app never has plaintext access to them. Before
 * a batch closes and reveals, both sides render as an obscured hatched
 * block. The only thing that ever becomes a real number is the residual,
 * and only after revealResidual() has actually run on-chain.
 */
export function NettingVisual({
    intentCount,
    closed,
    residualRevealed,
    residualAmount,
    residualIsBuy,
    token0Symbol,
    token1Symbol,
}: NettingVisualProps) {
    // residualIsBuy == true: pool nets to BUY token0, paying with token1 --
    // residualAmount is denominated in token1 (spent) in that case, and in
    // token0 (sold) when false. Spelling out both symbols and the full
    // direction avoids the earlier "buy WETH" ambiguity entirely, rather than
    // trying to phrase a single symbol so it reads correctly either way.
    const directionLabel =
        residualIsBuy === undefined
            ? ""
            : residualIsBuy
                ? `pool nets to spend ${residualAmount ?? ""} ${token1Symbol ?? "token1"} buying ${token0Symbol ?? "token0"}`
                : `pool nets to sell ${residualAmount ?? ""} ${token0Symbol ?? "token0"} for ${token1Symbol ?? "token1"}`;

    return (
        <div className="netting-visual">
            <div className="netting-col">
                <div className="netting-label">sell demand</div>
                <div className="netting-block hidden">encrypted</div>
            </div>
            <div className="netting-arrow">⇄</div>
            <div className="netting-col">
                <div className="netting-label">buy demand</div>
                <div className="netting-block hidden">encrypted</div>
            </div>
            <div className="netting-arrow">→</div>
            <div className="netting-col">
                <div className="netting-label">net residual</div>
                {residualRevealed && residualAmount !== undefined ? (
                    <div className="netting-block revealed">{directionLabel}</div>
                ) : closed ? (
                    <div className="netting-block hidden">pending reveal</div>
                ) : (
                    <div className="netting-block hidden">{intentCount} intent{intentCount === 1 ? "" : "s"} queued</div>
                )}
            </div>
        </div>
    );
}
