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

type Identity = { name: string; domain: string | null };
// A competitor chip in the form. Suggested chips come from /api/competitors.
type Pick = Identity & { key: string; reason: string | null; suggested: boolean; selected: boolean };

const MAX_COMPETITORS = 3;
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

// Mirrors parseTarget on the server: "https://www.rival.com/x" → Rival · rival.com.
function parseEntry(raw: string): Identity {
  const input = raw.trim();
  const bare = input
    .replace(/^https?:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./i, "")
    .toLowerCase();
  if (DOMAIN_RE.test(bare)) {
    const labels = bare.split(".");
    const sld = labels[labels.length - 2] ?? labels[0];
    return { name: sld.charAt(0).toUpperCase() + sld.slice(1), domain: bare };
  }
  return { name: input, domain: null };
}

const pickKey = (c: Identity) => (c.domain ?? c.name).toLowerCase();

function addPick(picks: Pick[], entry: Identity, extra?: { reason: string | null; suggested: boolean }): Pick[] {
  const key = pickKey(entry);
  if (!entry.name || picks.some((p) => p.key === key)) return picks;
  const selected = picks.filter((p) => p.selected).length < MAX_COMPETITORS;
  return [...picks, { ...entry, key, reason: extra?.reason ?? null, suggested: extra?.suggested ?? false, selected }];
}

