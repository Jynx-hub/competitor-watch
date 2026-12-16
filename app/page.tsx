"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { parseHost, parseIdentity as parseEntry, type Identity } from "@/lib/domain";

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

// Landing-page comparison with a general chat assistant. Every row describes something this app does on each run.
const COMPARISON = [
  {
    topic: "Where the facts come from",
    chat: "Training data that stops at a cutoff date, or whatever a quick web search happens to turn up.",
    watch: "Live, paid Glasser calls made the moment you click: news, open roles, Google results and ranked SEO keywords.",
  },
  {
    topic: "How much it checks",
    chat: "One thread at a time. What gets looked up depends on how the conversation goes.",
    watch: "Four structured data sources for every competitor, pulled in parallel for up to three rivals.",
  },
  {
    topic: "Can you verify it",
    chat: "Confident answers that are hard to check, with sources only if you ask and they hold up.",
    watch: "Every claim in the memo links to the page it came from, with the raw signals listed underneath.",
  },
  {
    topic: "What it takes from you",
    chat: "Prompt writing and follow-ups, and a different shape of answer each time you ask.",
    watch: "One click. No prompt to write, and the same sources and memo format on every run.",
  },
  {
    topic: "What you walk away with",
    chat: "A chat transcript you still have to turn into a plan.",
    watch: "A short memo that ends in numbered actions for this week, each tied to the signal behind it.",
  },
];

// A competitor chip in the form. Suggested chips come from /api/competitors.
type PickSource = "glasser" | "model";
type Pick = Identity & { key: string; reason: string | null; suggested: boolean; selected: boolean; source: PickSource | null };

// One NDJSON line from /api/competitors. pending: Glasser is still sourcing, another line follows.
type FindResult = {
  company?: Identity;
  competitors: Array<Identity & { reason: string | null; source?: PickSource }>;
  from_glasser?: number;
  grounding?: "similar" | "search" | null;
  glasser_usd?: string;
  warning?: string | null;
  pending?: boolean;
};

const MAX_COMPETITORS = 3;
const pickKey = (c: Identity) => (c.domain ?? c.name).toLowerCase();

function addPick(
  picks: Pick[],
  entry: Identity,
  extra?: { reason: string | null; suggested: boolean; source?: PickSource | null },
): Pick[] {
  const key = pickKey(entry);
  if (!entry.name || picks.some((p) => p.key === key)) return picks;
  const selected = picks.filter((p) => p.selected).length < MAX_COMPETITORS;
  return [
    ...picks,
    { ...entry, key, reason: extra?.reason ?? null, suggested: extra?.suggested ?? false, selected, source: extra?.source ?? null },
  ];
}

// A plain name still gets a logo. Favicon candidates, most likely first: the name itself
// when it reads as a domain ("Copy.ai"), "<brand>.ai" for "Perplexity AI", then common TLDs.
// Long free text (a description standing in for the name) is not worth a guess.
const LOGO_TLDS = ["com", "ai", "io", "co"];
function guessDomains(name: string): string[] {
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!slug || slug.length > 30) return [];
  const asTyped = parseHost(name.replace(/\s+/g, ""));
  const aiBrand = /\sAI$/i.test(name.trim()) && slug.length > 2 ? `${slug.slice(0, -2)}.ai` : null;
  const all = [asTyped, aiBrand, ...LOGO_TLDS.map((tld) => `${slug}.${tld}`)].filter((d): d is string => Boolean(d));
  return [...new Set(all)];
}

