"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

type SourceDef = { key: string; label: string; via: string };
type Signal = { title: string; url: string | null; meta: string | null; snippet: string | null };
type SourceStatus = "waiting" | "running" | "done" | "empty" | "error";
type SourceState = {
  status: SourceStatus;
  signals: Signal[];
  provider?: string | null;
  charge?: string | null;
  error?: string;
};
type Competitor = { id: string; name: string; domain: string | null; sources: Record<string, SourceState> };
type MemoStatus = "idle" | "waiting" | "writing" | "done" | "error";

type WatchEvent = {
  type: string;
  competitors?: Array<{ id: string; name: string; domain: string | null }>;
  sources?: SourceDef[];
  competitor?: string;
  source?: string;
  status?: SourceStatus;
  signals?: Signal[];
  provider?: string | null;
  charge?: string | null;
  error?: string;
  domain?: string;
  text?: string;
  glasser_usd?: string;
};

// The four sources every run checks, shown in the hero before the server has sent its own list.
const HERO_SOURCES = [
  { key: "news", label: "Recent news" },
  { key: "hiring", label: "Hiring signals" },
  { key: "search", label: "Google footprint" },
  { key: "seo", label: "SEO keywords" },
];

const HOW_IT_WORKS = [
  {
    title: "Glasser pulls the signals",
    body: "Four live data calls per competitor: news, open roles, search results and ranked keywords.",
  },
  {
    title: "Every claim keeps its source",
    body: "Each change in the memo links back to the page it came from, so you can check it in one click.",
  },
  {
    title: "You get this week's moves",
    body: "A short memo that ends in numbered actions, each tied to the competitor signal behind it.",
  },
];

