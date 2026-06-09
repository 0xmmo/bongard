CREATE TABLE problems (
  id                TEXT PRIMARY KEY,          -- e.g. "bp-001"
  source_url        TEXT,
  image_path        TEXT NOT NULL,             -- local PNG under data/images/
  image_sha256      TEXT,
  image_mime        TEXT NOT NULL DEFAULT 'image/png',
  ground_truth_rule TEXT,                       -- Foundalis solution text
  created_at        TEXT NOT NULL
);

CREATE TABLE results (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT NOT NULL,
  sweep_id      TEXT,
  dedup_key     TEXT NOT NULL UNIQUE,           -- sha256(problem|provider|model|thinking|presentation|strategy|prompt_version|rep)

  -- factors
  problem_id    TEXT NOT NULL,
  provider      TEXT NOT NULL,
  model         TEXT NOT NULL,
  thinking_level TEXT NOT NULL,                 -- off | low | medium | high
  thinking_param TEXT,                          -- native value actually sent (JSON)
  presentation  TEXT NOT NULL,                  -- "composite-image"
  strategy      TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  temperature   REAL,
  max_tokens    INTEGER,
  rep_index     INTEGER NOT NULL DEFAULT 0,

  -- request / response (audit). request_body has image data elided to {sha256,bytes}.
  request_url        TEXT,
  request_headers    TEXT,
  request_body       TEXT,
  request_body_bytes INTEGER,
  http_status        INTEGER,
  response_headers   TEXT,
  response_body      TEXT,
  response_body_bytes INTEGER,
  total_ms           INTEGER,

  -- usage / cost. output_tokens is VISIBLE-only and reasoning_tokens is thinking-only.
  input_tokens      INTEGER,
  output_tokens     INTEGER,
  reasoning_tokens  INTEGER,
  usage_raw         TEXT,
  finish_reason     TEXT,
  cost_usd          REAL,
  price_in          REAL,                        -- $/Mtok snapshot used for cost
  price_out         REAL,

  -- parsed + judged, filled by score.ts (re-runnable, never re-calls generation)
  visible_text      TEXT,
  parse_ok          INTEGER,
  parsed_left_rule  TEXT,
  parsed_right_rule TEXT,
  parsed_confidence REAL,
  judge_model       TEXT,
  judge_score       REAL,                        -- 0 | 0.5 | 1
  judge_rationale   TEXT,
  judged_at         TEXT,

  -- provenance
  node_version  TEXT,
  runner_id     TEXT,
  retry_count   INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL CHECK (status IN ('complete', 'failed')),
  error_message TEXT
);

CREATE INDEX idx_results_model   ON results(provider, model);
CREATE INDEX idx_results_sweep   ON results(sweep_id);
CREATE INDEX idx_results_problem ON results(problem_id);
CREATE INDEX idx_results_status  ON results(status);
