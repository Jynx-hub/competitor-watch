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
// description of the idea. The candidates come from Glasser, pulled in parallel:
// - domain given: Company intelligence · competitors (similar businesses)
// - always:       Web research · search for "<company or idea> competitors alternatives"
// gpt-4o-mini then only ranks and dedupes those candidates from a short JSON prompt.
// A model-only answer is started at the same moment so the form fills right away
// (NDJSON line 1, pending) and so there is a fallback when Glasser fails, times out
// (GLASSER_TIMEOUT_MS per call) or returns nothing. Line 2 is the Glasser-sourced list.
// Domains keep whatever TLD the company really uses (.ai, .app, .co.uk): Glasser fills in
// or corrects them, and a name with no known domain stays open. Nothing is guessed as .com.

const GLASSER_TIMEOUT_MS = 4_500;
const LLM_TIMEOUT_MS = 12_000;

type Candidate = { name: string | null; domain: string | null; note: string | null };
type Suggestion = { name: string; domain: string | null; reason: string | null; source: "glasser" | "model" };
type Sourced = {
  // Companies Glasser named directly, and search results that mention competitors in their text.
  companies: Candidate[];
  search: Candidate[];
  provider: string | null;
  micros: bigint;
  warning: string | null;
};
type Me = { name: string; domain: string | null } | null;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function cleanDomain(v: unknown): string | null {
  const s = str(v);
  return s ? parseTarget(s, "x").domain : null;
}

// Candidate competitors from Glasser. Never throws and never outlives GLASSER_TIMEOUT_MS.
async function sourceCandidates(apiKey: string | undefined, me: Me, query: string): Promise<Sourced> {
  const out: Sourced = { companies: [], search: [], provider: null, micros: BigInt(0), warning: null };
  if (!apiKey) return { ...out, warning: "GLASSER_API_KEY is not set, so suggestions come from the model alone." };

  const opts = { timeoutMs: GLASSER_TIMEOUT_MS };
  const [similar, search] = await Promise.allSettled([
    me?.domain
      ? glasser(apiKey, "company_intelligence", { action: "competitors", domain: me.domain, limit: 10 }, opts)
      : Promise.resolve(null),
    glasser(apiKey, "web_research", { action: "search", query, limit: 10 }, opts),
  ]);

  if (similar.status === "fulfilled" && similar.value) {
    out.micros += toMicros(similar.value.charge);
    out.provider = similar.value.provider;
    out.companies = rows(similar.value.output.items)
      .map((x) => ({
        name: str(x.name) ?? clip(x.page_title, 90),
        domain: cleanDomain(x.domain),
        note: clip(x.reason, 140),
      }))
      .filter((c) => (c.name || c.domain) && !(c.domain && (c.domain === me?.domain || NOT_COMPANY_SITE.test(c.domain))));
  }
  if (search.status === "fulfilled") {
    out.micros += toMicros(search.value.charge);
    out.provider ??= search.value.provider;
    out.search = rows(search.value.output.results)
      .map((x) => {
        const host = str(x.url) ? hostOf(str(x.url) as string) : null;
        return {
          name: clip(x.title, 110),
          domain: host && !NOT_COMPANY_SITE.test(host) ? registrableDomain(host) : null,
          note: clip(x.snippet, 200),
        };
      })
      .filter((c) => c.name || c.note);
  }

  if (!out.companies.length && !out.search.length) {
    const failed = [similar, search].find((r): r is PromiseRejectedResult => r.status === "rejected");
    const reason = failed?.reason as unknown;
    out.warning =
      reason instanceof WatchError
        ? `${reason.message} Suggestions below come from the model alone.`
        : reason instanceof Error && reason.name === "TimeoutError"
          ? "Glasser took too long to answer, so suggestions come from the model alone."
          : failed
            ? "Glasser could not be reached, so suggestions come from the model alone."
            : "Glasser had no competitor data for this company, so suggestions come from the model alone.";
  }
  return out;
}

// Sites seen in Glasser's search results, keyed by brand slug. A search hit only counts
// as a company's own site when the host itself is the brand.
function searchDomains(sourced: Sourced | null): Map<string, string> {
  const known = new Map<string, string>();
  for (const c of sourced?.search ?? []) {
    if (!c.domain) continue;
    const brand = slug(brandLabel(c.domain));
    if (!known.has(brand)) known.set(brand, c.domain);
    if (!known.has(slug(c.domain))) known.set(slug(c.domain), c.domain);
  }
  return known;
}

