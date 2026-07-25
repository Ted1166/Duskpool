import { useState } from "react";
import { useWallet } from "./hooks/useWallet";
import { useHandleClient } from "./hooks/useHandleClient";
import { IntentForm } from "./components/IntentForm";
import { BatchExplorer } from "./components/BatchExplorer";
import { KeeperPanel } from "./components/KeeperPanel";
import "./index.css";

function shorten(addr: string) {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export default function App() {
  const { provider, signer, address, connecting, error, connect, isWrongNetwork } = useWallet();
  const { client: handleClient, loading: handleClientLoading, error: handleClientError } = useHandleClient(provider);
  const [refreshKey, setRefreshKey] = useState(0);
  const bump = () => setRefreshKey((k) => k + 1);

  return (
    <div className="shell">
      <div className="hero">
        <div className="hero-eyebrow">iExec Nox · WTF Hackathon</div>
        <h1>
          Swap privately. <em>Settle publicly.</em>
        </h1>
        <p>
          Duskpool nets opposing swap intents inside Nox's encrypted TEE before anything touches Uniswap. Two
          traders going opposite directions cancel out with zero on-chain footprint -- only the batch's net
          residual ever gets executed, against Uniswap's stock, unmodified router.
        </p>
      </div>

      <div className="wallet-bar">
        <div className="wallet-info">
          <span className={`dot ${address ? (isWrongNetwork ? "wrong-network" : "connected") : ""}`} />
          {address ? (
            isWrongNetwork ? (
              <span>{shorten(address)} -- wrong network, switch to Sepolia</span>
            ) : (
              <span>{shorten(address)} on Sepolia</span>
            )
          ) : (
            <span>Wallet not connected</span>
          )}
          {handleClientLoading && <span>· initializing Nox client...</span>}
          {handleClientError && <span className="status-line error">· {handleClientError}</span>}
        </div>
        <button onClick={connect} disabled={connecting}>
          {connecting ? "Connecting..." : address ? "Reconnect" : "Connect wallet"}
        </button>
      </div>
      {error && <p className="status-line error">{error}</p>}

      <IntentForm signer={signer} handleClient={handleClient} onSubmitted={bump} />
      <BatchExplorer provider={provider} refreshKey={refreshKey} />
      <KeeperPanel signer={signer} handleClient={handleClient} onAction={bump} />

      <footer>Duskpool -- built on iExec Nox, Sepolia testnet</footer>
    </div>
  );
}