// Company logo from Google's favicon service, with a letter avatar when there is
// no domain, the image fails, or Google answers with its 16px placeholder globe.
function Logo({ name, domain, size = 20 }: { name: string; domain: string | null; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!domain || failed === domain) {
    return (
      <span
        aria-hidden
        className="inline-flex shrink-0 select-none items-center justify-center rounded-md bg-zinc-800 font-semibold uppercase text-zinc-300"
        style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}
      >
        {name.trim().charAt(0) || "?"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="shrink-0 rounded-md bg-white object-contain"
      style={{ width: size, height: size }}
      onError={() => setFailed(domain)}
      onLoad={(e) => {
        if (e.currentTarget.naturalWidth <= 16) setFailed(domain);
      }}
    />
  );
}

function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`${className} animate-spin text-sky-400`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function StatusIcon({ status }: { status: SourceStatus }) {
  if (status === "running") return <Spinner />;
  if (status === "done")
    return (
      <svg className="h-4 w-4 text-emerald-400" viewBox="0 0 20 20" fill="none" aria-label="done">
        <path d="m4.5 10.5 3.5 3.5 7.5-8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  if (status === "error")
    return (
      <svg className="h-4 w-4 text-rose-400" viewBox="0 0 20 20" fill="none" aria-label="failed">
        <path d="m5.5 5.5 9 9m0-9-9 9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  if (status === "empty")
    return (
      <svg className="h-4 w-4 text-amber-400" viewBox="0 0 20 20" fill="none" aria-label="no results">
        <path d="M5 10h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  return <span className="block h-2 w-2 rounded-full bg-zinc-600" aria-label="waiting" />;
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
  const re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|(https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const linkClass = "text-sky-400 underline decoration-sky-400/40 underline-offset-2 hover:text-sky-300";
    if (m[1] && m[2]) {
      out.push(
        <a key={i++} href={m[2]} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {m[1]}
        </a>,
      );
    } else if (m[3]) {
      out.push(
        <strong key={i++} className="font-semibold text-zinc-50">
          {m[3]}
        </strong>,
      );
    } else if (m[4]) {
      out.push(
        <a key={i++} href={m[4]} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {hostLabel(m[4])}
        </a>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let key = 0;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((item, idx) => (
      <li key={idx} className="pl-1 leading-relaxed">
        {renderInline(item)}
      </li>
    ));
    blocks.push(
      list.ordered ? (
        <ol key={key++} className="ml-5 list-decimal space-y-2 text-zinc-300 marker:text-zinc-500">
          {items}
        </ol>
      ) : (
        <ul key={key++} className="ml-5 list-disc space-y-1.5 text-zinc-300 marker:text-zinc-600">
          {items}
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
          <h2 key={key++} className="text-xl font-semibold tracking-tight text-zinc-50">
            {content}
          </h2>,
        );
      else if (level === 2)
        blocks.push(
          <h3 key={key++} className="mt-3 border-t border-zinc-800 pt-5 text-lg font-semibold text-zinc-50">
            {content}
          </h3>,
        );
      else
        blocks.push(
          <h4 key={key++} className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            {content}
          </h4>,
        );
      continue;
    }
    blocks.push(
      <p key={key++} className="leading-relaxed text-zinc-300">
        {renderInline(line)}
      </p>,
    );
  }
  flush();
  return <div className="space-y-3 text-[15px]">{blocks}</div>;
}

export default function Home() {
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");
  const [picks, setPicks] = useState<Pick[]>([]);
  const [draft, setDraft] = useState("");
  const [finding, setFinding] = useState(false);
  const [findNote, setFindNote] = useState<string | null>(null);
  // What /api/competitors resolved for the typed company, so a bare name still gets a logo.
  const [resolved, setResolved] = useState<(Identity & { input: string }) | null>(null);
  const [watched, setWatched] = useState<Identity | null>(null);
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

  // The user's company as typed, upgraded with the domain the last "Find competitors" resolved.
  const inputKey = `${company.trim()}|${description.trim()}`;
  const typed = company.trim() ? parseEntry(company) : null;
  const me: Identity | null = typed?.domain
    ? typed
    : resolved && resolved.input === inputKey
      ? { name: typed?.name ?? resolved.name, domain: resolved.domain }
      : (typed ?? (description.trim() ? { name: description.trim(), domain: null } : null));
  const selectedCount = picks.filter((p) => p.selected).length;

  function commitDraft() {
    if (!draft.trim()) return;
    setPicks((prev) => addPick(prev, parseEntry(draft)));
    setDraft("");
    setFormError(null);
  }

  function togglePick(key: string) {
    const target = picks.find((p) => p.key === key);
    if (!target) return;
    if (!target.selected && selectedCount >= MAX_COMPETITORS) {
      return setFormError(`A run watches up to ${MAX_COMPETITORS} competitors. Deselect one to swap it in.`);
    }
    setFormError(null);
    setPicks((prev) => prev.map((p) => (p.key === key ? { ...p, selected: !p.selected } : p)));
  }

  async function findCompetitors() {
    if (finding || running) return;
    if (!company.trim() && !description.trim()) {
      return setFormError("Enter your company, its domain, or a short description of the idea first.");
    }
    setFormError(null);
    setFindNote(null);
    setFinding(true);
    try {
      const res = await fetch("/api/competitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company: company.trim(), description: description.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.competitors)) {
        setFormError(data?.error ?? `Could not find competitors (HTTP ${res.status}).`);
        return;
      }
      const found = data.competitors as Array<Identity & { reason: string | null }>;
      if (data.company?.name) setResolved({ input: inputKey, name: data.company.name, domain: data.company.domain ?? null });
      // Keep what the user typed in by hand; replace the previous round of suggestions.
      setPicks((prev) =>
        found.reduce(
          (acc, c) => addPick(acc, { name: c.name, domain: c.domain ?? null }, { reason: c.reason ?? null, suggested: true }),
          prev.filter((p) => !p.suggested),
        ),
      );
      setFindNote(
        data.warning ??
          `${found.length} suggestions${
            data.grounding === "similar"
              ? " from Glasser similar-company data"
              : data.grounding === "search"
                ? " from live Glasser search results"
                : ""
          }, ranked by gpt-4o-mini${
            data.glasser_usd && data.glasser_usd !== "0.00" ? ` (Glasser $${data.glasser_usd})` : ""
          }. Click a chip to include or skip it.`,
      );
    } catch {
      setFormError("Could not reach the server to find competitors. Try again.");
    } finally {
      setFinding(false);
    }
  }

  async function runWatch(e: React.FormEvent) {
    e.preventDefault();
    if (running) return;
    // A name still sitting in the "add" box counts as entered.
    const current = draft.trim() ? addPick(picks, parseEntry(draft)) : picks;
    if (current !== picks) {
      setPicks(current);
      setDraft("");
    }
    const list = current.filter((p) => p.selected);
    if (!me) return setFormError("Enter your company name, domain, or a short description.");
    if (list.length === 0) return setFormError("Add at least one competitor, or click Find competitors.");

    setFormError(null);
    setWatched(me);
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
        body: JSON.stringify({
          company: (company.trim() || me.name).slice(0, 120),
          competitors: list.map((p) => ({ name: p.name, domain: p.domain })),
        }),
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

  const hasRun = competitors.length > 0;
  const inputClass =
    "w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 disabled:opacity-60";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-200">
      <header className="border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <h1 className="text-lg font-semibold tracking-tight text-zinc-50">
            Competitor Watch<span className="font-normal text-zinc-500">: powered by Glasser</span>
          </h1>
          <a
            href="https://glasser.ai"
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 text-xs text-zinc-500 transition hover:text-zinc-300"
          >
            glasser.ai ↗
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-5 py-8">
        {config && !config.glasser && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            <p className="font-semibold text-rose-100">GLASSER_API_KEY is missing on the server.</p>
            <p className="mt-1 text-rose-200/90">
              Competitor Watch only runs on live Glasser data and never falls back to mock data. Add the key to the
              environment (Vercel → Project → Environment Variables, or <code>.env.local</code>) and redeploy.
            </p>
          </div>
        )}
        {config && config.glasser && !config.openai && (
          <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            OPENAI_API_KEY is missing on the server, so the memo cannot be written.
          </div>
        )}

        <form onSubmit={runWatch} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label htmlFor="company" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-zinc-500">
                Your company
              </label>
              <div className="relative">
                {me && company.trim() && (
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2">
                    <Logo name={me.name} domain={me.domain} size={22} />
                  </span>
                )}
                <input
                  id="company"
                  className={`${inputClass} ${me && company.trim() ? "pl-10" : ""}`}
                  placeholder="Name or domain, e.g. notion.so"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  disabled={running}
                  maxLength={120}
                  autoComplete="off"
                />
              </div>
            </div>
            <div>
              <label htmlFor="description" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-zinc-500">
                What you do <span className="normal-case tracking-normal text-zinc-600">(or just the idea)</span>
              </label>
              <input
                id="description"
                className={inputClass}
                placeholder="e.g. AI note-taking for teams"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={running}
                maxLength={400}
                autoComplete="off"
              />
            </div>
          </div>

          <div className="mt-5">
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                Competitors{" "}
                <span className="normal-case tracking-normal text-zinc-600">
                  ({selectedCount} of {MAX_COMPETITORS} selected)
                </span>
              </span>
              {findNote && <span className="text-xs text-zinc-500">{findNote}</span>}
            </div>

            {picks.length > 0 && (
              <ul className="mb-3 flex flex-wrap gap-2" aria-label="Competitors">
                {picks.map((p) => (
                  <li
                    key={p.key}
                    className={`inline-flex items-center gap-0.5 rounded-full border p-1 text-sm transition ${
                      p.selected
                        ? "border-sky-500/60 bg-sky-500/10 text-zinc-100"
                        : "border-dashed border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500"
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={p.selected}
                      onClick={() => togglePick(p.key)}
                      disabled={running}
                      title={p.reason ?? (p.selected ? "Included in the watch. Click to skip." : "Click to include in the watch.")}
                      className="inline-flex items-center gap-2 rounded-full pl-1 pr-1.5 outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50 disabled:cursor-not-allowed"
                    >
                      <Logo name={p.name} domain={p.domain} size={22} />
                      <span className="font-medium">{p.name}</span>
                      {p.domain && <span className="text-xs text-zinc-500">{p.domain}</span>}
                      <span aria-hidden className={`text-xs ${p.selected ? "text-sky-400" : "text-zinc-500"}`}>
                        {p.selected ? "✓" : "+"}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${p.name}`}
                      onClick={() => setPicks((prev) => prev.filter((x) => x.key !== p.key))}
                      disabled={running}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:cursor-not-allowed"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap gap-3">
              <input
                aria-label="Add a competitor"
                className={`${inputClass} min-w-48 flex-1 sm:max-w-xs`}
                placeholder="Add one yourself: rival.com"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && draft.trim()) {
                    e.preventDefault();
                    commitDraft();
                  }
                }}
                disabled={running}
                maxLength={120}
                autoComplete="off"
              />
              <button
                type="button"
                onClick={commitDraft}
                disabled={running || !draft.trim()}
                className="rounded-lg border border-zinc-700 px-3 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Add
              </button>
              <button
                type="button"
                onClick={findCompetitors}
                disabled={running || finding || (!company.trim() && !description.trim())}
                className="inline-flex items-center gap-2 rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 py-2.5 text-sm font-semibold text-sky-300 transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {finding && <Spinner className="h-4 w-4" />}
                {finding ? "Finding…" : "Find competitors"}
              </button>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={running || finding}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {running && <Spinner className="h-4 w-4 !text-zinc-950" />}
              {running ? "Watching…" : "Run watch"}
            </button>
            <p className="text-xs text-zinc-500">
              Domains give the best results. Each run makes live, paid Glasser calls: 4 data sources per competitor.
              Finding competitors makes one or two.
            </p>
          </div>
          {formError && (
            <p role="alert" className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
              {formError}
            </p>
          )}
        </form>

        {hasRun && (
          <section aria-label="Progress">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">Live progress</h2>
              {spend && <span className="text-xs text-zinc-500">Glasser spend this run: ${spend}</span>}
            </div>
            <div className={`grid gap-4 ${competitors.length > 1 ? "md:grid-cols-2" : ""} ${competitors.length > 2 ? "lg:grid-cols-3" : ""}`}>
              {competitors.map((c) => (
                <div key={c.id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Logo name={c.name} domain={c.domain} size={28} />
                      <span className="truncate font-semibold text-zinc-50">{c.name}</span>
                    </span>
                    {c.domain && <span className="shrink-0 text-xs text-zinc-500">{c.domain}</span>}
                  </div>
                  <ul className="space-y-2.5">
                    {sources.map((s) => {
                      const st = c.sources[s.key];
                      return (
                        <li key={s.key} className="flex items-start gap-3 text-sm">
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                            <StatusIcon status={st.status} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={st.status === "waiting" ? "text-zinc-500" : "text-zinc-200"}>{s.label}</span>
                            <span className="block text-xs text-zinc-500">
                              {st.status === "running" && "Calling Glasser…"}
                              {st.status === "waiting" && s.via}
                              {st.status === "done" &&
                                `${st.signals.length} signal${st.signals.length === 1 ? "" : "s"}${st.provider ? ` via ${st.provider}` : ""}`}
                              {st.status === "empty" && `No results${st.provider ? ` from ${st.provider}` : ""}`}
                              {st.status === "error" && <span className="text-rose-300">{st.error}</span>}
                            </span>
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
          <section aria-label="Memo" className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-zinc-400">
                Memo
                {watched && (
                  <span className="flex min-w-0 items-center gap-2 normal-case tracking-normal text-zinc-300">
                    <span className="font-normal text-zinc-500">for</span>
                    <Logo name={watched.name} domain={watched.domain} size={20} />
                    <span className="truncate">{watched.name}</span>
                  </span>
                )}
                {memoStatus === "writing" && <Spinner className="h-3.5 w-3.5" />}
              </h2>
              <button
                type="button"
                onClick={copyMemo}
                disabled={!memo || memoStatus === "writing"}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {copied ? "Copied ✓" : "Copy memo"}
              </button>
            </div>
            {memo ? (
              <Markdown text={memo} />
            ) : memoStatus === "error" ? null : (
              <p className="flex items-center gap-2 text-sm text-zinc-500">
                {memoStatus === "writing" ? "Writing the memo…" : "The memo is written once every data source has reported."}
              </p>
            )}
            {memoStatus === "error" && (
              <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                {memoError}
              </p>
            )}
          </section>
        )}

        {hasRun && (
          <section aria-label="Raw signals" className="space-y-6">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">Raw signals</h2>
            {competitors.map((c) => (
              <div key={c.id}>
                <h3 className="mb-3 flex items-center gap-2.5 text-base font-semibold text-zinc-50">
                  <Logo name={c.name} domain={c.domain} size={24} />
                  {c.name}
                </h3>
                <div className="grid gap-4 md:grid-cols-2">
                  {sources.map((s) => {
                    const st = c.sources[s.key];
                    return (
                      <div key={s.key} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                        <div className="mb-3 flex items-baseline justify-between gap-3">
                          <span className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                            <Logo name={c.name} domain={c.domain} size={16} />
                            {s.label}
                          </span>
                          <span className="text-xs text-zinc-500">
                            {st.provider ? `${st.provider}${st.charge ? ` · $${st.charge}` : ""}` : s.via}
                          </span>
                        </div>
                        {st.status === "running" || st.status === "waiting" ? (
                          <p className="flex items-center gap-2 text-sm text-zinc-500">
                            {st.status === "running" && <Spinner className="h-3.5 w-3.5" />}
                            {st.status === "running" ? "Fetching live data…" : "Queued"}
                          </p>
                        ) : st.status === "error" ? (
                          <p className="text-sm text-rose-300">{st.error}</p>
                        ) : st.signals.length === 0 ? (
                          <p className="text-sm text-zinc-500">Glasser returned no results for this source.</p>
                        ) : (
                          <ul className="divide-y divide-zinc-800/80">
                            {st.signals.map((sig, i) => {
                              const href = safeHref(sig.url);
                              return (
                                <li key={i} className="py-2.5 first:pt-0 last:pb-0">
                                  {href ? (
                                    <a
                                      href={href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-sm font-medium text-zinc-100 underline-offset-2 hover:text-sky-300 hover:underline"
                                    >
                                      {sig.title}
                                    </a>
                                  ) : (
                                    <span className="text-sm font-medium text-zinc-100">{sig.title}</span>
                                  )}
                                  <div className="mt-0.5 text-xs text-zinc-500">
                                    {[sig.meta, href ? hostLabel(href) : null].filter(Boolean).map((part, j) => (
                                      <Fragment key={j}>
                                        {j > 0 && " · "}
                                        {part}
                                      </Fragment>
                                    ))}
                                  </div>
                                  {sig.snippet && <p className="mt-1 text-xs leading-relaxed text-zinc-400">{sig.snippet}</p>}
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
          </section>
        )}
      </main>
    </div>
  );
}
