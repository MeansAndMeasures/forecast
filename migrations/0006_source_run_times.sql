-- Source-health times (reconstruction plan steps 101 to 104).
--
-- 0005 kept last_ok_at, the last run that returned data. Two more times are
-- needed to tell "the query works and found nothing" from "the query works but
-- the observations are old":
--
--   last_success_at   last run with status ok OR empty: the last time the
--                     upstream answered at all. (last_ok_at stays as the last
--                     nonempty retrieval.)
--   last_observed_at  newest observation time the upstream stated, epoch ms,
--                     for observation and detection sources only. Never moved
--                     backwards by a later batch of older readings.
--
-- Additive only. The Worker writes the 0005 columns alone until this runs, so
-- either order of deploy and migration is safe.

ALTER TABLE source_runs ADD COLUMN last_success_at INTEGER;
ALTER TABLE source_runs ADD COLUMN last_observed_at INTEGER;

-- Backfill what the existing rows can prove. A row whose last run succeeded
-- succeeded at ran_at; otherwise the last nonempty run is the latest proof.
UPDATE source_runs
   SET last_success_at = CASE WHEN status IN ('ok', 'empty') THEN ran_at ELSE last_ok_at END
 WHERE last_success_at IS NULL;

-- last_observed_at is left null: the stored bounds can't tell a stated
-- observation time from the fetch-time fallback some adapters use, and the
-- next successful tick fills it in.
