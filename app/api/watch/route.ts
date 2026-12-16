import { randomUUID } from "node:crypto";
import { connection } from "next/server";

export const maxDuration = 60;

// Glasser HTTP API (https://glasser.ai/docs/api-reference/overview):
// base URL https://api.glasser.ai, `Authorization: Bearer <key>`, and an
// `Idempotency-Key` header on every request that creates a paid Run.
// We call the GTM Solution capabilities, which return normalized output.
const GLASSER_BASE = "https://api.glasser.ai";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const OPENAI_MODEL = "gpt-4o-mini";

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

type Target = { id: string; input: string; name: string; domain: string | null };

type Row = Record<string, unknown>;

class WatchError extends Error {}

function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function clip(v: unknown, max = 260): string | null {
  const s = str(v);
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function joinMeta(parts: Array<string | null | undefined>): string | null {
  const kept = parts.filter((p): p is string => Boolean(p));
  return kept.length ? kept.join(" · ") : null;
}

function rows(v: unknown): Row[] {
  return Array.isArray(v) ? (v.filter((r) => r && typeof r === "object") as Row[]) : [];
}

const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function parseTarget(raw: string, id: string): Target {
  const input = raw.trim();
  const bare = input
    .replace(/^https?:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./i, "")
    .toLowerCase();
  if (DOMAIN_RE.test(bare)) {
    const labels = bare.split(".");
    const sld = labels[labels.length - 2] ?? labels[0];
    return { id, input, name: sld.charAt(0).toUpperCase() + sld.slice(1), domain: bare };
  }
  return { id, input, name: input, domain: null };
}

// Hosts that describe a company but are never its own site.
const NOT_COMPANY_SITE =
  /(^|\.)(linkedin|wikipedia|facebook|twitter|x|instagram|youtube|tiktok|crunchbase|github|g2|capterra|glassdoor|indeed|bloomberg|reddit|medium|apple|google|trustpilot|pitchbook|zoominfo|yahoo|forbes|techcrunch)\.[a-z.]+$/;

function resolveDomain(name: string, results: Signal[]): string | null {
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const hosts = results
    .map((r) => (r.url ? hostOf(r.url) : null))
    .filter((h): h is string => Boolean(h) && !NOT_COMPANY_SITE.test(h as string));
  const registrable = (h: string) => h.split(".").slice(-2).join(".");
  const byName = hosts.find((h) => slug && h.replace(/[^a-z0-9]/g, "").includes(slug));
  const pick = byName ?? hosts[0];
  return pick ? registrable(pick) : null;
}

// Money from Glasser is an exact decimal string; sum in micro-USD, never floats.
function toMicros(amount: string | null): bigint {
  if (!amount || !/^\d+(\.\d+)?$/.test(amount)) return BigInt(0);
  const [whole, frac = ""] = amount.split(".");
  return BigInt(whole) * BigInt(1_000_000) + BigInt(frac.padEnd(6, "0").slice(0, 6));
}

function fromMicros(micros: bigint): string {
  const whole = micros / BigInt(1_000_000);
  const frac = (micros % BigInt(1_000_000)).toString().padStart(6, "0").replace(/0{1,4}$/, "");
  return `${whole}.${frac}`;
}

async function readJson(res: Response): Promise<Row> {
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Row) : {};
  } catch {
    return {};
  }
}

function glasserErrorMessage(status: number, body: Row): string {
  const err = (body.error ?? {}) as Row;
  const detail = str(err.message) ?? str(err.code) ?? str(body.message);
  if (status === 401) return "Glasser rejected the API key (401). Check GLASSER_API_KEY.";
  if (status === 402) return "Glasser balance is too low for this call (402). Top up at app.glasser.ai/balance.";
  if (status === 429) return "Glasser rate limit hit (429). Try again in a minute.";
  return `Glasser returned ${status}${detail ? `: ${detail}` : ""}`;
}