function Spinner({ className = "h-4 w-4 text-accent" }: { className?: string }) {
  return (
    <svg className={`${className} animate-spin`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function StatusIcon({ status }: { status: SourceStatus }) {
  if (status === "running") return <Spinner />;
  if (status === "done")
    return (
      <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 20 20" fill="none" aria-label="done">
        <path d="m4.5 10.5 3.5 3.5 7.5-8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  if (status === "error")
    return (
      <svg className="h-4 w-4 text-rose-600" viewBox="0 0 20 20" fill="none" aria-label="failed">
        <path d="m5.5 5.5 9 9m0-9-9 9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  if (status === "empty")
    return (
      <svg className="h-4 w-4 text-amber-600" viewBox="0 0 20 20" fill="none" aria-label="no results">
        <path d="M5 10h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  return <span className="block h-2 w-2 rounded-full bg-slate-300" aria-label="waiting" />;
}

function SourceGlyph({ sourceKey, className = "h-4 w-4" }: { sourceKey: string; className?: string }) {
  const paths: Record<string, ReactNode> = {
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.6-3.6" />
      </>
    ),
    news: (
      <>
        <path d="M4 5h12v14H6a2 2 0 0 1-2-2V5Z" />
        <path d="M16 9h4v8a2 2 0 0 1-2 2h-2M8 9h4M8 13h4" />
      </>
    ),
    hiring: (
      <>
        <path d="M4 8h16v11H4z" />
        <path d="M9 8V5h6v3M4 13h16" />
      </>
    ),
    seo: (
      <>
        <path d="m3 17 6-6 4 4 8-8" />
        <path d="M15 7h6v6" />
      </>
    ),
  };
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {paths[sourceKey] ?? <circle cx="12" cy="12" r="8" />}
    </svg>
  );
}

function ExternalIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 3.5H3.5v9h9V10M9 3.5h3.5V7M12.5 3.5 7.5 8.5" />
    </svg>
  );
}

function StatusChip({ st }: { st: SourceState }) {
  const base = "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium";
  if (st.status === "running")
    return (
      <span className={`${base} text-accent`}>
        <Spinner className="h-3.5 w-3.5 text-accent" />
        Live
      </span>
    );
  if (st.status === "done")
    return (
      <span className={`${base} text-emerald-700`}>
        <StatusIcon status="done" />
        {st.signals.length} signal{st.signals.length === 1 ? "" : "s"}
      </span>
    );
  if (st.status === "empty")
    return (
      <span className={`${base} text-amber-700`}>
        <StatusIcon status="empty" />
        Empty
      </span>
    );
  if (st.status === "error")
    return (
      <span className={`${base} text-rose-700`}>
        <StatusIcon status="error" />
        Failed
      </span>
    );
  return (
    <span className={`${base} text-slate-500`}>
      <StatusIcon status="waiting" />
      Queued
    </span>
  );
}

function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  return /^https?:\/\//i.test(url) ? url : null;
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// Minimal markdown renderer for the memo: headings, lists, bold and links.
function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  // A citation written as ([label](url)) loses its outer parentheses and renders as a source chip.
  const re =
    /\(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|(https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  const chipClass =
    "mx-0.5 inline whitespace-nowrap rounded-md bg-accent-soft px-1.5 py-0.5 align-baseline text-[0.8em] font-medium text-accent-deep transition-colors duration-150 hover:bg-accent hover:text-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  const chip = (label: string, href: string) => (
    <a key={i++} href={href} target="_blank" rel="noopener noreferrer" className={chipClass}>
      {/^(source|link|here)$/i.test(label.trim()) ? hostLabel(href) : label}
      <ExternalIcon className="ml-1 inline-block h-2.5 w-2.5" />
    </a>
  );
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] && m[2]) {
      out.push(chip(m[1], m[2]));
    } else if (m[3] && m[4]) {
      out.push(chip(m[3], m[4]));
    } else if (m[5]) {
      out.push(
        <strong key={i++} className="font-semibold text-ink">
          {m[5]}
        </strong>,
      );
    } else if (m[6]) {
      out.push(chip(hostLabel(m[6]), m[6]));
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Markdown({ text, actions = false }: { text: string; actions?: boolean }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let key = 0;
  const flush = () => {
    if (!list) return;
    blocks.push(
      list.ordered ? (
        <ol key={key++} className={actions ? "grid gap-x-10 gap-y-5 lg:grid-cols-2" : "space-y-3"}>
          {list.items.map((item, idx) => (
            <li key={idx} className="flex gap-4">
              <span
                aria-hidden
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-sm font-semibold ${
                  actions ? "bg-ink text-surface" : "bg-accent-soft text-accent-deep"
                }`}
              >
                {idx + 1}
              </span>
              <span className="min-w-0 flex-1 leading-relaxed text-slate-700">{renderInline(item)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <ul key={key++} className="space-y-3">
          {list.items.map((item, idx) => (
            <li key={idx} className="relative pl-5 leading-relaxed text-slate-700">
              <span aria-hidden className="absolute left-0 top-[0.65em] h-1.5 w-1.5 rounded-full bg-accent" />
              {renderInline(item)}
            </li>
          ))}
        </ul>
      ),
    );
    list = null;
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((bullet ?? numbered)![1]);
      continue;
    }
    flush();
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const content = renderInline(heading[2]);
      if (level === 1)
        blocks.push(
          <h2 key={key++} className="text-2xl font-semibold tracking-tight text-ink">
            {content}
          </h2>,
        );
      else if (level === 2)
        blocks.push(
          <h3 key={key++} className="mt-4 border-t border-line pt-6 text-xl font-semibold text-ink">
            {content}
          </h3>,
        );
      else
        blocks.push(
          <h4 key={key++} className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
            {content}
          </h4>,
        );
      continue;
    }
    blocks.push(
      <p key={key++} className="leading-relaxed text-slate-700">
        {renderInline(line)}
      </p>,
    );
  }
  flush();
  return <div className="space-y-4 text-base">{blocks}</div>;
}

// Presentation only: cut the memo at its level-2 headings so each competitor and the action list get their own card.
function splitMemo(text: string) {
  let title: string | null = null;
  const intro: string[] = [];
  const sections: Array<{ heading: string; lines: string[] }> = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const h2 = /^##\s+(.*)$/.exec(line);
    const h1 = /^#\s+(.*)$/.exec(line);
    if (h2) sections.push({ heading: h2[1].trim(), lines: [] });
    else if (sections.length) sections[sections.length - 1].lines.push(raw);
    else if (h1 && !title) title = h1[1].trim();
    else intro.push(raw);
  }
  return {
    title,
    intro: intro.join("\n").trim(),
    sections: sections.map((s) => ({ heading: s.heading, body: s.lines.join("\n").trim() })),
  };
}

function isActionHeading(heading: string) {
  return /what to do|this week/i.test(heading);
}

export default function Home() {
  const [company, setCompany] = useState("");
  const [inputs, setInputs] = useState(["", "", ""]);
  const [running, setRunning] = useState(false);
  const [config, setConfig] = useState<{ glasser: boolean; openai: boolean } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [sources, setSources] = useState<SourceDef[]>([]);
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [memo, setMemo] = useState("");
  const [memoStatus, setMemoStatus] = useState<MemoStatus>("idle");
  const [memoError, setMemoError] = useState<string | null>(null);
  const [spend, setSpend] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const memoRef = useRef("");

  useEffect(() => {
    fetch("/api/watch")
      .then((r) => r.json())
      .then((c) => setConfig({ glasser: Boolean(c.glasser), openai: Boolean(c.openai) }))
      .catch(() => setConfig(null));
  }, []);

  function handleEvent(ev: WatchEvent, sourceDefs: { current: SourceDef[] }) {
    switch (ev.type) {
      case "start": {
        const defs = ev.sources ?? [];
        sourceDefs.current = defs;
        setSources(defs);
        setCompetitors(
          (ev.competitors ?? []).map((c) => ({
            ...c,
            sources: Object.fromEntries(defs.map((d) => [d.key, { status: "waiting" as SourceStatus, signals: [] }])),
          })),
        );
        setMemoStatus("waiting");
        break;
      }
      case "competitor":
        setCompetitors((prev) =>
          prev.map((c) => (c.id === ev.competitor ? { ...c, domain: ev.domain ?? c.domain } : c)),
        );
        break;
      case "source":
        setCompetitors((prev) =>
          prev.map((c) =>
            c.id === ev.competitor && ev.source
              ? {
                  ...c,
                  sources: {
                    ...c.sources,
                    [ev.source]: {
                      status: ev.status ?? "waiting",
                      signals: ev.signals ?? [],
                      provider: ev.provider,
                      charge: ev.charge,
                      error: ev.error,
                    },
                  },
                }
              : c,
          ),
        );
        break;
      case "spend":
        setSpend(ev.glasser_usd ?? null);
        break;
      case "memo_start":
        setMemoStatus("writing");
        break;
      case "memo_delta":
        memoRef.current += ev.text ?? "";
        setMemo(memoRef.current);
        break;
      case "memo_done":
        setMemoStatus("done");
        break;
      case "memo_error":
        setMemoStatus("error");
        setMemoError(ev.error ?? "The memo could not be written.");
        break;
      case "fatal":
        setFormError(ev.error ?? "The watch run failed.");
        break;
    }
  }

  async function runWatch(e: React.FormEvent) {
    e.preventDefault();
    if (running) return;
    const list = inputs.map((s) => s.trim()).filter(Boolean);
    if (!company.trim()) return setFormError("Enter your company name or domain.");
    if (list.length === 0) return setFormError("Add at least one competitor.");

    setFormError(null);
    setRunning(true);
    setCompetitors([]);
    setMemo("");
    memoRef.current = "";
    setMemoStatus("idle");
    setMemoError(null);
    setSpend(null);
    setCopied(false);

    try {
      const res = await fetch("/api/watch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company: company.trim(), competitors: list }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        setFormError(data?.error ?? `The watch could not start (HTTP ${res.status}).`);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const sourceDefs = { current: [] as SourceDef[] };
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            handleEvent(JSON.parse(line) as WatchEvent, sourceDefs);
          } catch {
            // skip a malformed line rather than abort the run
          }
        }
      }
    } catch {
      setFormError("Lost the connection to the server mid-run. Try again.");
    } finally {
      setRunning(false);
      setMemoStatus((s) => (s === "waiting" || s === "writing" ? (memoRef.current ? "done" : "idle") : s));
    }
  }

  async function copyMemo() {
    try {
      await navigator.clipboard.writeText(memoRef.current);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFormError("Your browser blocked clipboard access. Select the memo text and copy it manually.");
    }
  }

  const memoSectionRef = useRef<HTMLElement>(null);

  // Bring the memo into view the moment it starts streaming, so a live demo never needs a manual scroll.
  useEffect(() => {
    if (memoStatus !== "writing") return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    memoSectionRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [memoStatus]);

  const hasRun = competitors.length > 0;
  const totalCalls = competitors.length * sources.length;
  const isSettled = (st: SourceState | undefined) =>
    st?.status === "done" || st?.status === "empty" || st?.status === "error";
  const settledCalls = competitors.reduce(
    (n, c) => n + sources.filter((s) => isSettled(c.sources[s.key])).length,
    0,
  );
  const totalSignals = competitors.reduce(
    (n, c) => n + sources.reduce((k, s) => k + (c.sources[s.key]?.signals.length ?? 0), 0),
    0,
  );
  const phase =
    memoStatus === "writing"
      ? "Writing the memo"
      : memoStatus === "done"
        ? "Memo ready"
        : running
          ? "Calling Glasser live"
          : "Run finished";
  const parsedMemo = splitMemo(memo);
  const changeSections = parsedMemo.sections.filter((s) => !isActionHeading(s.heading));
  const actionSections = parsedMemo.sections.filter((s) => isActionHeading(s.heading));
  const findCompetitor = (heading: string) => {
    const h = heading.toLowerCase();
    return competitors.find(
      (c) => h === c.name.toLowerCase() || h.includes(c.name.toLowerCase()) || (c.domain ? h.includes(c.domain.toLowerCase()) : false),
    );
  };

  const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  const inputClass =
    "h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink placeholder:text-slate-500 outline-none transition-colors duration-150 hover:border-slate-400 focus:border-accent focus:ring-4 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-slate-500";
  const labelClass = "mb-2 block text-sm font-medium text-ink";
  const cardClass = "rounded-xl border border-line bg-surface shadow-card";
  const sectionLabel = "font-mono text-xs font-medium uppercase tracking-[0.12em] text-slate-500";

  return (
    <div className="min-h-screen bg-canvas text-slate-700">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-3">
            <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-surface">
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="4" />
                <path d="M12 12 18.4 5.6" />
              </svg>
            </span>
            <span className="text-base font-semibold tracking-tight text-ink">Competitor Watch</span>
          </div>
          <a
            href="https://glasser.ai"
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-slate-600 transition-colors duration-150 hover:text-ink ${focusRing}`}
          >
            <span aria-hidden className="h-2 w-2 rounded-full bg-emerald-500" />
            Powered by Glasser
            <ExternalIcon />
          </a>
        </div>
      </header>

      <main className="relative mx-auto max-w-7xl px-4 pb-24 sm:px-8">
        {!hasRun && <div aria-hidden className="hero-grid pointer-events-none absolute inset-x-0 top-0 h-[32rem]" />}

        <div className="relative space-y-4 pt-6 empty:hidden">
          {config && !config.glasser && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
              <p className="font-semibold">GLASSER_API_KEY is missing on the server.</p>
              <p className="mt-1">
                Competitor Watch only runs on live Glasser data and never falls back to mock data. Add the key to the
                environment (Vercel → Project → Environment Variables, or <code>.env.local</code>) and redeploy.
              </p>
            </div>
          )}
          {config && config.glasser && !config.openai && (
            <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              OPENAI_API_KEY is missing on the server, so the memo cannot be written.
            </div>
          )}
        </div>

        <section
          className={
            hasRun
              ? "relative pt-6"
              : "relative grid items-center gap-12 pb-16 pt-12 sm:pt-16 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16 lg:pt-24"
          }
        >
          {!hasRun && (
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-accent">
                GTM agent on live Glasser data
              </p>
              <h1 className="mt-4 font-display text-5xl leading-[1.04] tracking-tight text-ink sm:text-6xl lg:text-7xl">
                Your competitors moved this week. <em className="text-accent">Know your next move.</em>
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-600">
                Name up to three rivals. Competitor Watch pulls their news, hiring and search signals live through
                Glasser, then writes a cited memo that ends with what to do this week.
              </p>
              <div className="mt-8">
                <p className="text-sm font-medium text-ink">Checked live for every competitor</p>
                <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
                  {HERO_SOURCES.map((s) => (
                    <li key={s.key} className="flex items-center gap-2 text-sm text-slate-600">
                      <span className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-accent">
                        <SourceGlyph sourceKey={s.key} className="h-3.5 w-3.5" />
                      </span>
                      {s.label}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <form
            onSubmit={runWatch}
            className={`rounded-xl border border-line bg-surface ${hasRun ? "p-4 shadow-card sm:p-5" : "p-6 shadow-raised sm:p-8"}`}
          >
            {!hasRun && (
              <div className="mb-6">
                <h2 className="text-xl font-semibold tracking-tight text-ink">Start a watch</h2>
                <p className="mt-1 text-sm text-slate-600">Domains give the best results.</p>
              </div>
            )}
            <div
              className={
                hasRun ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.6fr)_auto] lg:items-end" : "space-y-6"
              }
            >
              <div>
                <label htmlFor="company" className={labelClass}>
                  Your company
                </label>
                <input
                  id="company"
                  className={inputClass}
                  placeholder="Name or domain, e.g. acme.com"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  disabled={running}
                  maxLength={120}
                  autoComplete="off"
                />
              </div>
              <div>
                <span className={labelClass}>
                  Competitors <span className="font-normal text-slate-500">(up to 3)</span>
                </span>
                <div className={hasRun ? "grid gap-3 sm:grid-cols-3" : "grid gap-3"}>
                  {inputs.map((value, i) => (
                    <input
                      key={i}
                      aria-label={`Competitor ${i + 1}`}
                      className={inputClass}
                      placeholder={i === 0 ? "rival.com" : `Competitor ${i + 1} (optional)`}
                      value={value}
                      onChange={(e) => setInputs((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
                      disabled={running}
                      maxLength={120}
                      autoComplete="off"
                    />
                  ))}
                </div>
              </div>
              <button
                type="submit"
                disabled={running}
                className={`inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-accent px-6 text-base font-semibold text-surface shadow-card transition-colors duration-150 hover:bg-accent-deep active:bg-accent-deep disabled:cursor-not-allowed disabled:bg-slate-400 disabled:shadow-none ${focusRing} ${
                  hasRun ? "" : "w-full"
                }`}
              >
                {running && <Spinner className="h-4 w-4 text-surface" />}
                {running ? "Watching…" : hasRun ? "Run again" : "Run watch"}
              </button>
            </div>
            {!hasRun && (
              <p className="mt-4 text-sm leading-relaxed text-slate-600">
                Each run makes live, paid Glasser calls: 4 data sources per competitor.
              </p>
            )}
            {formError && (
              <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">
                {formError}
              </p>
            )}
          </form>
        </section>

        {!hasRun && (
          <section aria-label="How it works" className="relative border-t border-line pt-10">
            <ol className="grid gap-8 md:grid-cols-3 md:gap-0 md:divide-x md:divide-line">
              {HOW_IT_WORKS.map((step, i) => (
                <li key={step.title} className="md:px-8 md:first:pl-0 md:last:pr-0">
                  <span className="font-mono text-sm font-medium text-accent">0{i + 1}</span>
                  <h3 className="mt-2 text-lg font-semibold tracking-tight text-ink">{step.title}</h3>
                  <p className="mt-2 max-w-sm leading-relaxed text-slate-600">{step.body}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {hasRun && (
          <section aria-label="Progress" className="mt-10">
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
              <div>
                <p className={sectionLabel}>Live Glasser calls</p>
                <h1 className="mt-2 flex items-center gap-3 font-display text-4xl leading-tight tracking-tight text-ink sm:text-5xl">
                  {phase}
                  {(running || memoStatus === "writing") && <Spinner className="h-5 w-5 text-accent" />}
                </h1>
              </div>
              <dl className="flex flex-wrap items-baseline gap-x-8 gap-y-2 text-sm text-slate-600">
                <div className="flex items-baseline gap-2">
                  <dd className="font-mono text-2xl font-semibold tabular-nums text-ink">
                    {settledCalls}/{totalCalls}
                  </dd>
                  <dt>calls reported</dt>
                </div>
                <div className="flex items-baseline gap-2">
                  <dd className="font-mono text-2xl font-semibold tabular-nums text-ink">{totalSignals}</dd>
                  <dt>signals</dt>
                </div>
                {spend && (
                  <div className="flex items-baseline gap-2">
                    <dd className="font-mono text-2xl font-semibold tabular-nums text-ink">${spend}</dd>
                    <dt>Glasser spend this run</dt>
                  </div>
                )}
              </dl>
            </div>
            <div
              role="progressbar"
              aria-label="Glasser calls reported"
              aria-valuemin={0}
              aria-valuemax={totalCalls}
              aria-valuenow={settledCalls}
              className="mt-5 h-1.5 overflow-hidden rounded-full bg-line"
            >
              <div
                className="h-full origin-left rounded-full bg-accent transition-transform duration-300 ease-out"
                style={{ transform: `scaleX(${totalCalls ? settledCalls / totalCalls : 0})` }}
              />
            </div>

            <div
              className={`mt-6 grid gap-4 ${competitors.length > 1 ? "md:grid-cols-2" : ""} ${competitors.length > 2 ? "lg:grid-cols-3" : ""}`}
            >
              {competitors.map((c) => (
                <div key={c.id} className={`${cardClass} animate-rise p-4 sm:p-5`}>
                  <div className="mb-3 flex min-h-10 items-center gap-3">
                    <span
                      aria-hidden
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink font-mono text-sm font-semibold uppercase text-surface"
                    >
                      {c.name.trim().charAt(0) || "?"}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-lg font-semibold leading-tight tracking-tight text-ink">{c.name}</p>
                      {c.domain && <p className="truncate font-mono text-xs text-slate-500">{c.domain}</p>}
                    </div>
                  </div>
                  <ul className="space-y-1">
                    {sources.map((s) => {
                      const st = c.sources[s.key];
                      const live = st.status === "running";
                      return (
                        <li
                          key={s.key}
                          className={`relative flex items-center gap-3 overflow-hidden rounded-lg px-3 py-2 transition-colors duration-200 ${
                            live ? "bg-accent-soft" : ""
                          }`}
                        >
                          {live && (
                            <span
                              aria-hidden
                              className="pointer-events-none absolute inset-y-0 left-0 w-1/4 animate-sweep bg-linear-to-r from-transparent via-surface/80 to-transparent"
                            />
                          )}
                          <span
                            className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                              live
                                ? "border-accent/30 bg-surface text-accent"
                                : st.status === "waiting"
                                  ? "border-line bg-canvas text-slate-400"
                                  : "border-line bg-surface text-slate-600"
                            }`}
                          >
                            <SourceGlyph sourceKey={s.key} />
                          </span>
                          <span className="relative min-w-0 flex-1">
                            <span className={`block text-[15px] font-medium ${st.status === "waiting" ? "text-slate-500" : "text-ink"}`}>
                              {s.label}
                            </span>
                            <span className="block break-words font-mono text-xs text-slate-500">
                              {st.status === "running" && <span className="text-accent-deep">Calling Glasser…</span>}
                              {st.status === "waiting" && s.via}
                              {st.status === "done" && (st.provider ? `via ${st.provider}` : s.via)}
                              {st.status === "empty" && `No results${st.provider ? ` from ${st.provider}` : ""}`}
                              {st.status === "error" && <span className="text-rose-700">{st.error}</span>}
                            </span>
                          </span>
                          <span className="relative">
                            <StatusChip st={st} />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {hasRun && (
          <section ref={memoSectionRef} aria-label="Memo" className="mt-16 scroll-mt-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <p className={`${sectionLabel} flex items-center gap-2`}>
                  This week&apos;s memo
                  {memoStatus === "writing" && <Spinner className="h-3.5 w-3.5 text-accent" />}
                </p>
                <h2 className="mt-2 font-display text-4xl leading-tight tracking-tight text-ink sm:text-5xl">
                  {parsedMemo.title ?? "What changed, and what to do about it"}
                </h2>
              </div>
              <button
                type="button"
                onClick={copyMemo}
                disabled={!memo || memoStatus === "writing"}
                className={`inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-medium text-ink shadow-card transition-colors duration-150 hover:border-slate-400 hover:bg-canvas disabled:cursor-not-allowed disabled:text-slate-400 disabled:shadow-none ${focusRing}`}
              >
                {copied ? (
                  <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 20 20" fill="none" aria-hidden>
                    <path d="m4.5 10.5 3.5 3.5 7.5-8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
                    <rect x="7" y="7" width="9" height="9" rx="1.5" />
                    <path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" />
                  </svg>
                )}
                {copied ? "Copied" : "Copy memo"}
              </button>
            </div>

            {memo ? (
              <div className="mt-8 space-y-6">
                {parsedMemo.intro && (
                  <div className={`${cardClass} p-6`}>
                    <Markdown text={parsedMemo.intro} />
                  </div>
                )}
                {changeSections.length > 0 && (
                  <div
                    className={`grid gap-6 ${changeSections.length > 1 ? "md:grid-cols-2" : ""} ${changeSections.length > 2 ? "xl:grid-cols-3" : ""}`}
                  >
                    {changeSections.map((sec, i) => {
                      const match = findCompetitor(sec.heading);
                      return (
                        <article key={i} className={`${cardClass} animate-rise p-6`}>
                          <header className="mb-5 flex min-h-14 items-center gap-3 border-b border-line pb-4">
                            <span
                              aria-hidden
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink font-mono text-sm font-semibold uppercase text-surface"
                            >
                              {sec.heading.trim().charAt(0) || "?"}
                            </span>
                            <div className="min-w-0">
                              <h3 className="truncate text-xl font-semibold leading-tight tracking-tight text-ink">
                                {renderInline(sec.heading)}
                              </h3>
                              {match?.domain && <p className="truncate font-mono text-xs text-slate-500">{match.domain}</p>}
                            </div>
                          </header>
                          {sec.body ? (
                            <Markdown text={sec.body} />
                          ) : (
                            <div aria-hidden className="space-y-3">
                              <div className="h-3 w-11/12 animate-pulse rounded bg-line" />
                              <div className="h-3 w-4/5 animate-pulse rounded bg-line" />
                              <div className="h-3 w-2/3 animate-pulse rounded bg-line" />
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
                {actionSections.map((sec, i) => (
                  <article
                    key={i}
                    className="animate-rise rounded-xl border border-amber-300 bg-amber-50 p-6 shadow-card sm:p-8"
                  >
                    <header className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-400 text-ink">
                        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />
                        </svg>
                      </span>
                      <h3 className="font-display text-3xl leading-tight tracking-tight text-ink sm:text-4xl">
                        {renderInline(sec.heading)}
                      </h3>
                    </header>
                    {sec.body ? (
                      <Markdown text={sec.body} actions />
                    ) : (
                      <div aria-hidden className="space-y-3">
                        <div className="h-3 w-3/4 animate-pulse rounded bg-amber-200" />
                        <div className="h-3 w-1/2 animate-pulse rounded bg-amber-200" />
                      </div>
                    )}
                  </article>
                ))}
              </div>
            ) : memoStatus === "error" ? null : (
              <div className={`${cardClass} mt-8 p-6`}>
                <p className="flex items-center gap-2 text-base text-slate-600">
                  {memoStatus === "writing" ? "Writing the memo…" : "The memo is written once every data source has reported."}
                </p>
                <div aria-hidden className="mt-5 space-y-3">
                  <div className={`h-3 w-2/3 rounded bg-line ${running ? "animate-pulse" : ""}`} />
                  <div className={`h-3 w-5/6 rounded bg-line ${running ? "animate-pulse" : ""}`} />
                  <div className={`h-3 w-1/2 rounded bg-line ${running ? "animate-pulse" : ""}`} />
                </div>
              </div>
            )}
            {memoStatus === "error" && (
              <p role="alert" className="mt-8 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                {memoError}
              </p>
            )}
          </section>
        )}

        {hasRun && (
          <section aria-label="Raw signals" className="mt-16">
            <p className={sectionLabel}>Evidence</p>
            <h2 className="mt-2 font-display text-4xl leading-tight tracking-tight text-ink">Raw signals from Glasser</h2>
            <p className="mt-2 max-w-2xl leading-relaxed text-slate-600">
              Everything the memo was written from, with a link to each source.
            </p>
            <div className="mt-8 space-y-10">
              {competitors.map((c) => (
                <div key={c.id}>
                  <h3 className="mb-4 flex items-baseline gap-3 text-xl font-semibold tracking-tight text-ink">
                    {c.name}
                    {c.domain && <span className="font-mono text-xs font-normal text-slate-500">{c.domain}</span>}
                  </h3>
                  <div className="grid gap-4 md:grid-cols-2">
                    {sources.map((s) => {
                      const st = c.sources[s.key];
                      return (
                        <div key={s.key} className={`${cardClass} p-5`}>
                          <div className="mb-4 flex items-center justify-between gap-3">
                            <span className="flex items-center gap-2 text-base font-semibold text-ink">
                              <span className="text-accent">
                                <SourceGlyph sourceKey={s.key} />
                              </span>
                              {s.label}
                            </span>
                            <span className="truncate font-mono text-xs text-slate-500">
                              {st.provider ? `${st.provider}${st.charge ? ` · $${st.charge}` : ""}` : s.via}
                            </span>
                          </div>
                          {st.status === "running" || st.status === "waiting" ? (
                            <p className="flex items-center gap-2 text-sm text-slate-600">
                              {st.status === "running" && <Spinner className="h-3.5 w-3.5 text-accent" />}
                              {st.status === "running" ? "Fetching live data…" : "Queued"}
                            </p>
                          ) : st.status === "error" ? (
                            <p className="text-sm text-rose-700">{st.error}</p>
                          ) : st.signals.length === 0 ? (
                            <p className="text-sm text-slate-600">Glasser returned no results for this source.</p>
                          ) : (
                            <ul className="divide-y divide-line">
                              {st.signals.map((sig, i) => {
                                const href = safeHref(sig.url);
                                return (
                                  <li key={i} className="py-3 first:pt-0 last:pb-0">
                                    {href ? (
                                      <a
                                        href={href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className={`rounded text-[15px] font-medium leading-snug text-ink underline decoration-line decoration-2 underline-offset-4 transition-colors duration-150 hover:text-accent hover:decoration-accent ${focusRing}`}
                                      >
                                        {sig.title}
                                      </a>
                                    ) : (
                                      <span className="text-[15px] font-medium leading-snug text-ink">{sig.title}</span>
                                    )}
                                    <div className="mt-1 font-mono text-xs text-slate-500">
                                      {[sig.meta, href ? hostLabel(href) : null].filter(Boolean).map((part, j) => (
                                        <Fragment key={j}>
                                          {j > 0 && " · "}
                                          {part}
                                        </Fragment>
                                      ))}
                                    </div>
                                    {sig.snippet && <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{sig.snippet}</p>}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
