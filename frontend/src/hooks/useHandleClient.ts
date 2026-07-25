import { useEffect, useState } from "react";
import { createEthersHandleClient } from "@iexec-nox/handle";
import type { HandleClient } from "@iexec-nox/handle";
import type { BrowserProvider } from "ethers";

export function useHandleClient(provider: BrowserProvider | null) {
  const [client, setClient] = useState<HandleClient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!provider) {
      setClient(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    createEthersHandleClient(provider)
      .then((c) => {
        if (!cancelled) setClient(c);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to initialize Nox handle client");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [provider]);

  return { client, loading, error };
}
