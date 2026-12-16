import { connection } from "next/server";
import {
  OPENAI_MODEL,
  OPENAI_URL,
  WatchError,
  clip,
  fromMicros,
  glasser,
  parseTarget,
  readJson,
  resolveDomain,
  rows,
  str,
  toMicros,
  type Row,
  type Target,
} from "@/lib/glasser";

export const maxDuration = 60;

const SOURCES = [
  { key: "search", label: "Google footprint", via: "Web research · search" },
  { key: "news", label: "Recent news", via: "Web research · news" },
  { key: "hiring", label: "Hiring signals", via: "Company intelligence · jobs" },
  { key: "seo", label: "SEO keywords", via: "SEO research · ranked keywords" },
] as const;

type SourceKey = (typeof SOURCES)[number]["key"];

type Signal = {
  title: string;
  url: string | null;
  meta: string | null;
  snippet: string | null;
};

type SourceResult = {
  signals: Signal[];
  provider: string | null;
  charge: string | null;
};

function joinMeta(parts: Array<string | null | undefined>): string | null {
  const kept = parts.filter((p): p is string => Boolean(p));
  return kept.length ? kept.join(" · ") : null;
}

// Never query a bare brand word: "Coda" alone is a film and "Confluence" a reviewer
// site. With the domain known, the query is the name plus its domain.
function queryFor(t: Target): string {
  if (!t.domain) return t.name;
  return t.name.toLowerCase() === t.domain ? t.domain : `${t.name} ${t.domain}`;
}

// A typed name with no domain: resolve the company's site before any source runs.
// Glasser searches for the official site while gpt-4o-mini proposes a domain, knowing
// whose competitor this is; resolveDomain prefers a proposal the live results confirm.
async function resolveTarget(
  apiKey: string,
  openaiKey: string,
  t: Target,
  company: string,
  addCharge: (c: string | null) => void,
): Promise<string | null> {
  const [results, guess] = await Promise.all([
    glasser(
      apiKey,
      "web_research",
      { action: "search", query: `${t.name} company official website`, limit: 6 },
      { timeoutMs: 8_000 },
    ).then(
      (r) => {
        addCharge(r.charge);
        return rows(r.output.results).map((x) => ({ url: str(x.url) }));
      },
      () => [] as Array<{ url: string | null }>,
    ),
    fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 0,
        max_tokens: 30,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: `Primary website domain of the company or product "${t.name}", a competitor of ${company}. JSON: {"domain":"example.com"}, or {"domain":null} if unsure.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(4_500),
      cache: "no-store",
    }).then(
      async (res) => {
        if (!res.ok) return null;
        const data = await readJson(res);
        try {
          const content = str(((rows(data.choices)[0]?.message ?? {}) as Row).content) ?? "{}";
          const d = str((JSON.parse(content) as Row).domain);
          return d ? parseTarget(d, "x").domain : null;
        } catch {
          return null;
        }
      },
      () => null,
    ),
  ]);
  return resolveDomain(t.name, results, guess);
}

async function fetchSearch(apiKey: string, t: Target): Promise<SourceResult> {
  const r = await glasser(apiKey, "web_research", { action: "search", query: queryFor(t), limit: 10 });
  const signals = rows(r.output.results).map((x) => ({
    title: str(x.title) ?? str(x.url) ?? "Untitled result",
    url: str(x.url),
    meta: joinMeta([x.position != null ? `Google #${str(x.position)}` : null, str(x.date_text)]),
    snippet: clip(x.snippet),
  }));
  return { signals, provider: r.provider, charge: r.charge };
}

async function fetchNews(apiKey: string, t: Target): Promise<SourceResult> {
  const r = await glasser(apiKey, "web_research", { action: "news", query: queryFor(t), limit: 10 });
  const signals = rows(r.output.items).map((x) => ({
    title: str(x.title) ?? "Untitled article",
    url: str(x.url),
    meta: joinMeta([str(x.source), str(x.date_text) ?? str(x.published_at)?.slice(0, 10)]),
    snippet: clip(x.snippet),
  }));
  return { signals, provider: r.provider, charge: r.charge };
}

async function fetchHiring(apiKey: string, domain: string): Promise<SourceResult> {
  const r = await glasser(apiKey, "company_intelligence", { action: "jobs", domain, limit: 15 });
  const signals = rows(r.output.items).map((x) => {
    const seen = str(x.posted_at) ?? str(x.first_seen_at);
    const cats = Array.isArray(x.categories) ? x.categories.map(str).filter(Boolean).join(", ") : null;
    return {
      title: str(x.title) ?? "Open role",
      url: str(x.url),
      meta: joinMeta([str(x.location), str(x.seniority), cats, seen ? `first seen ${seen.slice(0, 10)}` : null]),
      snippet: null,
    };
  });
  return { signals, provider: r.provider, charge: r.charge };
}

