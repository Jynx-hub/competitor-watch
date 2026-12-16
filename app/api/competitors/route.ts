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

export const maxDuration = 60;

// Suggest 3-5 likely competitors from a company name/domain and/or a plain
// description of the idea. Live Glasser data grounds the pick where it can:
// - domain given: Company intelligence · competitors (similar businesses)
// - otherwise:    Web research · search for "<idea> competitors alternatives"
// gpt-4o-mini then picks and ranks, and fills in a domain for every name.

type Evidence = { name: string | null; domain: string | null; note: string | null };
type Suggestion = { name: string; domain: string | null; reason: string | null; inferred: boolean };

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

function buildMessages(
  me: { name: string; domain: string | null } | null,
  description: string,
  evidence: Evidence[],
  kind: "similar" | "search" | null,
) {
  const evidenceLabel =
    kind === "similar"
      ? "Live similar-company records for my domain (from Glasser)"
      : kind === "search"
        ? "Live Google results (from Glasser). These are pages about the space; the competitors are the companies they mention"
        : "No live evidence available";
  const user = [
    `My company: ${me ? `${me.name}${me.domain ? ` (${me.domain})` : ""}` : "not named yet"}`,
    `What we do: ${description || "not provided; infer it from the company and the evidence"}`,
    "",
    `${evidenceLabel}:`,
    JSON.stringify(evidence.slice(0, 12)),
    "",
    'Return JSON exactly in this shape: {"company":{"name":string,"domain":string|null},"competitors":[{"name":string,"domain":string,"reason":string}]}',
    "Rules:",
    "- 5 competitors (never fewer than 3), ranked most direct competitor first.",
    "- Only real, currently operating companies or products that sell to the same buyer. Never my own company. Never media, review sites, directories, marketplaces or agencies writing about the space.",
    "- Prefer companies supported by the evidence. If the evidence is thin or off-target, use your own knowledge of the market.",
    '- domain: the competitor\'s primary website as a bare domain such as "notion.so". No protocol, no path. Always give your best-known domain.',
    '- name: the short brand name people use, such as "Coda", not the legal entity "Coda Project, Inc.".',
    "- reason: at most 12 words on why they compete with me.",
    "- company.name: my short brand name; if I only gave a description, a 2 to 4 word label for the idea. company.domain: my domain if given or well known, else null.",
  ].join("\n");

  return [
    {
      role: "system",
      content:
        "You identify a company's most direct competitors for a go-to-market team. Be precise about company names and their real website domains. Respond with JSON only.",
    },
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

  let evidence: Evidence[] = [];
  let kind: "similar" | "search" | null = null;
  let provider: string | null = null;
  let micros = BigInt(0);
  let warning: string | null = null;
  if (glasserKey) {
    try {
      const g = await gatherEvidence(glasserKey, me?.domain ?? null, query);
      evidence = g.evidence;
      kind = g.evidence.length ? g.kind : null;
      provider = g.provider;
      micros = g.micros;
    } catch (err) {
      warning =
        err instanceof WatchError
          ? `${err.message} Suggestions below come from the model alone.`
          : "Glasser could not be reached, so suggestions come from the model alone.";
    }
  } else {
    warning = "GLASSER_API_KEY is not set, so suggestions come from the model alone.";
  }

  let parsed: Row;
  try {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: buildMessages(me, description, evidence, kind),
      }),
      signal: AbortSignal.timeout(40_000),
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

  // Domains Glasser reported directly, keyed by brand slug, to back-fill a name-only pick.
  const knownDomains = new Map<string, string>();
  if (kind === "similar") {
    for (const e of evidence) {
      if (!e.domain || NOT_COMPANY_SITE.test(e.domain)) continue;
      knownDomains.set(slug(e.domain.split(".").slice(-2, -1)[0] ?? ""), e.domain);
      if (e.name) knownDomains.set(slug(e.name), e.domain);
    }
  }

  const seen = new Set<string>();
  if (me?.domain) seen.add(me.domain);
  if (me) seen.add(slug(me.name));
  const competitors: Suggestion[] = [];
  for (const c of rows(parsed.competitors)) {
    let domain = cleanDomain(c.domain);
    const name =
      clip(str(c.name)?.replace(/,?\s+(inc|llc|ltd|corp|corporation|gmbh|plc)\.?$/i, ""), 60) ??
      (domain ? parseTarget(domain, "x").name : null);
    if (!name) continue;
    let inferred = false;
    if (!domain) {
      // The model gave only a name: use Glasser's domain for it, else guess <name>.com.
      domain = knownDomains.get(slug(name)) ?? (slug(name) ? `${slug(name)}.com` : null);
      inferred = Boolean(domain);
    }
    const key = domain ?? slug(name);
    if (seen.has(key) || seen.has(slug(name))) continue;
    seen.add(key);
    seen.add(slug(name));
    competitors.push({ name, domain, reason: clip(c.reason, 120), inferred });
    if (competitors.length === 5) break;
  }

  if (competitors.length === 0) {
    return Response.json(
      { error: "No competitors could be identified. Add a sentence about what you do and try again." },
      { status: 502 },
    );
  }

  const resolved = (parsed.company ?? {}) as Row;
  return Response.json({
    company: {
      name: me?.domain ? me.name : (clip(resolved.name, 60) ?? me?.name ?? description.slice(0, 60)),
      domain: me?.domain ?? cleanDomain(resolved.domain),
    },
    competitors,
    grounding: kind,
    provider,
    glasser_usd: fromMicros(micros),
    warning,
  });
}
