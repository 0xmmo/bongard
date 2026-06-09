# bongard

Testing frontier multimodal models on Bongard problems across thinking levels — a local, SQLite-backed, auditable harness (everything runs locally except the LLM API calls).

## What it does

For each Bongard problem (the classic Foundalis composite board image), it asks three flagship models (OpenAI / Anthropic / Google) to induce the discriminating rule, sweeping **each provider's full native thinking ladder**, and records the inferred rule, **how many thinking/reasoning tokens each model spent**, cost, and latency. A cheap LLM judge scores each rule against the Foundalis ground truth. Full request/response bodies are stored in SQLite for auditability.

Thinking ladders are per-provider (the matrix is ragged), set in `src/models.ts`:
- **OpenAI gpt-5.5** — `reasoning_effort`: `none, low, medium, high, xhigh`
- **Anthropic opus-4-8** — adaptive thinking + `output_config.effort`: `low, medium, high, xhigh, max` (no true off; only `max` reliably forces thinking on easy inputs)
- **Google gemini-3.1-pro** — `thinkingLevel`: `low, medium, high` (no off; `thinkingBudget` is silently ignored on 3.x)

## Running

```sh
cp .env.example .env      # add OPENAI / ANTHROPIC / GEMINI keys
npm install
npm run migrate           # create the SQLite schema (data/bongard.db)
npm run fetch:foundalis   # download N problems (default 3) + ground-truth rules
npm run estimate          # projected $ for the sweep — makes NO API calls
npm run run               # the smoke sweep (the only command that spends)
npm run score             # parse answers + LLM-judge correctness (cheap)
npm run viz               # refresh docs/data/results.json + serve docs/ at http://127.0.0.1:8137
```

`npm run viz` is the reusable "update the visualization" command — it regenerates the JSON the explorer reads and serves it (no browser pop-up; reload the tab). `npm run export` just writes the JSON without serving. The explorer (`docs/index.html`) slices accuracy / reasoning-tokens / cost by model × thinking level, with a "metric vs reasoning-tokens" scatter and a summary table.

Cost is gated by `npm run estimate`, which is **data-calibrated** — it projects from the observed mean tokens per (provider × thinking-level) in the DB, so the projection tracks reality (e.g. Opus's adaptive thinking spending ~0 unless `max`).

The working DB and images stay local under `data/` (gitignored); only the small `docs/data/results.json` export ships with the static viewer. Runs are idempotent — re-running `run` only fills missing/failed cells (keyed by `dedup_key`). Scoring re-reads stored responses and never re-calls generation.

## Layout

`src/providers/*` raw-HTTP adapters (multimodal, thinking param, usage incl. reasoning tokens) · `src/models.ts` flagship registry + prices · `src/sweep.ts` the factor grid · `src/runner.ts` executor · `src/record.ts` execute + store · `src/score.ts` parse + judge · `src/estimate.ts` cost · `migrations/001_init.sql` schema (`problems`, `results`).