async function fetchSeo(apiKey: string, domain: string): Promise<SourceResult> {
  const r = await glasser(apiKey, "seo_research", { action: "ranked_keywords", domain, limit: 10 });
  const signals = rows(r.output.items).map((x) => ({
    title: str(x.keyword) ?? "Keyword",
    url: str(x.url),
    meta: joinMeta([
      x.position != null ? `ranks #${str(x.position)}` : null,
      x.volume != null ? `${str(x.volume)} searches/mo` : null,
      x.traffic != null ? `~${str(x.traffic)} visits/mo` : null,
    ]),
    snippet: null,
  }));
  return { signals, provider: r.provider, charge: r.charge };
}

type Emit = (event: Row) => void;
type Collected = { target: Target; sources: Partial<Record<SourceKey, Signal[]>> };

async function watchCompetitor(
  apiKey: string,
  openaiKey: string,
  company: string,
  t: Target,
  emit: Emit,
  addCharge: (c: string | null) => void,
): Promise<Collected> {
  const collected: Collected = { target: t, sources: {} };

  const run = async (source: SourceKey, job: () => Promise<SourceResult>): Promise<Signal[]> => {
    emit({ type: "source", competitor: t.id, source, status: "running" });
    try {
      const result = await job();
      addCharge(result.charge);
      collected.sources[source] = result.signals;
      emit({
        type: "source",
        competitor: t.id,
        source,
        status: result.signals.length ? "done" : "empty",
        signals: result.signals,
        provider: result.provider,
        charge: result.charge,
      });
      return result.signals;
    } catch (err) {
      const message =
        err instanceof WatchError
          ? err.message
          : err instanceof Error && err.name === "TimeoutError"
            ? "Glasser call timed out."
            : "Glasser call failed unexpectedly.";
      if (!(err instanceof WatchError)) console.error(`[watch] ${source} failed`, err instanceof Error ? err.name : "unknown");
      emit({ type: "source", competitor: t.id, source, status: "error", error: message });
      return [];
    }
  };

  // Every source is queried by domain, or by name plus domain. A typed bare name is
  // resolved to its domain first; only if that fails do search and news fall back to the name.
  let domain = t.domain;
  if (!domain) {
    domain = await resolveTarget(apiKey, openaiKey, t, company, addCharge);
    if (domain) {
      t.domain = domain;
      emit({ type: "competitor", competitor: t.id, domain });
    }
  }

  const searchP = run("search", () => fetchSearch(apiKey, t));
  const newsP = run("news", () => fetchNews(apiKey, t));

  const needsDomain = (source: SourceKey, job: (d: string) => Promise<SourceResult>) =>
    domain
      ? run(source, () => job(domain as string))
      : Promise.resolve(
          emit({
            type: "source",
            competitor: t.id,
            source,
            status: "error",
            error: "Could not resolve a website for this name. Enter the competitor as a domain (e.g. acme.ai or acme.com).",
          }),
        );

  await Promise.all([
    searchP,
    newsP,
    needsDomain("hiring", (d) => fetchHiring(apiKey, d)),
    needsDomain("seo", (d) => fetchSeo(apiKey, d)),
  ]);
  return collected;
}

