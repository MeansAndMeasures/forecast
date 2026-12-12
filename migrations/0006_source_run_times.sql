-- Source-health times (reconstruction plan steps 101 to 104).
--
-- source_runs (0005) keeps last_ok_at, the last run that returned data. Two
-- more times are needed to tell "the query works and found nothing" from "the
-- query works but the observations are old":
--
--   last_success_at   last run with status ok OR empty: the last time the
--                     upstream answered at all. (last_ok_at stays as the last
--                     nonempty retrieval.)
--   last_observed_at  newest observation time the upstream stated, epoch ms,
--                     for observation and detection sources only. Never moved
--                     backwards by a later batch of older readings.
--
-- They live in a table of their own, keyed like source_runs, because every
-- migration here must be safe to run twice and SQLite has no
-- "ADD COLUMN IF NOT EXISTS". Additive only: the Worker skips this table until
-- it exists, so either order of deploy and migration is safe.

CREATE TABLE IF NOT EXISTS source_run_times (
  source           TEXT PRIMARY KEY,
  last_success_at  INTEGER,            -- epoch ms of the last run with status ok or empty
  last_observed_at INTEGER             -- epoch ms, newest stated observation time
);

-- Seed what the existing rows can prove. A row whose last run succeeded
-- succeeded at ran_at; otherwise the last nonempty run is the latest proof.
-- last_observed_at starts null: the stored bounds can't tell a stated
-- observation time from the fetch-time fallback some adapters use, and the
-- next successful tick fills it in. OR IGNORE keeps a rerun from touching
-- rows the Worker has written since.
INSERT OR IGNORE INTO source_run_times (source, last_success_at, last_observed_at)
SELECT source,
       CASE WHEN status IN ('ok', 'empty') THEN ran_at ELSE last_ok_at END,
       NULL
  FROM source_runs;