// sourced: rank and dedupe Glasser's candidates. null: name competitors from the model's own knowledge.
function buildMessages(me: Me, description: string, sourced: Sourced | null) {
  const company = [
    me ? `Company: ${me.name}${me.domain ? ` (${me.domain})` : ""}` : "Company: not named yet",
    description ? `What it does: ${description}` : null,
  ];
  const shape =
    'name: short brand name. domain: the bare primary domain the company really uses, with its real TLD: "perplexity.ai", "notion.so", "linear.app", "cal.com", "monzo.co.uk". Many startups are not on .com. Never append .com to a name as a guess; use null when you do not know the domain. reason: at most 10 words.\n' +
    "company.name: its short brand name, or a 2 to 4 word label for the idea. company.domain: its domain exactly as given (keep the TLD), or its real domain if well known, else null.";
  const rules =
    "Real, operating companies selling to the same buyer, most direct competitor first. Never the company itself, media, review sites, directories or agencies.";

  const user = sourced
    ? [
        ...company,
        sourced.companies.length
          ? `Candidates (live Glasser company data):\n${sourced.companies
              .map((c, i) => `${i + 1}. ${c.name ?? c.domain}${c.domain ? ` | ${c.domain}` : ""}${c.note ? ` | ${c.note}` : ""}`)
              .join("\n")}`
          : null,
        sourced.search.length
          ? `Live Glasser search results:\n${sourced.search.map((c) => `- ${c.name ?? ""}: ${c.note ?? ""}`).join("\n")}`
          : null,
        'Return JSON: {"company":{"name":string,"domain":string|null},"competitors":[{"i":number|null,"name":string,"domain":string|null,"reason":string}]}',
        `Rank and dedupe: pick the 5 best from the candidates and the companies named in the search results. ${rules}`,
        "i: the candidate number, or null for a company taken from the search results. Do not add companies that appear in neither.",
        shape,
      ]
    : [
        ...company,
        'Return JSON: {"company":{"name":string,"domain":string|null},"competitors":[{"name":string,"domain":string|null,"reason":string}]}',
        `5 companies. ${rules}`,
        shape,
      ];

  return [
    { role: "system", content: "You name a company's most direct competitors for a go-to-market team. JSON only." },
    { role: "user", content: user.filter(Boolean).join("\n") },
  ];
}

