import { useState } from "react";
import { Contract, parseUnits, type JsonRpcSigner } from "ethers";
import type { HandleClient } from "@iexec-nox/handle";
import { DEMO_TOKENS, DUSKPOOL_INTENT_ABI, DUSKPOOL_INTENT_ADDRESS } from "../config/contracts";

interface IntentFormProps {
  signer: JsonRpcSigner | null;
  handleClient: HandleClient | null;
  onSubmitted?: () => void;
}

export function IntentForm({ signer, handleClient, onSubmitted }: IntentFormProps) {
  const [tokenInSymbol, setTokenInSymbol] = useState<string>(DEMO_TOKENS[0].symbol);
  const [tokenOutSymbol, setTokenOutSymbol] = useState<string>(DEMO_TOKENS[1].symbol);
  const [amountIn, setAmountIn] = useState("");
  const [minOut, setMinOut] = useState("");
  const [status, setStatus] = useState<{ kind: "idle" | "encrypting" | "sending" | "error" | "success"; message: string }>({
    kind: "idle",
    message: "",
  });

  const tokenIn = DEMO_TOKENS.find((t) => t.symbol === tokenInSymbol)!;
  const tokenOut = DEMO_TOKENS.find((t) => t.symbol === tokenOutSymbol)!;
  const ready = signer && handleClient && amountIn && minOut && tokenIn.symbol !== tokenOut.symbol;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!signer || !handleClient) return;

    try {
      setStatus({ kind: "encrypting", message: "Encrypting intent client-side via Nox..." });

      const amountInWei = parseUnits(amountIn, tokenIn.decimals);
      const minOutWei = parseUnits(minOut, tokenOut.decimals);

      // Both values are encrypted BEFORE anything reaches the network --
      // the plaintext amounts never leave this browser tab.
      const { handle: amtHandle, handleProof: amtProof } = await handleClient.encryptInput(
        amountInWei,
        "uint256",
        DUSKPOOL_INTENT_ADDRESS
      );
      const { handle: minOutHandle, handleProof: minOutProof } = await handleClient.encryptInput(
        minOutWei,
        "uint256",
        DUSKPOOL_INTENT_ADDRESS
      );

      setStatus({ kind: "sending", message: "Submitting encrypted intent on-chain..." });

      const contract = new Contract(DUSKPOOL_INTENT_ADDRESS, DUSKPOOL_INTENT_ABI, signer);
      const tx = await contract.submitIntent(
        tokenIn.address,
        tokenOut.address,
        amtHandle,
        amtProof,
        minOutHandle,
        minOutProof
      );
      await tx.wait();

      setStatus({ kind: "success", message: `Intent submitted -- tx ${tx.hash.slice(0, 10)}...` });
      setAmountIn("");
      setMinOut("");
      onSubmitted?.();
    } catch (err) {
      setStatus({
        kind: "error",
        message: err instanceof Error ? err.message : "Failed to submit intent",
      });
    }
  }

  return (
    <section className="card">
      <div className="card-title">
        <h2>Submit a confidential intent</h2>
      </div>
      <p className="card-sub">
        Your amount and direction are encrypted in this browser before anything is sent. If someone else submits
        the opposite trade in this batch, both of you net out with zero on-chain footprint.
      </p>
      <form onSubmit={handleSubmit}>
        <div className="field-row">
          <div>
            <label>Sell</label>
            <select value={tokenInSymbol} onChange={(e) => setTokenInSymbol(e.target.value)}>
              {DEMO_TOKENS.map((t) => (
                <option key={t.symbol} value={t.symbol}>
                  {t.symbol}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Amount</label>
            <input
              type="number"
              step="any"
              min="0"
              placeholder="0.0"
              value={amountIn}
              onChange={(e) => setAmountIn(e.target.value)}
            />
          </div>
        </div>
        <div className="field-row">
          <div>
            <label>Buy</label>
            <select value={tokenOutSymbol} onChange={(e) => setTokenOutSymbol(e.target.value)}>
              {DEMO_TOKENS.map((t) => (
                <option key={t.symbol} value={t.symbol}>
                  {t.symbol}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Minimum received</label>
            <input
              type="number"
              step="any"
              min="0"
              placeholder="0.0"
              value={minOut}
              onChange={(e) => setMinOut(e.target.value)}
            />
          </div>
        </div>
        <div className="form-actions">
          <button type="submit" className="primary" disabled={!ready || status.kind === "encrypting" || status.kind === "sending"}>
            {status.kind === "encrypting" ? "Encrypting..." : status.kind === "sending" ? "Submitting..." : "Submit encrypted intent"}
          </button>
          {status.message && (
            <span className={`status-line ${status.kind === "error" ? "error" : status.kind === "success" ? "success" : ""}`}>
              {status.message}
            </span>
          )}
        </div>
      </form>
      {!signer && <p className="divider-note">Connect a wallet to submit an intent.</p>}
    </section>
  );
}
