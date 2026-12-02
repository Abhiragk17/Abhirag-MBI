"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

// Pages describe what is on screen in a sentence or two; the Ask-AI copilot sends that along with every question,
// so "why is this weak?" is understood as being about the stock/group/day the user is actually looking at.

interface Ctx { context: string; setContext: (s: string) => void }
const AiCtx = createContext<Ctx>({ context: "", setContext: () => undefined });

export function AiProvider({ children }: { children: React.ReactNode }) {
  const [context, setContext] = useState("");
  const v = useMemo(() => ({ context, setContext }), [context]);
  return <AiCtx.Provider value={v}>{children}</AiCtx.Provider>;
}

export const useAiPageContext = () => useContext(AiCtx).context;

/** Register what the current page shows. Cleared on unmount so a stale description never follows the user. */
export function useAiContext(description: string) {
  const { setContext } = useContext(AiCtx);
  useEffect(() => {
    setContext(description);
    return () => setContext("");
  }, [description, setContext]);
}
