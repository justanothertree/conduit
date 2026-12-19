// Daily board error presentation (pure, node-testable).
//
// The finish panel asks the board twice at once (submit the time,
// load today's times); when the board was unconfigured both calls
// failed with the same "not set up yet" message and the panel
// showed it twice, stacked. Two rules fix that:
//
// 1. That specific message is shown ONLY for a real unconfigured
//    response: HTTP 503 with code 'daily_board_unavailable' from
//    the server (daily_times table missing). daily_times is live
//    now, so in practice it should not appear at all; a network
//    failure, a generic 503 storage error, or a stale/cached body
//    carrying the old text reads as a plain board-unavailable
//    note instead of claiming the board was never set up.
// 2. Within one panel, an identical error message is claimed by
//    the first surface that shows it; later surfaces get a short
//    distinct fallback instead of repeating the full text.

export const DAILY_BOARD_UNAVAILABLE_MESSAGE =
    'Daily board is not set up yet — your time is saved on this device.';

export const DAILY_BOARD_GENERIC_MESSAGE =
    'Board unavailable right now — your time is saved on this device.';

// True only for the server's real unconfigured-board response.
// api() in communityMaps.js attaches status/code to thrown errors.
export function isDailyBoardUnavailable(err) {
    return err?.status === 503
        && err?.code === 'daily_board_unavailable';
}

// Message to show for a daily board failure. The unconfigured
// text passes through only when the response proves it; the same
// text arriving any other way is downgraded to the generic note.
export function dailyBoardErrorMessage(err) {
    if (isDailyBoardUnavailable(err)) {
        return DAILY_BOARD_UNAVAILABLE_MESSAGE;
    }
    const message = typeof err?.message === 'string' ? err.message : '';
    if (!message || message === DAILY_BOARD_UNAVAILABLE_MESSAGE) {
        return DAILY_BOARD_GENERIC_MESSAGE;
    }
    return message;
}

// Per-panel dedupe: claim(message) returns true the first time a
// message is shown in this panel, false for repeats.
export function createErrorDeduper() {
    const shown = new Set();
    return {
        claim(message) {
            if (shown.has(message)) return false;
            shown.add(message);
            return true;
        },
    };
}
