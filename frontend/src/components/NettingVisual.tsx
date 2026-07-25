interface NettingVisualProps {
    intentCount: number;
    closed: boolean;
    residualRevealed: boolean;
    residualAmount?: string;
    residualIsBuy?: boolean;
    tokenSymbol?: string;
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
    tokenSymbol,
}: NettingVisualProps) {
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
                    <div className="netting-block revealed">
                        {residualIsBuy ? "buy " : "sell "}
                        {residualAmount} {tokenSymbol ?? ""}
                    </div>
                ) : closed ? (
                    <div className="netting-block hidden">pending reveal</div>
                ) : (
                    <div className="netting-block hidden">{intentCount} intent{intentCount === 1 ? "" : "s"} queued</div>
                )}
            </div>
        </div>
    );
}
