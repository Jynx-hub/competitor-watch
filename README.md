<p align="center">
  <img src="docs/images/hero.png" width="100%" alt="Competitor Watch. Your competitors moved this week. Know your next move. A run card shows four live sources reporting signals for one competitor, above a What to do this week list.">
</p>

<p align="center">
  <a href="https://competitor-watch-six.vercel.app"><img alt="Live demo" src="https://img.shields.io/badge/Live-competitor--watch--six.vercel.app-1d4ed8?style=flat-square"></a>
  <img alt="Next.js 16.5" src="https://img.shields.io/badge/Next.js-16.5-0c1424?style=flat-square">
  <img alt="React 19.3" src="https://img.shields.io/badge/React-19.3-1e3a8a?style=flat-square">
  <img alt="TypeScript 5" src="https://img.shields.io/badge/TypeScript-5-475569?style=flat-square">
  <img alt="Tailwind CSS 4.3" src="https://img.shields.io/badge/Tailwind%20CSS-4.3-0f766e?style=flat-square">
  <img alt="Glasser GTM API" src="https://img.shields.io/badge/Glasser-GTM%20API-047857?style=flat-square">
  <img alt="Ship an Agent Hackathon, Glasser AI track" src="https://img.shields.io/badge/Ship%20an%20Agent%20Hackathon-Glasser%20AI%20track-b45309?style=flat-square">
</p>