async function glasser(
  apiKey: string,
  capability: "web_research" | "company_intelligence" | "seo_research",
  body: Row,
): Promise<{ output: Row; provider: string | null; charge: string | null }> {
  const auth = { Authorization: `Bearer ${apiKey}` };
  const res = await fetch(`${GLASSER_BASE}/v1/solutions/gtm/${capability}`, {
    method: "POST",
    headers: {
      ...auth,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
    cache: "no-store",
  });
  let data = await readJson(res);
  if (!res.ok) throw new WatchError(glasserErrorMessage(res.status, data));

  // 202 / pending: poll the free result_url. Polling never creates a new Run.
  const deadline = Date.now() + 40_000;
  while (data.result_status === "pending" || res.status === 202) {
    const resultUrl = str(data.result_url);
    if (!resultUrl || Date.now() > deadline) {
      throw new WatchError("Glasser run is still pending; try again shortly.");
    }
    await new Promise((r) => setTimeout(r, 2000));
    const poll = await fetch(new URL(resultUrl, GLASSER_BASE), {
      headers: auth,
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    const next = await readJson(poll);
    if (!poll.ok) throw new WatchError(glasserErrorMessage(poll.status, next));
    data = next;
    if (data.result_status !== "pending") break;
  }

  if (data.result_status === "error") {
    const err = (data.error ?? {}) as Row;
    throw new WatchError(
      `Glasser could not deliver this result${str(err.code) ? ` (${str(err.code)})` : ""}${
        str(err.message) ? `: ${str(err.message)}` : ""
      }`,
    );
  }
  if (data.status === "FAILED") {
    const failure = (data.failure ?? {}) as Row;
    throw new WatchError(`Glasser run failed${str(failure.message) ? `: ${str(failure.message)}` : ""}`);
  }

  return {
    output: data.output && typeof data.output === "object" ? (data.output as Row) : {},
    provider: str(data.provider),
    charge: str(data.charge_usd),
  };
}

async function fetchSearch(apiKey: string, t: Target): Promise<SourceResult> {
  const r = await glasser(apiKey, "web_research", { action: "search", query: t.name, limit: 10 });
  const signals = rows(r.output.results).map((x) => ({
    title: str(x.title) ?? str(x.url) ?? "Untitled result",
    url: str(x.url),
    meta: joinMeta([x.position != null ? `Google #${str(x.position)}` : null, str(x.date_text)]),
    snippet: clip(x.snippet),
  }));
  return { signals, provider: r.provider, charge: r.charge };
}

async function fetchNews(apiKey: string, t: Target): Promise<SourceResult> {
  const r = await glasser(apiKey, "web_research", { action: "news", query: t.name, limit: 10 });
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

  // Search and news only need a name. Hiring and SEO need a domain, so when the
  // user typed a bare name we wait for the search results to resolve one.
  const searchP = run("search", () => fetchSearch(apiKey, t));
  const newsP = run("news", () => fetchNews(apiKey, t));

  let domain = t.domain;
  if (!domain) {
    domain = resolveDomain(t.name, await searchP);
    if (domain) {
      t.domain = domain;
      emit({ type: "competitor", competitor: t.id, domain });
    }
  }

  const needsDomain = (source: SourceKey, job: (d: string) => Promise<SourceResult>) =>
    domain
      ? run(source, () => job(domain as string))
      : Promise.resolve(
          emit({
            type: "source",
            competitor: t.id,
            source,
            status: "error",
            error: "Could not resolve a website for this name. Enter the competitor as a domain (e.g. acme.com).",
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
  const competitorInputs = Array.isArray(body?.competitors)
    ? body.competitors
        .filter((c): c is string => typeof c === "string")
        .map((c) => c.trim().slice(0, 120))
        .filter(Boolean)
    : [];
  if (!company) return Response.json({ error: "Enter your company name or domain." }, { status: 400 });
  if (competitorInputs.length < 1 || competitorInputs.length > 3) {
    return Response.json({ error: "Enter between 1 and 3 competitors." }, { status: 400 });
  }

  const targets = competitorInputs.map((c, i) => parseTarget(c, `c${i}`));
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

        const collected = await Promise.all(targets.map((t) => watchCompetitor(apiKey, t, emit, addCharge)));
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