async function askModel(openaiKey: string, messages: ReturnType<typeof buildMessages>): Promise<Row> {
  const res = await fetch(OPENAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      temperature: 0.2,
      max_tokens: 340,
      response_format: { type: "json_object" },
      messages,
    }),
    signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
    cache: "no-store",
  });
  const data = await readJson(res);
  if (!res.ok) {
    const detail = str(((data.error ?? {}) as Row).message);
    throw new WatchError(`OpenAI returned ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return JSON.parse(str(((rows(data.choices)[0]?.message ?? {}) as Row).content) ?? "{}") as Row;
}

// Clean the model's JSON into chips and tag each one with where it came from.
function toPicks(parsed: Row, me: Me, sourced: Sourced | null): Suggestion[] {
  const seen = new Set<string>();
  if (me?.domain) seen.add(me.domain);
  if (me) seen.add(slug(me.name));

  const byDomain = new Set(sourced?.companies.map((c) => c.domain).filter(Boolean));
  const byName = new Map<string, Candidate>();
  for (const c of sourced?.companies ?? []) {
    if (c.name) byName.set(slug(c.name), c);
    if (c.domain) byName.set(slug(brandLabel(c.domain)), c);
  }
  const bySearch = searchDomains(sourced);
  const searchText = ` ${(sourced?.search ?? []).map((c) => `${c.name ?? ""} ${c.note ?? ""}`).join(" ").toLowerCase().replace(/[^a-z0-9.]+/g, " ")} `;

  const picks: Suggestion[] = [];
  for (const c of rows(parsed.competitors)) {
    const listed = typeof c.i === "number" ? sourced?.companies[c.i - 1] : undefined;
    let domain = listed?.domain ?? cleanDomain(c.domain);
    const name =
      clip((str(c.name) ?? listed?.name)?.replace(/,?\s+(inc|llc|ltd|corp|corporation|gmbh|plc)\.?$/i, ""), 60) ??
      (domain ? parseTarget(domain, "x").name : null);
    if (!name) continue;
    const known = listed ?? byName.get(slug(name));
    // Glasser's own domain for the company beats the model's (and corrects its TLD); a search
    // hit fills in a name-only pick. With neither, the domain stays open. Never force .com.
    const found = domain ? undefined : bySearch.get(slug(name));
    domain = known?.domain ?? domain ?? found ?? null;
    const key = domain ?? slug(name);
    if (seen.has(key) || seen.has(slug(name))) continue;
    seen.add(key);
    seen.add(slug(name));
    const words = name.toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();
    const fromGlasser = Boolean(
      known || found || (domain && byDomain.has(domain)) || (words.length >= 3 && searchText.includes(` ${words} `)),
    );
    picks.push({ name, domain, reason: clip(c.reason, 120), source: fromGlasser ? "glasser" : "model" });
    if (picks.length === 5) break;
  }
  return picks;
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
  // Name plus domain, so an ambiguous brand word cannot pull in unrelated results.
  const query = description
    ? `${description} competitors alternatives`
    : `${me?.name ?? company}${me?.domain ? ` ${me.domain}` : ""} competitors alternatives`;

  type Answer = { parsed: Row; picks: Suggestion[]; sourced: Sourced | null };
  // Model-only answer: instant first paint, and the fallback if Glasser comes back empty.
  const quick: Promise<Answer | null> = askModel(openaiKey, buildMessages(me, description, null)).then(
    (parsed) => ({ parsed, picks: toPicks(parsed, me, null), sourced: null }),
    () => null,
  );
  // Glasser candidates, then the model only ranks and dedupes them.
  const settled: { value: Answer | null; done: boolean } = { value: null, done: false };
  let warning: string | null = null;
  const grounded: Promise<Answer | null> = sourceCandidates(glasserKey, me, query)
    .then(async (sourced) => {
      warning = sourced.warning;
      if (!sourced.companies.length && !sourced.search.length) return null;
      try {
        const parsed = await askModel(openaiKey, buildMessages(me, description, sourced));
        const picks = toPicks(parsed, me, sourced);
        return picks.length ? { parsed, picks, sourced } : null;
      } catch {
        return null;
      }
    })
    .then((a) => {
      settled.value = a;
      settled.done = true;
      return a;
    });

  const first = await Promise.race([quick, grounded.then((a) => a ?? quick)]);
  const early = settled.done ? (settled.value ?? first) : first;
  if (!early && !(await grounded)) {
    return Response.json(
      { error: "Could not get competitor suggestions. Add a sentence about what you do and try again." },
      { status: 502 },
    );
  }

  // One NDJSON line. pending: Glasser is still sourcing and a second line follows.
  const line = (a: Answer, pending: boolean) => {
    const resolved = (a.parsed.company ?? {}) as Row;
    const s = a.sourced;
    return `${JSON.stringify({
      company: {
        name: me?.domain ? me.name : (clip(resolved.name, 60) ?? me?.name ?? description.slice(0, 60)),
        // As typed, else the site Glasser found for the name, else the model's answer.
        domain: me?.domain ?? (me ? searchDomains(s).get(slug(me.name)) : undefined) ?? cleanDomain(resolved.domain),
      },
      competitors: a.picks,
      from_glasser: a.picks.filter((p) => p.source === "glasser").length,
      grounding: s ? (s.companies.length ? "similar" : "search") : null,
      provider: s?.provider ?? null,
      glasser_usd: fromMicros(s?.micros ?? BigInt(0)),
      warning: pending || s ? null : warning,
      pending,
    })}\n`;
  };

  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        if (settled.done) {
          controller.enqueue(encoder.encode(line((settled.value ?? early) as Answer, false)));
        } else {
          if (early?.picks.length) controller.enqueue(encoder.encode(line(early, true)));
          const final = (await grounded) ?? (await quick);
          if (final?.picks.length) controller.enqueue(encoder.encode(line(final, false)));
        }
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