// Company logo from Google's favicon service, with a letter avatar when no domain is
// known or guessable, the image fails, or Google answers with its 16px placeholder globe.
function Logo({ name, domain: known, size = 20 }: { name: string; domain: string | null; size?: number }) {
  const [failed, setFailed] = useState<string[]>([]);
  const domain = (known ? [known] : guessDomains(name)).find((d) => !failed.includes(d));
  const fail = (d: string) => setFailed((prev) => (prev.includes(d) ? prev : [...prev, d]));
  if (!domain) {
    return (
      <span
        aria-hidden
        className="inline-flex shrink-0 select-none items-center justify-center rounded-md bg-ink font-mono font-semibold uppercase text-surface"
        style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      >
        {name.trim().charAt(0) || "?"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={domain}
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="shrink-0 rounded-md border border-line bg-surface object-contain"
      style={{ width: size, height: size }}
      onError={() => fail(domain)}
      onLoad={(e) => {
        if (e.currentTarget.naturalWidth <= 16) fail(domain);
      }}
    />
  );
}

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
    "mx-0.5 inline whitespace-nowrap max-sm:whitespace-normal max-sm:box-decoration-clone max-sm:[overflow-wrap:anywhere] rounded-md bg-accent-soft px-1.5 py-0.5 align-baseline text-[0.8em] font-medium text-accent-deep transition-colors duration-150 hover:bg-accent hover:text-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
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
        <ol key={key++} className={actions ? "grid grid-cols-1 gap-x-10 gap-y-5 lg:grid-cols-2" : "space-y-3"}>
          {list.items.map((item, idx) => (
            <li key={idx} className="flex gap-3 sm:gap-4">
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
  return <div className="space-y-4 break-words text-base">{blocks}</div>;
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

// First point of a memo section as plain text, for the one-line summary on the Overview tab.
function firstPoint(body: string): string | null {
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const text = line
      .replace(/^([-*]|\d+[.)])\s+/, "")
      .replace(/\s*\(\[[^\]]+\]\(https?:\/\/[^\s)]+\)\)/g, "")
      .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/https?:\/\/[^\s)]+/g, "")
      .trim();
    if (text) return text;
  }
  return null;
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
  // Results view: "overview" or a competitor id, plus which raw-signal cards are expanded.
  const [tab, setTab] = useState("overview");
  const [open, setOpen] = useState<Record<string, boolean>>({});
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
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        setFormError(data?.error ?? `Could not find competitors (HTTP ${res.status}).`);
        return;
      }
      // NDJSON: quick model picks arrive first, then the list sourced from live Glasser data replaces them.
      let shown = false;
      const apply = (data: FindResult) => {
        if (!Array.isArray(data?.competitors)) return;
        const found = data.competitors;
        const replacing = shown;
        if (data.company?.name) setResolved({ input: inputKey, name: data.company.name, domain: data.company.domain ?? null });
        // Keep what the user typed in by hand and any choice already made on a chip that is still in the list.
        setPicks((prev) => {
          const chosen = new Map(prev.filter((p) => p.suggested).map((p) => [p.key, p.selected]));
          const next = found.reduce(
            (acc, c) =>
              addPick(acc, { name: c.name, domain: c.domain ?? null }, { reason: c.reason ?? null, suggested: true, source: c.source ?? "model" }),
            prev.filter((p) => !p.suggested),
          );
          if (!replacing) return next;
          const kept = next.map((p) => (p.suggested && chosen.has(p.key) ? { ...p, selected: chosen.get(p.key) as boolean } : p));
          // Never leave more chips selected than a run can watch.
          let over = kept.filter((p) => p.selected).length - MAX_COMPETITORS;
          if (over <= 0) return kept;
          return [...kept]
            .reverse()
            .map((p) => (p.selected && over-- > 0 ? { ...p, selected: false } : p))
            .reverse();
        });
        shown = true;
        setFinding(false);
        const fromGlasser = data.from_glasser ?? 0;
        const fromModel = found.length - fromGlasser;
        setFindNote(
          data.pending
            ? `${found.length} quick picks from gpt-4o-mini. Sourcing candidates from live Glasser data…`
            : (data.warning ??
                `${fromGlasser} of ${found.length} sourced from ${
                  data.grounding === "similar" ? "Glasser similar-company and search data" : "live Glasser search results"
                }, ranked by gpt-4o-mini${fromModel > 0 ? `; ${fromModel} from the model alone` : ""}${
                  data.glasser_usd && data.glasser_usd !== "0.00" ? ` (Glasser $${data.glasser_usd})` : ""
                }. Click a chip to include or skip it.`),
        );
      };
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        buffer = done ? "" : (lines.pop() ?? "");
        for (const l of lines) if (l.trim()) apply(JSON.parse(l) as FindResult);
        if (done) break;
      }
      if (!shown) setFormError("Could not find competitors. Try again.");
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
    setTab("overview");
    setOpen({});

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

  const sectionsFor = (c: Competitor) => changeSections.filter((s) => findCompetitor(s.heading)?.id === c.id);
  const unmatchedSections = changeSections.filter((s) => !findCompetitor(s.heading));
  const signalCount = (c: Competitor) => sources.reduce((k, s) => k + (c.sources[s.key]?.signals.length ?? 0), 0);
  const activeCompetitor = competitors.find((c) => c.id === tab) ?? null;

  const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  const insetRing = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";
  const tabClass = (selected: boolean) =>
    `inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-3 text-sm font-medium transition-colors duration-150 ${insetRing} ${
      selected ? "bg-accent-soft text-accent-deep" : "text-slate-600 hover:bg-canvas hover:text-ink"
    }`;
  const inputClass =
    "h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink placeholder:text-slate-500 outline-none transition-colors duration-150 hover:border-slate-400 focus:border-accent focus:ring-4 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-slate-500";
  const labelClass = "mb-2 block text-sm font-medium text-ink";
  const cardClass = "rounded-xl border border-line bg-surface shadow-card";
  const sectionLabel = "font-mono text-xs font-medium uppercase tracking-[0.12em] text-slate-500";

  return (
    <div className="min-h-screen overflow-x-clip bg-canvas text-slate-700">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-3">
            <img src="/logo.svg" alt="" aria-hidden className="h-8 w-8 rounded-lg" />
            <span className="text-base font-semibold tracking-tight text-ink">Competitor Watch</span>
          </div>
          <a
            href="https://glasser.ai"
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-slate-600 sm:min-h-0 transition-colors duration-150 hover:text-ink ${focusRing}`}
          >
            <span aria-hidden className="h-2 w-2 rounded-full bg-emerald-500" />
            <span className="max-[420px]:sr-only">Powered by </span>Glasser
            <ExternalIcon />
          </a>
        </div>
      </header>

      <main className="relative mx-auto max-w-7xl px-4 pb-16 sm:px-8 sm:pb-24">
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
              : "relative grid grid-cols-1 items-center gap-8 pb-12 pt-8 sm:gap-12 sm:pb-16 sm:pt-16 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16 lg:pt-24"
          }
        >
          {!hasRun && (
            <div className="min-w-0 max-w-2xl">
              <p className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-accent">
                GTM agent on live Glasser data
              </p>
              <h1 className="mt-3 font-display text-[2.5rem] leading-[1.06] tracking-tight text-ink sm:mt-4 sm:text-6xl sm:leading-[1.04] lg:text-7xl">
                Your competitors moved this week. <em className="text-accent">Know your next move.</em>
              </h1>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600 sm:mt-6 sm:text-lg">
                Name up to three rivals. Competitor Watch pulls their news, hiring and search signals live through
                Glasser, then writes a cited memo that ends with what to do this week.
              </p>
              <div className="mt-6 sm:mt-8">
                <p className="text-sm font-medium text-ink">Checked live for every competitor</p>
                <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-6">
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
            className={`min-w-0 rounded-xl border border-line bg-surface ${hasRun ? "p-4 shadow-card sm:p-5" : "p-5 shadow-raised sm:p-8"}`}
          >
            {!hasRun && (
              <div className="mb-6">
                <h2 className="text-xl font-semibold tracking-tight text-ink">Start a watch</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Domains give the best results. Not sure who to watch? Find competitors for you.
                </p>
              </div>
            )}
            <div className={hasRun ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)] lg:items-start" : "space-y-5 sm:space-y-6"}>
              <div>
                <label htmlFor="company" className={labelClass}>
                  Your company
                </label>
                <div className="relative">
                  {me && company.trim() && (
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2">
                      <Logo name={me.name} domain={me.domain} size={24} />
                    </span>
                  )}
                  <input
                    id="company"
                    className={`${inputClass} ${me && company.trim() ? "pl-11" : ""}`}
                    placeholder="Name or domain, e.g. acme.ai"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    disabled={running}
                    maxLength={120}
                    autoComplete="off"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="description" className={labelClass}>
                  What you do <span className="font-normal text-slate-500">(or just the idea)</span>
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
              <div>
                <span className={labelClass}>
                  Competitors{" "}
                  <span className="font-normal text-slate-500">
                    ({selectedCount} of {MAX_COMPETITORS} selected)
                  </span>
                </span>

                {picks.length > 0 && (
                  <ul className="mb-3 flex flex-wrap gap-2" aria-label="Competitors">
                    {picks.map((p) => (
                      <li
                        key={p.key}
                        className={`inline-flex max-w-full animate-rise items-center gap-0.5 rounded-full border p-0 text-sm sm:p-1 transition-colors duration-150 ${
                          p.selected
                            ? "border-accent/40 bg-accent-soft text-ink"
                            : "border-dashed border-slate-300 bg-surface text-slate-600 hover:border-slate-400"
                        }`}
                      >
                        <button
                          type="button"
                          aria-pressed={p.selected}
                          onClick={() => togglePick(p.key)}
                          disabled={running}
                          title={p.reason ?? (p.selected ? "Included in the watch. Click to skip." : "Click to include in the watch.")}
                          className={`inline-flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-full py-0.5 pl-2 pr-1.5 disabled:cursor-not-allowed sm:min-h-0 sm:pl-1 ${focusRing}`}
                        >
                          <Logo name={p.name} domain={p.domain} size={22} />
                          <span className="truncate font-medium">{p.name}</span>
                          {p.domain && <span className="hidden truncate font-mono text-xs text-slate-500 sm:inline">{p.domain}</span>}
                          {p.source && (
                            <span
                              title={
                                p.source === "glasser"
                                  ? "Sourced from live Glasser data"
                                  : "Suggested by gpt-4o-mini, not found in Glasser data"
                              }
                              className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${
                                p.source === "glasser" ? "bg-accent text-surface" : "border border-slate-300 text-slate-500"
                              }`}
                            >
                              {p.source === "glasser" ? "Glasser" : "AI"}
                            </span>
                          )}
                          <span
                            aria-hidden
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                              p.selected ? "bg-accent text-surface" : "border border-slate-300 text-slate-500"
                            }`}
                          >
                            {p.selected ? "✓" : "+"}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${p.name}`}
                          onClick={() => setPicks((prev) => prev.filter((x) => x.key !== p.key))}
                          disabled={running}
                          className={`flex h-11 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-base text-slate-500 sm:h-6 sm:w-6 sm:text-sm transition-colors duration-150 hover:bg-line hover:text-ink disabled:cursor-not-allowed ${focusRing}`}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap gap-2">
                  <input
                    aria-label="Add a competitor"
                    className={`${inputClass} min-w-40 flex-1`}
                    placeholder="Add one yourself: rival.ai or rival.com"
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
                    className={`inline-flex h-11 cursor-pointer items-center rounded-lg border border-line bg-surface px-4 text-sm font-medium text-ink transition-colors duration-150 hover:border-slate-400 hover:bg-canvas disabled:cursor-not-allowed disabled:text-slate-400 ${focusRing}`}
                  >
                    Add
                  </button>
                </div>
                <button
                  type="button"
                  onClick={findCompetitors}
                  disabled={running || finding || (!company.trim() && !description.trim())}
                  className={`mt-3 inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-4 text-sm font-semibold text-accent-deep transition-colors duration-150 hover:border-accent hover:bg-accent hover:text-surface disabled:cursor-not-allowed disabled:border-line disabled:bg-canvas disabled:text-slate-400 ${focusRing} ${
                    hasRun ? "w-full sm:w-auto" : "w-full"
                  }`}
                >
                  {finding ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.6-3.6M11 8v6M8 11h6" />
                    </svg>
                  )}
                  {finding ? "Finding competitors…" : "Find competitors for me"}
                </button>
                {findNote && <p className="mt-2 text-xs leading-relaxed text-slate-600">{findNote}</p>}
              </div>
            </div>
            <div className={`flex flex-wrap items-center gap-x-4 gap-y-3 ${hasRun ? "mt-4" : "mt-6"}`}>
              <button
                type="submit"
                disabled={running || finding}
                className={`inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-accent px-6 text-base font-semibold text-surface shadow-card transition-colors duration-150 hover:bg-accent-deep active:bg-accent-deep disabled:cursor-not-allowed disabled:bg-slate-400 disabled:shadow-none ${focusRing} ${
                  hasRun ? "w-full sm:w-auto" : "w-full"
                }`}
              >
                {running && <Spinner className="h-4 w-4 text-surface" />}
                {running ? "Watching…" : hasRun ? "Run again" : "Run watch"}
              </button>
              {!hasRun && (
                <p className="text-sm leading-relaxed text-slate-600">
                  Each run makes live, paid Glasser calls: 4 data sources per competitor, plus one lookup for a
                  competitor typed without a domain. Finding competitors makes one or two.
                </p>
              )}
            </div>
            {formError && (
              <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">
                {formError}
              </p>
            )}
          </form>
        </section>

        {!hasRun && (
          <section aria-label="How it works" className="relative border-t border-line pt-10">
            <ol className="grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-0 md:divide-x md:divide-line">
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

        {!hasRun && (
          <section aria-labelledby="why-heading" className="relative mt-12 border-t border-line pt-8 sm:mt-16 sm:pt-10">
            <p className={sectionLabel}>Compared</p>
            <h2 id="why-heading" className="mt-2 font-display text-3xl leading-tight tracking-tight text-ink sm:text-5xl">
              Why not just ask Claude or ChatGPT?
            </h2>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
              A chat assistant is great for thinking out loud. Tracking competitors needs fresh data, the same checks
              every week, and proof you can click.
            </p>
            <div className="mt-8 md:overflow-hidden md:rounded-xl md:border md:border-line md:bg-surface md:shadow-card">
              <div aria-hidden className="hidden border-b border-line md:grid md:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1fr)]">
                <span />
                <span className="px-6 py-4 font-mono text-xs font-medium uppercase tracking-[0.12em] text-slate-500">
                  Chat assistant
                </span>
                <span className="flex items-center gap-2 bg-accent-soft px-6 py-4 font-mono text-xs font-medium uppercase tracking-[0.12em] text-accent-deep">
                  <span className="h-2 w-2 rounded-full bg-accent" />
                  Competitor Watch
                </span>
              </div>
              <ul className="grid grid-cols-1 gap-4 md:block md:divide-y md:divide-line">
                {COMPARISON.map((row) => (
                  <li key={row.topic} className="max-md:overflow-hidden max-md:rounded-xl max-md:border max-md:border-line max-md:bg-surface max-md:shadow-card md:grid md:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1fr)]">
                    <h3 className="px-4 pt-4 text-base font-semibold tracking-tight text-ink md:px-6 md:py-5">{row.topic}</h3>
                    <div className="flex gap-3 px-4 py-3.5 md:px-6 md:py-5">
                      <svg className="mt-1 h-4 w-4 shrink-0 text-slate-400" viewBox="0 0 20 20" fill="none" aria-hidden>
                        <path d="M5 10h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                      </svg>
                      <p className="leading-relaxed text-slate-600">
                        <span className="mb-1 block font-mono text-xs font-medium uppercase tracking-[0.12em] text-slate-500 md:hidden">
                          Chat assistant
                        </span>
                        {row.chat}
                      </p>
                    </div>
                    <div className="flex gap-3 bg-accent-soft px-4 py-3.5 md:px-6 md:py-5">
                      <svg className="mt-1 h-4 w-4 shrink-0 text-accent" viewBox="0 0 20 20" fill="none" aria-hidden>
                        <path d="m4.5 10.5 3.5 3.5 7.5-8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <p className="leading-relaxed text-ink">
                        <span className="mb-1 block font-mono text-xs font-medium uppercase tracking-[0.12em] text-accent-deep md:hidden">
                          Competitor Watch
                        </span>
                        {row.watch}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {hasRun && (
          <section aria-label="Progress" className="mt-10">
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
              <div>
                <p className={sectionLabel}>Live Glasser calls</p>
                <h1 className="mt-2 flex items-center gap-3 font-display text-3xl leading-tight tracking-tight text-ink sm:text-5xl">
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
              className={`mt-6 grid grid-cols-1 gap-4 ${competitors.length > 1 ? "md:grid-cols-2" : ""} ${competitors.length > 2 ? "lg:grid-cols-3" : ""}`}
            >
              {competitors.map((c) => (
                <div key={c.id} className={`${cardClass} animate-rise p-4 sm:p-5`}>
                  <div className="mb-3 flex min-h-10 items-center gap-3">
                    <Logo name={c.name} domain={c.domain} size={36} />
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
          <section ref={memoSectionRef} aria-label="Results" className="mt-12 scroll-mt-4 sm:mt-16 sm:scroll-mt-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <p className={`${sectionLabel} flex items-center gap-2`}>
                  This week&apos;s memo
                  {memoStatus === "writing" && <Spinner className="h-3.5 w-3.5 text-accent" />}
                </p>
                <h2 className="mt-2 font-display text-3xl leading-tight tracking-tight text-ink sm:text-5xl">
                  {parsedMemo.title ?? "What changed, and what to do about it"}
                </h2>
                {watched && (
                  <p className="mt-3 flex min-w-0 items-center gap-2 text-sm text-slate-600">
                    Written for
                    <Logo name={watched.name} domain={watched.domain} size={22} />
                    <span className="truncate font-semibold text-ink">{watched.name}</span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={copyMemo}
                disabled={!memo || memoStatus === "writing"}
                className={`inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-medium text-ink shadow-card sm:w-auto transition-colors duration-150 hover:border-slate-400 hover:bg-canvas disabled:cursor-not-allowed disabled:text-slate-400 disabled:shadow-none ${focusRing}`}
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

            <div
              role="tablist"
              aria-label="Results by competitor"
              className={`${cardClass} mt-8 flex gap-1 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none] [-webkit-overflow-scrolling:touch]`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={!activeCompetitor}
                onClick={() => setTab("overview")}
                className={tabClass(!activeCompetitor)}
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M4 4h7v7H4zM13 4h7v4h-7zM13 12h7v8h-7zM4 15h7v5H4z" />
                </svg>
                Overview
              </button>
              {competitors.map((c) => {
                const selected = activeCompetitor?.id === c.id;
                const busy = running && sources.some((s) => !isSettled(c.sources[s.key]));
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(c.id)}
                    className={tabClass(selected)}
                  >
                    <Logo name={c.name} domain={c.domain} size={20} />
                    <span className="max-w-40 truncate">{c.name}</span>
                    {busy ? (
                      <Spinner className="h-3.5 w-3.5 text-accent" />
                    ) : (
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-xs tabular-nums ${
                          selected ? "bg-surface text-accent-deep" : "bg-canvas text-slate-500"
                        }`}
                      >
                        {signalCount(c)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div role="tabpanel" className="mt-6">
              {activeCompetitor ? (
                (() => {
                  const c = activeCompetitor;
                  const mine = sectionsFor(c);
                  return (
                    <div key={c.id} className="animate-rise space-y-6">
                      <header className="flex items-center gap-3">
                        <Logo name={c.name} domain={c.domain} size={40} />
                        <div className="min-w-0">
                          <h3 className="truncate text-2xl font-semibold leading-tight tracking-tight text-ink">{c.name}</h3>
                          {c.domain && <p className="truncate font-mono text-xs text-slate-500">{c.domain}</p>}
                        </div>
                      </header>

                      <article className={`${cardClass} p-4 sm:p-6`}>
                        <h4 className={`${sectionLabel} mb-4`}>What changed</h4>
                        {mine.some((sec) => sec.body) ? (
                          <div className="space-y-4">
                            {mine.map((sec, i) => (sec.body ? <Markdown key={i} text={sec.body} /> : null))}
                          </div>
                        ) : memoStatus === "error" ? (
                          <p className="text-sm text-rose-700">{memoError}</p>
                        ) : mine.length > 0 || memoStatus === "writing" ? (
                          <div aria-hidden className="space-y-3">
                            <div className="h-3 w-11/12 animate-pulse rounded bg-line" />
                            <div className="h-3 w-4/5 animate-pulse rounded bg-line" />
                            <div className="h-3 w-2/3 animate-pulse rounded bg-line" />
                          </div>
                        ) : (
                          <p className="text-sm text-slate-600">
                            {memo
                              ? `The memo did not call out changes for ${c.name}.`
                              : "The memo is written once every data source has reported."}
                          </p>
                        )}
                      </article>

                      <div>
                        <h4 className={sectionLabel}>Raw signals from Glasser</h4>
                        <p className="mt-1 text-sm text-slate-600">
                          Everything the memo was written from, with a link to each source.
                        </p>
                        <div className="mt-4 grid grid-cols-1 items-start gap-4 md:grid-cols-2">
                          {sources.map((s) => {
                            const st = c.sources[s.key];
                            const cardId = `${c.id}:${s.key}`;
                            const isOpen = Boolean(open[cardId]);
                            return (
                              <div key={s.key} className={`${cardClass} overflow-hidden`}>
                                <button
                                  type="button"
                                  aria-expanded={isOpen}
                                  onClick={() => setOpen((prev) => ({ ...prev, [cardId]: !prev[cardId] }))}
                                  className={`flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-canvas ${insetRing}`}
                                >
                                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-accent">
                                    <SourceGlyph sourceKey={s.key} />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-[15px] font-semibold text-ink">{s.label}</span>
                                    <span className="block truncate font-mono text-xs text-slate-500">
                                      {st.provider ? `${st.provider}${st.charge ? ` · $${st.charge}` : ""}` : s.via}
                                    </span>
                                  </span>
                                  <StatusChip st={st} />
                                  <svg
                                    className={`h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
                                    viewBox="0 0 20 20"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden
                                  >
                                    <path d="m5 7.5 5 5 5-5" />
                                  </svg>
                                </button>
                                {isOpen && (
                                  <div className="border-t border-line px-4 py-4">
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
                                            <li key={i} className="py-3 [overflow-wrap:anywhere] first:pt-0 last:pb-0">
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
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="space-y-6">
                  {memoStatus === "error" && (
                    <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                      {memoError}
                    </p>
                  )}
                  {memo ? (
                    <>
                      {parsedMemo.intro && (
                        <div className={`${cardClass} p-4 sm:p-6`}>
                          <Markdown text={parsedMemo.intro} />
                        </div>
                      )}
                      {actionSections.map((sec, i) => (
                        <article
                          key={i}
                          className="animate-rise rounded-xl border border-amber-300 bg-amber-50 p-4 shadow-card sm:p-8"
                        >
                          <header className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
                            <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-400 text-ink">
                              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />
                              </svg>
                            </span>
                            <h3 className="font-display text-2xl leading-tight tracking-tight text-ink sm:text-4xl">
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
                    </>
                  ) : memoStatus === "error" ? null : (
                    <div className={`${cardClass} p-4 sm:p-6`}>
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

                  <div className={`${cardClass} overflow-hidden`}>
                    <p className={`${sectionLabel} border-b border-line px-4 py-3 sm:px-5`}>Competitors at a glance</p>
                    <ul className="divide-y divide-line">
                      {competitors.map((c) => {
                        const summary = sectionsFor(c)
                          .map((sec) => firstPoint(sec.body))
                          .find(Boolean);
                        const count = signalCount(c);
                        return (
                          <li key={c.id}>
                            <button
                              type="button"
                              onClick={() => setTab(c.id)}
                              className={`flex w-full cursor-pointer items-center gap-3 px-4 py-4 text-left sm:gap-4 sm:px-5 transition-colors duration-150 hover:bg-canvas ${insetRing}`}
                            >
                              <Logo name={c.name} domain={c.domain} size={32} />
                              <span className="min-w-0 flex-1">
                                <span className="flex min-w-0 items-baseline gap-2">
                                  <span className="truncate text-base font-semibold tracking-tight text-ink">{c.name}</span>
                                  {c.domain && (
                                    <span className="hidden truncate font-mono text-xs text-slate-500 sm:inline">{c.domain}</span>
                                  )}
                                </span>
                                <span className="mt-0.5 line-clamp-2 text-sm leading-relaxed text-slate-600 sm:line-clamp-1">
                                  {summary ??
                                    (memoStatus === "done"
                                      ? "No changes called out in the memo."
                                      : memoStatus === "error"
                                        ? "The memo could not be written. Open the tab for the raw signals."
                                        : "Summary appears once the memo is written.")}
                                </span>
                              </span>
                              <span className="shrink-0 whitespace-nowrap font-mono text-xs text-slate-500">
                                {count} signal{count === 1 ? "" : "s"}
                              </span>
                              <svg className="h-4 w-4 shrink-0 text-slate-400" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                <path d="m7.5 5 5 5-5 5" />
                              </svg>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {unmatchedSections.map((sec, i) => (
                    <article key={i} className={`${cardClass} animate-rise p-4 sm:p-6`}>
                      <h3 className="mb-4 border-b border-line pb-4 text-xl font-semibold leading-tight tracking-tight text-ink">
                        {renderInline(sec.heading)}
                      </h3>
                      {sec.body && <Markdown text={sec.body} />}
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