function buildMemoMessages(company: string, collected: Collected[]) {
  const today = new Date().toISOString().slice(0, 10);
  const payload = collected.map((c) => ({
    competitor: c.target.name,
    domain: c.target.domain,
    signals: Object.fromEntries(
      SOURCES.map((s) => [
        s.label,
        (c.sources[s.key] ?? []).slice(0, 8).map((sig) => ({
          title: sig.title,
          url: sig.url,
          meta: sig.meta,
          snippet: sig.snippet ? sig.snippet.slice(0, 200) : null,
        })),
      ]),
    ),
  }));

  const system = [
    "You are a sharp go-to-market analyst writing a weekly competitor memo for a founder.",
    "Use ONLY the live signals provided in the user message. Never invent facts, numbers, dates or URLs.",
    "Every 'What changed' bullet must cite its evidence with a markdown link whose URL is copied exactly from a signal, e.g. ([source](https://...)).",
    "If a data source returned nothing for a competitor, say so in one short bullet instead of guessing.",
    "Be specific and brief. No preamble, no closing remarks.",
  ].join(" ");

  const user = [
    `My company: ${company}`,
    `Date: ${today}`,
    "",
    "Write the memo in exactly this markdown structure:",
    `# Competitor Watch memo for ${company}`,
    "## <Competitor name>   (one section per competitor)",
    "### What changed",
    "- 3 to 6 bullets covering news, hiring direction (what the open roles imply), and search/SEO footprint, each with a source link",
    "## What to do this week",
    `1. 3 to 5 concrete, numbered actions for ${company}. Each names the competitor signal it responds to and a clear first step.`,
    "",
    "Live signals (JSON):",
    JSON.stringify(payload),
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

async function streamMemo(openaiKey: string, company: string, collected: Collected[], emit: Emit) {
  const res = await fetch(OPENAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      temperature: 0.3,
      stream: true,
      messages: buildMemoMessages(company, collected),
    }),
    signal: AbortSignal.timeout(50_000),
    cache: "no-store",
  });
  if (!res.ok || !res.body) {
    const body = await readJson(res);
    const detail = str(((body.error ?? {}) as Row).message);
    throw new WatchError(`OpenAI returned ${res.status}${detail ? `: ${detail}` : ""}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const chunk = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
        const text = chunk.choices?.[0]?.delta?.content;
        if (text) emit({ type: "memo_delta", text });
      } catch {
        // partial SSE frame; the next read completes it
      }
    }
  }
}

export async function GET() {
  // Read env at request time, not at build time (Cache Components prerenders GET otherwise).
  await connection();
  return Response.json({
    glasser: Boolean(process.env.GLASSER_API_KEY),
    openai: Boolean(process.env.OPENAI_API_KEY),
    sources: SOURCES,
  });
}

export async function POST(req: Request) {
  const apiKey = process.env.GLASSER_API_KEY?.trim();
  if (!apiKey) {
    return Response.json(
      {
        error:
          "GLASSER_API_KEY is not set on the server. Add it to the environment (Vercel → Project → Environment Variables, or .env.local) and redeploy. Competitor Watch only runs on live Glasser data.",
      },
      { status: 500 },
    );
  }
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) {
    return Response.json(
      { error: "OPENAI_API_KEY is not set on the server, so the memo cannot be written." },
      { status: 500 },
    );
  }

  const body = (await req.json().catch(() => null)) as { company?: unknown; competitors?: unknown } | null;
  const company = typeof body?.company === "string" ? body.company.trim().slice(0, 120) : "";
  // A competitor is either a typed string ("rival.com" / "Rival") or a chip
  // from the form: { name, domain }, which keeps the display name of a suggestion.
  const competitorInputs = (Array.isArray(body?.competitors) ? body.competitors : [])
    .map((c): { name: string | null; domain: string | null } | null => {
      if (typeof c === "string") return { name: c.trim().slice(0, 120) || null, domain: null };
      if (c && typeof c === "object") {
        const row = c as Row;
        return { name: str(row.name)?.slice(0, 120) ?? null, domain: str(row.domain)?.slice(0, 120) ?? null };
      }
      return null;
    })
    .filter((c): c is { name: string | null; domain: string | null } => Boolean(c && (c.name || c.domain)));
  if (!company) return Response.json({ error: "Enter your company name or domain." }, { status: 400 });
  if (competitorInputs.length < 1 || competitorInputs.length > 3) {
    return Response.json({ error: "Enter between 1 and 3 competitors." }, { status: 400 });
  }

  const targets = competitorInputs.map((c, i) => {
    const byDomain = c.domain ? parseTarget(c.domain, `c${i}`) : null;
    if (byDomain?.domain) return { ...byDomain, name: c.name ?? byDomain.name };
    return parseTarget(c.name ?? (c.domain as string), `c${i}`);
  });
  const companyName = parseTarget(company, "me").name;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const emit: Emit = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };
      let spend = BigInt(0);
      const addCharge = (c: string | null) => {
        spend += toMicros(c);
      };

      try {
        emit({
          type: "start",
          competitors: targets.map((t) => ({ id: t.id, name: t.name, domain: t.domain })),
          sources: SOURCES,
        });

        const collected = await Promise.all(targets.map((t) => watchCompetitor(apiKey, openaiKey, companyName, t, emit, addCharge)));
        emit({ type: "spend", glasser_usd: fromMicros(spend) });

        const total = collected.reduce(
          (n, c) => n + Object.values(c.sources).reduce((m, s) => m + (s?.length ?? 0), 0),
          0,
        );
        if (total === 0) {
          emit({
            type: "memo_error",
            error: "No live signals came back from Glasser, so no memo was written. Fix the errors above and run again.",
          });
        } else {
          emit({ type: "memo_start" });
          try {
            await streamMemo(openaiKey, companyName, collected, emit);
            emit({ type: "memo_done" });
          } catch (err) {
            emit({
              type: "memo_error",
              error: err instanceof WatchError ? err.message : "The memo could not be written (OpenAI call failed).",
            });
          }
        }
      } catch {
        emit({ type: "fatal", error: "The watch run failed unexpectedly. Try again." });
      } finally {
        emit({ type: "done" });
        closed = true;
        try {
          controller.close();
        } catch {
          // client already disconnected
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
