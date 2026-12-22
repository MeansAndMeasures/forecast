/**
 * Context sources in the Worker: when to ask them again, and how pages read
 * what they last said. See `Source.context`.
 */
import { StoredAnswer, StoredReader } from "../field";
import { SOURCE_POLICIES } from "../source_policy";
import { AnySource } from "../sources/types";
import { MINUTE } from "../temporal";
import { SourceRun, latestSnapshot, listSourceRuns } from "./store";

/** Cron firings drift by seconds; without slack a 10-minute source would run every 15. */
const SLACK_MS = MINUTE;

/** The last time a source answered, with or without records. */
function lastAnswered(run: SourceRun): number | null {
  if (run.last_success_at !== null) return run.last_success_at;
  return run.status === "ok" || run.status === "empty" ? run.ran_at : run.last_ok_at;
}

/** Whether this tick should ask a source. A context source that failed is retried every tick. */
export function isDue(src: AnySource, run: SourceRun | undefined, now: number): boolean {
  if (!src.context || !run || run.status === "error" || run.status === "disabled") return true;
  const at = lastAnswered(run);
  return at === null || now - at >= src.cadenceMs - SLACK_MS;
}

/**
 * Stored answers for a page. An answer stands until the source has gone
 * unanswered for its whole lapse window; past that it is an error, so a page
 * never shows last week's road closures as today's.
 */
export function storedReader(db: D1Database, now: number): StoredReader {
  return async (sources) => {
    const runs = new Map((await listSourceRuns(db).catch(() => [])).map((r) => [r.source, r]));
    const answers = await Promise.all(
      sources.map(async (name): Promise<[string, StoredAnswer]> => {
        const run = runs.get(name);
        const at = run ? lastAnswered(run) : null;
        if (!run || at === null) return [name, { status: "error", snapshot: null, checked_at: null, error: run?.error ?? "not read yet" }];
        if (now - at > SOURCE_POLICIES[name].monitoringLapseMs) {
          return [name, { status: "error", snapshot: null, checked_at: at, error: run.error ?? "no recent answer" }];
        }
        // The last answer was empty when it is newer than the last one with records.
        if (run.last_ok_at === null || run.last_ok_at < at) return [name, { status: "empty", snapshot: null, checked_at: at }];
        const snapshot = await latestSnapshot(db, name);
        return [name, snapshot ? { status: "ok", snapshot, checked_at: at } : { status: "error", snapshot: null, checked_at: at, error: "no stored answer" }];
      }),
    );
    return Object.fromEntries(answers);
  };
}
