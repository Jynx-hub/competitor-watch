import {
  NOT_COMPANY_SITE,
  OPENAI_MODEL,
  OPENAI_URL,
  WatchError,
  clip,
  fromMicros,
  glasser,
  hostOf,
  parseTarget,
  readJson,
  rows,
  str,
  toMicros,
  type Row,
} from "@/lib/glasser";
import { brandLabel, registrableDomain } from "@/lib/domain";

export const maxDuration = 60;

// Suggest 3-5 likely competitors from a company name/domain and/or a plain
// description of the idea. Built for speed: gpt-4o-mini picks and ranks from a
// short prompt while Glasser gathers live evidence in parallel:
// - domain given: Company intelligence · competitors (similar businesses)
// - otherwise:    Web research · search for "<idea> competitors alternatives"
// The model's picks are sent as soon as they exist (NDJSON line 1). Glasser gets
// GLASSER_CAP_MS to confirm them and fill in or correct domains (line 2); past that the
// suggestions stand as model-only.

const GLASSER_CAP_MS = 4_500;
const LLM_TIMEOUT_MS = 12_000;

type Evidence = { name: string | null; domain: string | null; note: string | null };
type Suggestion = { name: string; domain: string | null; reason: string | null; inferred: boolean };
type Grounding = {
  evidence: Evidence[];
  kind: "similar" | "search" | null;
  provider: string | null;
  micros: bigint;
  warning: string | null;
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function cleanDomain(v: unknown): string | null {
  const s = str(v);
  return s ? parseTarget(s, "x").domain : null;
}

async function gatherEvidence(
  apiKey: string,
  domain: string | null,
  query: string,
): Promise<{ evidence: Evidence[]; kind: "similar" | "search"; provider: string | null; micros: bigint }> {
  let micros = BigInt(0);
  if (domain) {
    try {
      const r = await glasser(apiKey, "company_intelligence", { action: "competitors", domain, limit: 10 });
      micros += toMicros(r.charge);
      const evidence = rows(r.output.items)
        .map((x) => ({
          name: str(x.name) ?? clip(x.page_title, 90),
          domain: cleanDomain(x.domain),
          note: clip(x.reason, 180),
        }))
        .filter((e) => e.name || e.domain);
      if (evidence.length) return { evidence, kind: "similar", provider: r.provider, micros };
    } catch (err) {
      // Fall through to web search; a thin similar-companies index is common for small domains.
      if (!(err instanceof WatchError)) throw err;
    }
  }
  const r = await glasser(apiKey, "web_research", { action: "search", query, limit: 10 });
  micros += toMicros(r.charge);
  const evidence = rows(r.output.results).map((x) => ({
    name: clip(x.title, 120),
    domain: str(x.url) ? hostOf(str(x.url) as string) : null,
    note: clip(x.snippet, 220),
  }));
  return { evidence, kind: "search", provider: r.provider, micros };
}

// Glasser evidence, never slower than GLASSER_CAP_MS and never throwing.
function ground(apiKey: string | undefined, domain: string | null, query: string): Promise<Grounding> {
  const none = (warning: string): Grounding => ({ evidence: [], kind: null, provider: null, micros: BigInt(0), warning });
  if (!apiKey) return Promise.resolve(none("GLASSER_API_KEY is not set, so suggestions come from the model alone."));
  const live = gatherEvidence(apiKey, domain, query).then(
    (g): Grounding => ({ ...g, kind: g.evidence.length ? g.kind : null, warning: null }),
    (err) =>
      none(
        err instanceof WatchError
          ? `${err.message} Suggestions below come from the model alone.`
          : "Glasser could not be reached, so suggestions come from the model alone.",
      ),
  );
  const cap = new Promise<Grounding>((resolve) =>
    setTimeout(
      () => resolve(none("Glasser took too long to answer, so suggestions come from the model alone.")),
      GLASSER_CAP_MS,
    ),
  );
  return Promise.race([live, cap]);
}

// Domains seen in the evidence, keyed by brand slug. Glasser's similar-companies rows name
// the company outright; a search hit only counts when the host itself is the brand.
function evidenceDomains(g: Grounding): Map<string, string> {
  const known = new Map<string, string>();
  for (const e of g.evidence) {
    if (!e.domain || NOT_COMPANY_SITE.test(e.domain)) continue;
    const domain = g.kind === "similar" ? e.domain : registrableDomain(e.domain);
    const brand = slug(brandLabel(domain));
    if (!known.has(brand)) known.set(brand, domain);
    if (!known.has(slug(domain))) known.set(slug(domain), domain);
    if (g.kind === "similar" && e.name && !known.has(slug(e.name))) known.set(slug(e.name), domain);
  }
  return known;
}

// Check the model's picks against the evidence: fill in missing domains, let Glasser's own
// company rows correct the model's TLD, and count the confirmed ones.
function refine(picks: Suggestion[], g: Grounding): { competitors: Suggestion[]; confirmed: number } {
  if (!g.kind) return { competitors: picks, confirmed: 0 };
  const knownDomains = evidenceDomains(g);
  const domains = new Set(g.evidence.map((e) => e.domain).filter(Boolean));
  const text = g.evidence.map((e) => `${e.name ?? ""} ${e.note ?? ""}`.toLowerCase()).join("\n");
  let confirmed = 0;
  const competitors = picks.map((p) => {
    const known = knownDomains.get(slug(p.name));
    if (known || (p.domain && domains.has(p.domain)) || text.includes(p.name.toLowerCase())) confirmed += 1;
    return known && (p.inferred || g.kind === "similar") ? { ...p, domain: known, inferred: false } : p;
  });
  return { competitors, confirmed };
}

function buildMessages(me: { name: string; domain: string | null } | null, description: string) {
  const user = [
    me ? `Company: ${me.name}${me.domain ? ` (${me.domain})` : ""}` : "Company: not named yet",
    description ? `What it does: ${description}` : null,
    'Return JSON: {"company":{"name":string,"domain":string|null},"competitors":[{"name":string,"domain":string|null,"reason":string}]}',
    "5 real, operating companies selling to the same buyer, most direct competitor first. Never the company itself, media, review sites, directories or agencies.",
    'name: short brand name. domain: the bare primary domain the company really uses, with its real TLD: "perplexity.ai", "notion.so", "linear.app", "cal.com", "monzo.co.uk". Many startups are not on .com. Never append .com to a name as a guess; use null when you do not know the domain. reason: at most 10 words.',
    "company.name: its short brand name, or a 2 to 4 word label for the idea. company.domain: its domain exactly as given (keep the TLD), or its real domain if well known, else null.",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: "You name a company's most direct competitors for a go-to-market team. JSON only." },
    { role: "user", content: user },
  ];
}

