// Shared tenths time formatter (m:ss.t). Round to tenths
// once, then split: splitting first let 59,960ms render as
// 0:60.0. Returns null for invalid/non-positive input;
// callers supply their own placeholder.
export function formatTenthsMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return null;
    const tenths = Math.round(ms / 100);
    return `${Math.floor(tenths / 600)}:`
        + `${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}
