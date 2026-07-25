import { useCallback, useEffect, useState } from "react";
import { BrowserProvider, type JsonRpcSigner } from "ethers";
import { SEPOLIA_CHAIN_ID } from "../config/contracts";

interface WalletState {
  provider: BrowserProvider | null;
  signer: JsonRpcSigner | null;
  address: string | null;
  chainId: number | null;
  connecting: boolean;
  error: string | null;
}

export function useWallet() {
  const [state, setState] = useState<WalletState>({
    provider: null,
    signer: null,
    address: null,
    chainId: null,
    connecting: false,
    error: null,
  });

  const connect = useCallback(async () => {
    const eth = (window as unknown as { ethereum?: unknown }).ethereum;
    if (!eth) {
      setState((s) => ({ ...s, error: "No wallet found -- install MetaMask or a similar extension." }));
      return;
    }
    setState((s) => ({ ...s, connecting: true, error: null }));
    try {
      const provider = new BrowserProvider(eth as never);
      await provider.send("eth_requestAccounts", []);
      const signer = await provider.getSigner();
      const network = await provider.getNetwork();
      const address = await signer.getAddress();
      setState({
        provider,
        signer,
        address,
        chainId: Number(network.chainId),
        connecting: false,
        error: null,
      });
    } catch (err) {
      setState((s) => ({
        ...s,
        connecting: false,
        error: err instanceof Error ? err.message : "Failed to connect wallet",
      }));
    }
  }, []);

  useEffect(() => {
    const eth = (window as unknown as { ethereum?: { on?: (e: string, cb: () => void) => void; removeListener?: (e: string, cb: () => void) => void } }).ethereum;
    if (!eth?.on) return;
    const handleChange = () => connect();
    eth.on("accountsChanged", handleChange);
    eth.on("chainChanged", handleChange);
    return () => {
      eth.removeListener?.("accountsChanged", handleChange);
      eth.removeListener?.("chainChanged", handleChange);
    };
  }, [connect]);

  const isWrongNetwork = state.chainId !== null && state.chainId !== SEPOLIA_CHAIN_ID;

  return { ...state, connect, isWrongNetwork };
}
