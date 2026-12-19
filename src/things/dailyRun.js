// Daily Map run state (pure, node-testable): the decision a
// ProceduralLevel entry makes about the race clock and the
// checkpoint respawn point.
//
// The exploit this closes: after finishing, dailyRun.finished was
// true, so the next scene entry (death / R respawn) minted a fresh
// clock at 0.00s — but GameManager.checkpoint still held the late
// checkpoint from the finished run, so the player respawned next
// to the finish with a brand-new timer and could submit a
// near-zero "best" time. A fresh clock must always pair with a
// fresh start: any entry that starts a new run clears the
// checkpoint (and last-location) so spawn is the map spawn. Only
// an unfinished run of the same seed continues — death mid-run
// keeps both the checkpoint and the original clock, so dying
// costs time instead of resetting it.

// Decide an entry. prev is the module-level run from the last
// entry ({seed, startedAt, finished}) or null; now is a
// performance.now()-style timestamp. Returns the run to store,
// whether this entry continues it, and whether the caller must
// clear checkpoint/last-location before spawning.
export function decideDailyEntry(prev, seed, now) {
    if (prev && prev.seed === seed && !prev.finished) {
        return { run: prev, continuing: true, clearCheckpoint: false };
    }
    // No run, a different day's seed, or a finished run being
    // re-entered by death/R/Play again: genuine fresh run from
    // the map spawn. Clearing the checkpoint here (not just on
    // the explicit Restart button) is the exploit fix.
    return {
        run: { seed, startedAt: now, finished: false },
        continuing: false,
        clearCheckpoint: true,
    };
}

// Mark a run finished (finish line). Idempotent; returns whether
// this call was the finish that counts, so a second overlap of
// the finish pole cannot re-submit. The checkpoint is cleared by
// the caller at the same moment: a finished run owns no respawn
// point, so post-finish death can never inherit one even if some
// other path re-enters the scene without decideDailyEntry.
export function finishDailyRun(run) {
    if (!run || run.finished) return false;
    run.finished = true;
    return true;
}

// Elapsed seconds on the run clock at `now`.
export function dailyRunElapsed(run, now) {
    return run ? Math.max(0, (now - run.startedAt) / 1000) : 0;
}
