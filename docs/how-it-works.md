# How Competitor Watch uses Glasser

A reference for every Glasser call the app makes, taken from the code: `lib/glasser.ts`,
`app/api/watch/route.ts` and `app/api/competitors/route.ts`. For setup, architecture diagrams and
stream events, see `README.md`.

## In one paragraph

You enter your company and 1 to 3 competitors. For each competitor, Glasser fetches four live
signals: Google results, news, job postings and SEO keywords. OpenAI `gpt-4o-mini` then writes a
memo from only those signals, covering what changed (with source links) and 3 to 5 actions for this
week. A second endpoint suggests competitors for you, also from Glasser data. Glasser is the only
data source. OpenAI only ranks, guesses domains and writes.

## The client: `glasser()` in `lib/glasser.ts`

- `POST https://api.glasser.ai/v1/solutions/gtm/{capability}`, where `capability` is
  `web_research`, `company_intelligence` or `seo_research`.
- Headers: `Authorization: Bearer $GLASSER_API_KEY` and a fresh `Idempotency-Key` (a UUID) on every
  request, so a retried request is not billed twice.
- **Pending results:** a `202` or `result_status: "pending"` response is polled at `result_url`.
  Polling is free.
  - Default budget: 45 s for the request, then polling every 2 s until 40 s.
  - With `timeoutMs` set: one hard budget covers the request and all polling, which happens every
    600 ms.
- **Errors** become readable messages:
  - 401: bad key
  - 402: balance too low
  - 429: rate limit
  - `result_status: "error"` or `status: "FAILED"`: Glasser's own error code and message
- Returns `{output, provider, charge_usd}`. Charges are summed in micro-USD with `BigInt`, never
  floats, and the run total is shown to the user.

## Every call the app makes

### `POST /api/watch`: build the memo

| When | Capability | Body | Budget |
|---|---|---|---|
| Only for a competitor typed as a bare name | `web_research` | `{action: "search", query: "<name> company official website", limit: 6}` | 8 s |
| Every competitor | `web_research` | `{action: "search", query, limit: 10}` | default |
| Every competitor | `web_research` | `{action: "news", query, limit: 10}` | default |
| If a domain is known | `company_intelligence` | `{action: "jobs", domain, limit: 15}` | default |
| If a domain is known | `seo_research` | `{action: "ranked_keywords", domain, limit: 10}` | default |

- **`query`:** the name plus the domain, for example `"Coda coda.io"`. It is never a bare brand word,
  because "Coda" alone returns a film. It falls back to the name only if no domain could be found.
- **Calls per competitor:** 4 if it was typed as a domain, 5 if it was typed as a bare name.
- **Bare names:** the domain is looked up *before* the four sources run. Two lookups run in
  parallel:
  1. The official-site search above.
  2. A small OpenAI call that guesses the domain, knowing whose competitor this is.

  Then `resolveDomain` picks, in this order:
  1. The guess, if the search results confirm it.
  2. A result host whose brand label is exactly the name.
  3. The unconfirmed guess.
  4. A result host that contains the name.

  It skips directory, review and social sites (LinkedIn, G2, Crunchbase, IMDb and so on) and keeps
  any top-level domain (`.ai`, `.app`, `.co.uk`).
- **Unresolved domain:** if no domain is found, jobs and SEO fail with a message asking for one, and
  search and news run on the name alone.
- **Parallel work:** competitors run in parallel. Within a competitor, the four sources also run in
  parallel. A failed source marks only its own row.

### `POST /api/competitors`: suggest competitors

| When | Capability | Body | Budget |
|---|---|---|---|
| Your company was given as a domain | `company_intelligence` | `{action: "competitors", domain, limit: 10}` | 4.5 s |
| Always | `web_research` | `{action: "search", query: "<company or idea> competitors alternatives", limit: 10}` | 4.5 s |

- `gpt-4o-mini` ranks and dedupes these candidates down to 5. It may not add companies that appear
  in neither result.
- A model-only list starts at the same moment, so the form fills right away. That list is also the
  fallback when Glasser fails, times out or returns nothing.
- Without `GLASSER_API_KEY`, this endpoint still answers from the model alone and says so. The
  watch endpoint refuses to run without the key.

## What each signal becomes

Each Glasser item is turned into `{title, url, meta, snippet}`:

| Source | Glasser field used | `title` | `meta` |
|---|---|---|---|
| Search | `output.results` | Title | Google rank, date |
| News | `output.items` | Headline | Outlet, date |
| Jobs | `output.items` | Role | Location, seniority, categories, first seen |
| SEO | `output.items` | Keyword | Rank, monthly searches, estimated visits |

The memo prompt receives up to 8 signals per source, with snippets cut to 200 characters. Every
"What changed" bullet must link a URL copied exactly from a signal.

## Cost of a run

- **Watch:** 4 to 5 Glasser calls per competitor (up to 15 for 3 competitors), plus 1 OpenAI call
  for the memo and 1 small OpenAI call per bare-name lookup.
- **Suggest:** 1 to 2 Glasser calls, plus up to 2 OpenAI calls.

In the README's captured run, Glasser routed these calls to serper (search and news), predictleads
(jobs) and dataforseo (SEO).

## Mismatch between the README and the code

The README's architecture diagram and the paragraph under it say hiring and SEO wait for the main
search results to find a domain. The current code (`resolveTarget` in `app/api/watch/route.ts`)
instead finds the domain first, with its own search plus a model guess, and then runs all four
sources.
