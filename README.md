# Competitor Watch: powered by Glasser

A GTM agent. Enter your company and up to three competitors; it pulls live signals for each
competitor through the [Glasser](https://glasser.ai) API, then writes a memo: what changed per
competitor (with source links) and three to five things to do this week.

Live: https://competitor-watch-six.vercel.app

## Data sources (per competitor, run in parallel)

All calls go to `https://api.glasser.ai/v1/solutions/gtm/*` with `Authorization: Bearer $GLASSER_API_KEY`
and a fresh `Idempotency-Key` per call.

| Signal | Glasser capability | Action |
| - | - | - |
| Google footprint | `web_research` | `search` |
| Recent news | `web_research` | `news` |
| Hiring signals | `company_intelligence` | `jobs` |
| SEO keywords | `seo_research` | `ranked_keywords` |

If you type a bare company name, the domain for the hiring and SEO calls is resolved from the
Google results. Domains give the best results.

The memo is one streamed OpenAI call (`gpt-4o-mini`) that may only cite URLs present in the signals.
There is no mock data: a missing key or a failed source is shown as an error.

## Run it

```bash
npm install
# .env.local
# GLASSER_API_KEY=...   (https://app.glasser.ai/keys)
# OPENAI_API_KEY=...
npm run dev
```

Each run makes paid Glasser calls (4 per competitor) and one OpenAI call.

## Stack

Next.js App Router, TypeScript, Tailwind. One page (`app/page.tsx`) and one streaming route
(`app/api/watch/route.ts`, NDJSON progress events).