export async function POST(req: Request) {
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) {
    return Response.json(
      { error: "OPENAI_API_KEY is not set on the server, so competitors cannot be suggested." },
      { status: 500 },
    );
  }
  const glasserKey = process.env.GLASSER_API_KEY?.trim();

  const body = (await req.json().catch(() => null)) as { company?: unknown; description?: unknown } | null;
  const company = typeof body?.company === "string" ? body.company.trim().slice(0, 120) : "";
  const description = typeof body?.description === "string" ? body.description.trim().slice(0, 400) : "";
  if (!company && !description) {
    return Response.json({ error: "Enter your company, its domain, or a short description of the idea." }, { status: 400 });
  }

  const me = company ? parseTarget(company, "me") : null;
  const query = description
    ? `${description} competitors alternatives`
    : `${me?.name ?? company} competitors alternatives`;

  // Glasser runs alongside the model instead of in front of it.
  const settled: { value: Grounding | null } = { value: null };
  const grounding = ground(glasserKey, me?.domain ?? null, query).then((g) => (settled.value = g));

  let parsed: Row;
  try {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 0.2,
        max_tokens: 320,
        response_format: { type: "json_object" },
        messages: buildMessages(me, description),
      }),
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      cache: "no-store",
    });
    const data = await readJson(res);
    if (!res.ok) {
      const detail = str(((data.error ?? {}) as Row).message);
      return Response.json({ error: `OpenAI returned ${res.status}${detail ? `: ${detail}` : ""}` }, { status: 502 });
    }
    const content = str(((rows(data.choices)[0]?.message ?? {}) as Row).content) ?? "{}";
    parsed = JSON.parse(content) as Row;
  } catch {
    return Response.json({ error: "Could not get competitor suggestions from the model. Try again." }, { status: 502 });
  }

  const seen = new Set<string>();
  if (me?.domain) seen.add(me.domain);
  if (me) seen.add(slug(me.name));
  const picks: Suggestion[] = [];
  for (const c of rows(parsed.competitors)) {
    const domain = cleanDomain(c.domain);
    const name =
      clip(str(c.name)?.replace(/,?\s+(inc|llc|ltd|corp|corporation|gmbh|plc)\.?$/i, ""), 60) ??
      (domain ? parseTarget(domain, "x").name : null);
    if (!name) continue;
    // The model gave only a name: leave the domain open for Glasser to fill in. Never force .com.
    const inferred = !domain;
    const key = domain ?? slug(name);
    if (seen.has(key) || seen.has(slug(name))) continue;
    seen.add(key);
    seen.add(slug(name));
    picks.push({ name, domain, reason: clip(c.reason, 120), inferred });
    if (picks.length === 5) break;
  }

  if (picks.length === 0) {
    return Response.json(
      { error: "No competitors could be identified. Add a sentence about what you do and try again." },
      { status: 502 },
    );
  }

  const resolved = (parsed.company ?? {}) as Row;
  // One NDJSON line. pending: Glasser is still checking and a second line follows.
  const line = (g: Grounding | null) => {
    const checked = g ? refine(picks, g) : { competitors: picks, confirmed: 0 };
    return `${JSON.stringify({
      company: {
        name: me?.domain ? me.name : (clip(resolved.name, 60) ?? me?.name ?? description.slice(0, 60)),
        // As typed, else the site Glasser found for the name, else the model's answer.
        domain: me?.domain ?? (g && me ? (evidenceDomains(g).get(slug(me.name)) ?? null) : null) ?? cleanDomain(resolved.domain),
      },
      competitors: checked.competitors,
      confirmed: checked.confirmed,
      grounding: g?.kind ?? null,
      provider: g?.provider ?? null,
      glasser_usd: fromMicros(g?.micros ?? BigInt(0)),
      warning: g?.warning ?? null,
      pending: !g,
    })}\n`;
  };

  const encoder = new TextEncoder();
  const first = line(settled.value);
  const wait = settled.value ? null : grounding;
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(first));
        if (wait) controller.enqueue(encoder.encode(line(await wait)));
        controller.close();
      },
    }),
    {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