Competitor Watch is a go-to-market agent. You enter your company and up to three competitors, and it pulls four live signals for each one through the [Glasser](https://glasser.ai) API: Google footprint, recent news, hiring and ranked SEO keywords. An LLM then writes a memo of what changed per competitor, with a source link on every bullet, and ends it with numbered actions for this week.

Built for the Ship an Agent Hackathon, Glasser AI track. Try it at **https://competitor-watch-six.vercel.app**.

**The wedge:** a chat assistant answers from what it remembers. Competitor Watch answers from what it just fetched, shows every raw signal under the memo, and prints what the run cost.

> [!IMPORTANT]
> There is no mock data. Every watch makes live, paid Glasser calls (4 per competitor, or 5 when it is typed as a bare name, so up to 15 per run) plus one OpenAI call for the memo and one small one per bare name, and "Find competitors" makes 1 or 2 more Glasser calls plus one OpenAI call. If `GLASSER_API_KEY` is missing, the app says so and refuses to run a watch. If no signals come back, no memo is written.

## How it works

<p align="center">
  <img src="docs/images/how-it-works.png" width="100%" alt="Three steps. 1, Glasser pulls the signals: four live data calls per competitor for news, open roles, search results and ranked keywords. 2, every claim keeps its source: each change in the memo links back to the page it came from. 3, you get this week's moves: a short memo that ends in numbered actions.">
</p>

## The app

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/images/app-landing.png" alt="Landing page: the headline Your competitors moved this week, know your next move, next to an empty Start a watch form with fields for your company, what you do and competitors."></td>
    <td align="center" width="33%"><img src="docs/images/app-form.png" alt="Start a watch form with notion.so as the company and Coda and Clickup added as competitor chips with their logos, above a Find competitors for me button."></td>
    <td align="center" width="33%"><img src="docs/images/app-progress.png" alt="Progress board mid-run: 2 of 8 calls reported, 25 signals so far, most sources still marked Live."></td>
  </tr>
  <tr>
    <td align="center" valign="top"><b>Landing</b><br><sub>One form: your company, what you do, and up to three competitors.</sub></td>
    <td align="center" valign="top"><b>Start a watch</b><br><sub>Add rivals yourself or let the agent find them. Domains give the best results.</sub></td>
    <td align="center" valign="top"><b>Live calls</b><br><sub>Each source reports on its own: queued, live, done, empty or failed.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/images/app-memo.png" alt="The memo: a What changed card for Coda and one for Clickup, each bullet ending in a source chip such as finance.yahoo.com."></td>
    <td align="center"><img src="docs/images/app-actions.png" alt="What to do this week: five numbered actions in an amber card under the competitor cards."></td>
    <td align="center"><img src="docs/images/app-signals.png" alt="Raw signals from Glasser: Google footprint and Recent news cards for Coda, each listing linked results with the provider and the charge for that call."></td>
  </tr>
  <tr>
    <td align="center" valign="top"><b>Memo</b><br><sub>What changed per competitor, every bullet linked to its source.</sub></td>
    <td align="center" valign="top"><b>This week's actions</b><br><sub>Numbered moves for your company, each tied to a signal.</sub></td>
    <td align="center" valign="top"><b>Evidence</b><br><sub>Every raw signal, its link, the provider and what that call cost.</sub></td>
  </tr>
</table>

<sub>Captured from the live site on 2026-12-15 with a headless browser at 1440 px wide. The four result screens come from one real run (notion.so against coda.io and clickup.com) made just before company logos shipped, so their cards still show letter avatars where the current build shows logos.</sub>

<p align="center">
  <img src="docs/images/app-compare.png" width="100%" alt="The landing page's Why not just ask Claude or ChatGPT section: a five-row table comparing a chat assistant with Competitor Watch on where the facts come from, how much it checks, whether you can verify it, what it takes from you and what you walk away with.">
</p>

## What Competitor Watch does

| Step | How it works | Live data behind it |
|---|---|---|
| Find competitors for me (optional) | Type a company, a domain or a one-line description of the idea. The agent suggests up to 5 rivals as chips with a reason each; you keep up to 3, and can add your own. | Glasser `company_intelligence` · `competitors` when a domain is known, otherwise a Glasser web search. `gpt-4o-mini` picks and ranks. |
| Google footprint | The top results for the competitor's name, with rank and snippet. | Glasser `web_research` · `search` |
| Recent news | The latest articles, with outlet and date. | Glasser `web_research` · `news` |
| Hiring signals | Open roles with location, seniority, category and first-seen date. | Glasser `company_intelligence` · `jobs` |
| SEO keywords | Keywords the domain ranks for, with position, monthly searches and estimated visits. | Glasser `seo_research` · `ranked_keywords` |
| Memo | "What changed" per competitor, then 3 to 5 numbered actions. Streams in as it is written, and one click copies it. | `gpt-4o-mini`, fed only the signals above |
| Spend | A running Glasser total for the run, and the charge for each call beside its evidence. | `charge_usd` on each Glasser response |

Competitor Watch reads the web as it is right now. It keeps no history, so "what changed" is the model's reading of this run's signals, not a diff against last week.

---

## Quick start

### Use the live site

Open https://competitor-watch-six.vercel.app, enter a company, add one to three competitors (or press **Find competitors for me**), and press **Run watch**. Nothing to install. Each run spends real Glasser credit on the deployment's key.

### Run it locally

Requires Node.js 20.9 or later, a Glasser API key and an OpenAI API key.

```bash
git clone https://github.com/Jynx-hub/competitor-watch.git
cd competitor-watch
npm install
```

Create `.env.local` in the project root with the two variable names below and your own values. `.env*` is gitignored.

```bash
GLASSER_API_KEY=
OPENAI_API_KEY=
```

```bash
npm run dev
```

Open http://localhost:3000. The page checks `GET /api/watch` on load and shows a banner if either key is missing.

Other scripts: `npm run build`, `npm start`, `npm run lint`.

---

## Tech stack and architecture

| Layer | Implementation |
|---|---|
| Framework | Next.js 16.5 (App Router), React 19.3, TypeScript 5 in strict mode |
| UI | One client page, `app/page.tsx`. Tailwind CSS 4.3 with theme tokens in `app/globals.css`; Geist, Geist Mono and Instrument Serif via `next/font` |
| Watch API | `app/api/watch/route.ts`: a route handler that streams newline-delimited JSON, `maxDuration` 60 s |
| Suggest API | `app/api/competitors/route.ts`: JSON in, ranked competitor suggestions out |
| Glasser client | `lib/glasser.ts`: one `fetch` wrapper for the GTM Solution endpoints at `https://api.glasser.ai`, plus domain parsing and money helpers |
| Live data | Glasser `web_research`, `company_intelligence` and `seo_research`. In the captured run Glasser routed these to serper, predictleads and dataforseo |
| LLM | OpenAI chat completions, `gpt-4o-mini`. Streamed for the memo, JSON mode for suggestions |
| Logos | Google's favicon service, with a letter avatar when no domain is known |
| Storage | None. No database, no SDKs, no accounts |
| Hosting | Vercel |

### Architecture

```mermaid
flowchart TD
    U[Browser: app/page.tsx] -->|POST company or idea| S[/api/competitors/]
    S --> G1[Glasser: similar companies or web search]
    S --> O1[OpenAI: pick and rank, JSON]
    S -->|up to 5 suggestions| U
    U -->|POST company + 1 to 3 competitors| W[/api/watch/]
    W --> T[Parse each input into a name and a domain]
    T -->|bare name| R[Resolve the domain: Glasser site search + OpenAI guess]
    R --> A
    T -->|domain given| A[Glasser web_research: search]
    R --> B
    T --> B[Glasser web_research: news]
    R --> C
    T --> C[Glasser company_intelligence: jobs]
    R --> D
    T --> D[Glasser seo_research: ranked_keywords]
    A --> M[Up to 8 signals per source per competitor]
    B --> M
    C --> M
    D --> M
    M --> O2[OpenAI: streamed memo]
    W -->|NDJSON events| U
    O2 -->|memo_delta| U
```

Competitors run in parallel, and so do the four sources inside each one. Every source is queried by domain, or by name plus domain (`Coda coda.io`, never the bare word "Coda"). When you type a bare name, the route first resolves its domain: a Glasser search for `<name> company official website` runs alongside a small `gpt-4o-mini` call that guesses the domain, knowing whose competitor it is. `resolveDomain` (`lib/glasser.ts`) prefers the guess when the search results confirm it, then a result whose brand label is exactly the name, then the unconfirmed guess, then a result containing the name. It skips hosts such as LinkedIn, G2, Crunchbase and IMDb, and keeps the real TLD (`.ai`, `.app`, `.co.uk`). If none resolves, search and news fall back to the name, hiring and SEO fail with a message asking for a domain, and the rest of the run carries on.

### One watch, end to end

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Page as app/page.tsx
    participant Route as POST /api/watch
    participant Glasser
    participant OpenAI
    User->>Page: Company and 1 to 3 competitors
    Page->>Route: JSON body
    Route-->>Page: start (competitors and sources)
    par For every competitor and source
        Route->>Glasser: Paid call with a fresh Idempotency-Key
        Glasser-->>Route: Output, provider, charge_usd (or 202 pending)
        Route->>Glasser: Poll result_url every 2 s, up to 40 s
        Route-->>Page: source (running, then done, empty or error)
    end
    Route-->>Page: spend (Glasser total for the run)
    Route->>OpenAI: Signals as JSON, with the memo structure
    OpenAI-->>Route: Tokens
    Route-->>Page: memo_start, memo_delta..., memo_done
    Route-->>Page: done
    Page->>User: Memo, action list and raw signals
```

1. The route validates the body: a company and between 1 and 3 competitors, each trimmed and capped at 120 characters.
2. Every Glasser request carries a bearer key and a fresh `Idempotency-Key`. A `202` or `result_status: "pending"` response is polled through its `result_url`; polling never creates a new paid run.
3. A 401, 402 (low balance), 429 or timeout fails only that source, with a readable message on its row.
4. Each response's `charge_usd` is summed in micro-dollars with `BigInt`, never floats.
5. If zero signals came back, the route emits `memo_error` and writes no memo.
6. Otherwise the model gets the signals and a prompt that allows only supplied facts, requires a markdown link copied from a signal on every "What changed" bullet, and asks for one short bullet when a source returned nothing.
7. The page renders the stream with its own small markdown renderer: headings, lists, bold and links. A citation becomes a chip labelled with the source's hostname.

### Stream events

| Event | Sent when | Carries |
|---|---|---|
| `start` | The run begins | Competitors (id, name, domain) and the source list |
| `source` | A source starts or settles | Status, signals, provider, charge, or an error message |
| `competitor` | A bare name resolves to a domain | The domain |
| `spend` | All sources have settled | `glasser_usd` for the run |
| `memo_start`, `memo_delta`, `memo_done` | The memo is streaming | Text chunks |
| `memo_error` | No signals, or the OpenAI call failed | The reason |
| `fatal` | The run threw unexpectedly | A generic message |
| `done` | Always last | Nothing |

### Configuration

| Setting | Purpose |
|---|---|
| `GLASSER_API_KEY` | Required for every watch. Without it "Find competitors" still answers, from the model alone, and says so. |
| `OPENAI_API_KEY` | Required for the memo and for competitor suggestions. |

Both are read on the server at request time. Set them in `.env.local` locally and in the host's environment variables in production.

---

## Validation

There is no automated test suite in this repository. The checks that exist are the type checker, the linter and a production build:

```bash
npx tsc --noEmit
npm run lint
npm run build
```

On merge commit `1d8ba0c` (2026-12-15) the type checker and the linter both pass with no errors. Run them on the commit you have rather than trusting a result from another one.

One end-to-end run on the live site was recorded for this README on 2026-12-15, with `notion.so` as the company and `coda.io` and `clickup.com` as competitors:

<p align="center">
  <img src="docs/images/app-board.png" width="100%" alt="Finished run: Memo ready, 8 of 8 calls reported, 85 signals, $0.1104 Glasser spend this run. Both competitor cards show all four sources done with their provider and signal count.">
</p>

| Measure | Result |
|---|---|
| Glasser calls reported | 8 of 8, none failed or empty |
| Signals returned | 85 |
| Glasser spend | $0.1104 total: $0.001 per search and per news call (serper), $0.04 per hiring call (predictleads), $0.0132 per SEO call (dataforseo) |
| Memo | 4 cited bullets per competitor and 5 numbered actions |

The same run also showed where the output is weak. Search and news are queried by name, so "Coda" returned a recovery program, a 2021 film and an unrelated payments company, and the memo treated a Roblox partnership from that payments company as Coda's news. One action then credited that partnership to ClickUp. The source chips and the evidence list made both errors easy to catch, which is what they are for. This is one run, not an accuracy measurement.

---

## Security

- **Keys stay on the server.** Both keys are read from `process.env` inside route handlers. `GET /api/watch` reports only whether each one is set, as a boolean.
- **Nothing is stored.** There is no database and no account. A run lives in the response stream and in the browser tab.
- **What leaves the app.** Company and competitor names go to Glasser. The fetched signals, your company name, and any competitor typed as a bare name (for the domain guess) go to OpenAI. A description typed for "Find competitors" goes to both. Logos are loaded by the browser from Google's favicon service, so each domain on screen is sent to Google.
- **Input limits.** Inputs are trimmed and capped (120 characters per company, 400 for a description), and the 1 to 3 competitor rule is enforced on the server as well as in the form.
- **Links.** Signal URLs are rendered only when they start with `http://` or `https://`, and open with `rel="noopener noreferrer"`. The memo is rendered as React nodes, never as raw HTML.
- **Paid calls.** Each Glasser request has its own `Idempotency-Key`, and pending results are polled instead of requested again.
- **Logs.** An unexpected failure logs the source name and the error name only, never keys or request bodies.
- **Not protected:** the routes have no authentication and no rate limit. Anyone with the URL can start a run that spends the deployment's Glasser and OpenAI credit.

## Known limitations and next steps

- **No memory.** Nothing is saved between runs, so the memo cannot say what is new since last week. Next: store each run and diff the signals.
- **On demand only.** The memo is weekly in intent, but a person has to press the button. Next: scheduled runs with delivery.
- **Citations are prompted, not checked.** The model is told to copy URLs from the signals; the code does not verify that it did. Next: reject or flag any link that is not in the evidence.
- **Domain guessing.** A bare name's domain comes from search results plus a model guess. It can still pick the wrong company when a name is shared, and a guess the results do not confirm is used anyway. Entering a domain avoids this.
- **Open endpoints.** No authentication or rate limiting (see Security).
- **Time budget.** Routes are capped at 60 s. Resolving a bare name can take up to 8 s, a Glasser call up to 45 s and a pending result up to 40 s more, so a slow run can be cut off before the memo finishes.
- **Partial spend.** The total covers Glasser charges only. OpenAI usage is not tracked, and the charge for "Find competitors" is returned by the API but is not part of a run's total.
- **Context cap.** Only the first 8 signals per source per competitor reach the model.
- **No tests.** See Validation.

## Repository map

```text
competitor-watch/
├── app/
│   ├── page.tsx                  # the whole UI: form, progress board, memo, evidence
│   ├── layout.tsx                # fonts and page metadata
│   ├── globals.css               # Tailwind theme tokens: colours, shadows, motion
│   └── api/
│       ├── watch/route.ts        # GET key status; POST the streamed watch run
│       └── competitors/route.ts  # POST competitor suggestions
├── lib/
│   ├── glasser.ts                # Glasser fetch wrapper, domain resolution, money helpers
│   └── domain.ts                 # domain parsing for any TLD (shared with the page)
├── docs/
│   ├── how-it-works.md           # reference for every Glasser call
│   └── images/                   # README images: hero, how it works, screenshots
├── public/                       # static assets
├── next.config.ts
├── eslint.config.mjs
├── tsconfig.json
└── package.json
```

Start with [the watch route](app/api/watch/route.ts), then [the Glasser client](lib/glasser.ts), then [the page](app/page.tsx).

## Team

**Steven Ortega · Sai**

Built for the Ship an Agent Hackathon, Glasser AI track, December 2026.

**Competitor Watch: your competitors moved this week. Know your next move.**
