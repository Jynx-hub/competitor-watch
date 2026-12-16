import { randomUUID } from "node:crypto";

// Glasser HTTP API (https://glasser.ai/docs/api-reference/overview):
// base URL https://api.glasser.ai, `Authorization: Bearer <key>`, and an
// `Idempotency-Key` header on every request that creates a paid Run.
// We call the GTM Solution capabilities, which return normalized output.
export const GLASSER_BASE = "https://api.glasser.ai";
export const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
export const OPENAI_MODEL = "gpt-4o-mini";
export type Target = { id: string; input: string; name: string; domain: string | null };

export type Row = Record<string, unknown>;

export class WatchError extends Error {}

export function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

export function clip(v: unknown, max = 260): string | null {
  const s = str(v);
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
export function rows(v: unknown): Row[] {
  return Array.isArray(v) ? (v.filter((r) => r && typeof r === "object") as Row[]) : [];
}

export const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function parseTarget(raw: string, id: string): Target {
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
export const NOT_COMPANY_SITE =
  /(^|\.)(linkedin|wikipedia|facebook|twitter|x|instagram|youtube|tiktok|crunchbase|github|g2|capterra|getapp|softwareadvice|trustradius|producthunt|glassdoor|indeed|bloomberg|reddit|medium|apple|google|trustpilot|pitchbook|zoominfo|yahoo|forbes|techcrunch|imdb|rottentomatoes|amazon|quora)\.[a-z.]+$/;

// Pick a company's own site out of search results. `guess` is a domain the model
// proposed for the same name. Order: a guess the results confirm, a host whose
// label is exactly the name, the unconfirmed guess, then a host containing the name.
// Never "whatever ranked first": that is how a reviewer site became Confluence.
export function resolveDomain(name: string, results: Array<{ url: string | null }>, guess: string | null = null): string | null {
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const registrable = (h: string) => h.split(".").slice(-2).join(".");
  const hosts = results
    .map((r) => (r.url ? hostOf(r.url) : null))
    .filter((h): h is string => Boolean(h) && !NOT_COMPANY_SITE.test(h as string))
    .map(registrable);
  if (guess && hosts.includes(registrable(guess))) return guess;
  const exact = slug ? hosts.find((h) => h.split(".")[0].replace(/[^a-z0-9]/g, "") === slug) : undefined;
  if (exact) return exact;
  if (guess) return guess;
  return (slug ? hosts.find((h) => h.replace(/[^a-z0-9]/g, "").includes(slug)) : undefined) ?? null;
}

// Money from Glasser is an exact decimal string; sum in micro-USD, never floats.
export function toMicros(amount: string | null): bigint {
  if (!amount || !/^\d+(\.\d+)?$/.test(amount)) return BigInt(0);
  const [whole, frac = ""] = amount.split(".");
  return BigInt(whole) * BigInt(1_000_000) + BigInt(frac.padEnd(6, "0").slice(0, 6));
}

export function fromMicros(micros: bigint): string {
  const whole = micros / BigInt(1_000_000);
  const frac = (micros % BigInt(1_000_000)).toString().padStart(6, "0").replace(/0{1,4}$/, "");
  return `${whole}.${frac}`;
}

export async function readJson(res: Response): Promise<Row> {
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Row) : {};
  } catch {
    return {};
  }
}

export function glasserErrorMessage(status: number, body: Row): string {
  const err = (body.error ?? {}) as Row;
  const detail = str(err.message) ?? str(err.code) ?? str(body.message);
  if (status === 401) return "Glasser rejected the API key (401). Check GLASSER_API_KEY.";
  if (status === 402) return "Glasser balance is too low for this call (402). Top up at app.glasser.ai/balance.";
  if (status === 429) return "Glasser rate limit hit (429). Try again in a minute.";
  return `Glasser returned ${status}${detail ? `: ${detail}` : ""}`;
}

export async function glasser(
  apiKey: string,
  capability: "web_research" | "company_intelligence" | "seo_research",
  body: Row,
  // timeoutMs: hard budget for the whole call (request plus any polling). Default is the long watch budget.
  opts: { timeoutMs?: number } = {},
): Promise<{ output: Row; provider: string | null; charge: string | null }> {
  const started = Date.now();
  const left = (fallback: number) =>
    opts.timeoutMs ? Math.max(1, opts.timeoutMs - (Date.now() - started)) : fallback;
  const auth = { Authorization: `Bearer ${apiKey}` };
  const res = await fetch(`${GLASSER_BASE}/v1/solutions/gtm/${capability}`, {
    method: "POST",
    headers: {
      ...auth,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(left(45_000)),
    cache: "no-store",
  });
  let data = await readJson(res);
  if (!res.ok) throw new WatchError(glasserErrorMessage(res.status, data));

  // 202 / pending: poll the free result_url. Polling never creates a new Run.
  const deadline = started + (opts.timeoutMs ?? 40_000);
  while (data.result_status === "pending" || res.status === 202) {
    const resultUrl = str(data.result_url);
    if (!resultUrl || Date.now() > deadline) {
      throw new WatchError("Glasser run is still pending; try again shortly.");
    }
    await new Promise((r) => setTimeout(r, opts.timeoutMs ? 600 : 2000));
    const poll = await fetch(new URL(resultUrl, GLASSER_BASE), {
      headers: auth,
      signal: AbortSignal.timeout(left(20_000)),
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
