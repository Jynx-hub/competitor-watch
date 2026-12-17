# How Competitor Watch works

Notes from reading the code (`app/api/watch/route.ts`). See `README.md` for setup.

## What it is

A GTM agent. You enter your company and 1 to 3 competitors (domains work best; bare names also
work). For each competitor it pulls live signals from the paid Glasser API, then one OpenAI call
(`gpt-4o-mini`) writes a memo covering:

- **What changed**, per competitor, with a source link for each point
- **What to do this week**: 3 to 5 concrete actions

There is no mock data. A missing key or a failed source shows up as an error.

## How it uses Glasser

Glasser is the only data source. OpenAI only writes the memo from the signals Glasser returns.

### Request

Each call is a `POST` to `https://api.glasser.ai/v1/solutions/gtm/{capability}` with:

- `Authorization: Bearer $GLASSER_API_KEY`
- `Idempotency-Key: <fresh UUID>`, so a retried request is not billed twice

### Four calls per competitor, mostly in parallel

| Signal | Capability | Body |
|---|---|---|
| Google results | `web_research` | `{action: "search", query: name, limit: 10}` |
| News | `web_research` | `{action: "news", query: name, limit: 10}` |
| Job postings | `company_intelligence` | `{action: "jobs", domain, limit: 15}` |
| SEO keywords | `seo_research` | `{action: "ranked_keywords", domain, limit: 10}` |

The search and news calls need only a name. The jobs and SEO calls need a domain. If the user
typed a bare name, the app waits for the search results and takes the competitor's domain from
them, skipping sites such as LinkedIn and Wikipedia (`resolveDomain`). If no domain can be found,
those two sources fail with a message asking for a domain.

### Results that aren't ready yet

If Glasser answers `202` or `result_status: "pending"`, the app polls the returned `result_url`
every 2 s for up to 40 s. Polling is free; only the original request creates a paid run.

### Normalizing and cost

- Each result is mapped to `{title, url, meta, snippet}`.
- `charge_usd` from each call is added up in micro-USD (exact integer math, no floats). The total
  Glasser cost for the run is shown to the user.

### Errors

| Status | Message |
|---|---|
| 401 | Bad API key |
| 402 | Glasser balance too low |
| 429 | Rate limit hit |
| other / `FAILED` / `result_status: error` | Glasser's error code and message |

If one source fails, only that source is marked as an error. The others still run. If every
source comes back empty, no memo is written.

## Memo

- The signals (up to 8 per source, snippets cut to 200 characters) go to OpenAI as JSON.
- The prompt says to use only those signals and to copy every cited URL exactly from them.
- The memo streams back to the page as it is written.

## Streaming to the page

`POST /api/watch` returns NDJSON events, one per line, in this order:

1. `start`
2. `competitor`, when a domain is resolved
3. `source`, with status `running` / `done` / `empty` / `error`
4. `spend`
5. `memo_start`
6. `memo_delta`
7. `memo_done` or `memo_error`
8. `done`

`GET /api/watch` reports whether each API key is configured.

## Cost per run

4 Glasser calls per competitor (up to 12) plus 1 OpenAI call.
