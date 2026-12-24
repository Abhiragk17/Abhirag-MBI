"use client";

import { Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useApp } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { useAiStream } from "@/lib/ai/client";
import { Markdown } from "./Markdown";
import { useAiPageContext } from "./AiProvider";

interface Msg { role: "user" | "assistant"; content: string }

const SUGGEST: { match: RegExp; items: string[] }[] = [
  { match: /^\/stocks\/.+/, items: ["Is this stock extended?", "How does it compare to its group peers?", "What would invalidate this setup?"] },
  { match: /^\/themes\/.+/, items: ["Who is driving this group?", "Is the strength broad or concentrated?", "Which stocks here are lagging the group?"] },
  { match: /^\/themes/, items: ["Where is money rotating?", "Which emerging themes look most durable?", "Is leadership broad or narrow?"] },
  { match: /^\/scanner/, items: ["Find stocks near a 52-week high on rising volume", "Which themes have the most RS leaders?", "Explain the Minervini trend template"] },
  { match: /.*/, items: ["Summarise today's market", "Has breadth looked like this before?", "Why did the state change?"] },
];

/** Floating copilot. Every question carries a description of the current view, so it can be asked tersely. */
export function AskAi() {
  const pathname = usePathname();
  const { ema, status } = useApp();
  const pageContext = useAiPageContext();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const { state, run, reset } = useAiStream("/api/ai/chat");
  const end = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = state.status === "loading" || state.status === "streaming";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs, state.text, state.step]);

  const ctx = `Page: ${pathname}. Session date: ${status?.latestDate ?? "unknown"}. Selected EMA lens: ${ema}.${pageContext ? ` ${pageContext}` : ""}`;

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    const next: Msg[] = [...msgs, { role: "user", content: text }];
    setMsgs(next);
    setInput("");
    const answer = await run({ messages: next, context: ctx });
    if (answer) setMsgs((m) => [...m, { role: "assistant", content: answer }]);
    reset();
  };
  const err = state.status === "error" ? state.error : null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Ask AI (Ctrl or Cmd + K)" aria-expanded={open}
        className="fixed bottom-4 right-4 z-40 flex h-10 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[13px] font-medium text-page shadow-lg transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <Sparkles aria-hidden className="h-4 w-4" /> Ask AI <kbd className="hidden rounded bg-page/20 px-1 text-[10px] sm:inline">⌘K</kbd>
      </button>
      {open ? (
        <aside role="dialog" aria-label="Ask AI" className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-md flex-col border-l border-line bg-surface shadow-2xl">
          <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Sparkles aria-hidden className="h-4 w-4 text-accent" /> Ask AI</h2>
              <p className="mt-0.5 text-[11px] text-muted">Knows you are on <b className="text-ink-2">{pathname}</b>. Answers combine this app&apos;s data with recent web news.</p>
            </div>
            <div className="flex gap-1">
              {msgs.length ? <Button size="sm" variant="ghost" onClick={() => { reset(); setMsgs([]); }}>Clear</Button> : null}
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)} aria-label="Close"><X aria-hidden className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {!msgs.length && !busy ? (
              <div>
                <p className="mb-2 text-xs text-ink-2">Try asking:</p>
                <div className="flex flex-col gap-1.5">
                  {(SUGGEST.find((s) => s.match.test(pathname))?.items ?? []).map((s) => (
                    <button key={s} type="button" onClick={() => void ask(s)} className="rounded-md border border-line bg-surface px-3 py-2 text-left text-xs hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{s}</button>
                  ))}
                </div>
              </div>
            ) : null}
            {msgs.map((m, i) => m.role === "user"
              ? <p key={i} className="ml-8 rounded-lg bg-surface-2 px-3 py-2 text-[13px]">{m.content}</p>
              : <div key={i} className="mr-4"><Markdown text={m.content} /></div>)}
            {busy ? (state.text ? <div className="mr-4"><Markdown text={state.text} /></div>
              : <p role="status" className="flex items-center gap-2 text-xs text-ink-2"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />{state.step ?? "Thinking"}…</p>) : null}
            {err ? <p role="alert" className="rounded-md bg-[color-mix(in_srgb,var(--critical)_10%,transparent)] px-3 py-2 text-xs">{err}</p> : null}
            <div ref={end} />
          </div>
          <form className="flex items-end gap-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
            <textarea ref={inputRef} rows={2} value={input} onChange={(e) => setInput(e.target.value)} aria-label="Your question" placeholder="Ask about this page, a stock, a theme…"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(input); } }}
              className="min-h-[2.5rem] flex-1 resize-none rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" />
            <Button type="submit" disabled={busy || !input.trim()}>Send</Button>
          </form>
        </aside>
      ) : null}
    </>
  );
}
