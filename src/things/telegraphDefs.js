// Shared telegraph definitions (Milestone 4): the single
// source of truth for hazard shapes + timing that BOTH the
// runtime enemies and the level editor's telegraph preview
// read, so the preview can never drift from the game for the
// covered types. Pure JS — no Phaser, no DOM — so the editor
// (which boots without the game) and node tests can import it.
//
// Exact coverage: the snap enemies (kite/anvil/metronome/
// prism/urchin + Milestone-C gimbal/plumb/trestle/abacus +
// Milestone-B pennant/sluice/trowel/kiln, via
// _snapEnemy.js), the rect bosses (boss31/32/33 +
// Milestone-C boss34/35/36 + Milestone-B boss37/38/39,
// via _rectBoss.js) and, since Milestone C, three older
// bespoke bosses whose geometry is exact rects/cylinders:
// Lamplighter (boss21 pool), Gatewright (boss24 gate bands)
// and Examiner (boss30 answer zones) — OLDER_BOSS_TELEGRAPHS
// below, with enemyBoss21/24/30 delegating their pattern,
// geometry and timing statics to the shared tables. Edit a
// number here and the game and the preview move together.
//
// Everything else (classic enemies, remaining bosses,
// miniboss) is an
// APPROXIMATE preview shape in APPROX_TELEGRAPHS: a readable
// stand-in for the verb (lane / ring / column / band), clearly
// flagged exact:false so the editor labels it "approximate —
// playtest for exact timing". Those numbers are preview-only
// and deliberately coarse; they do not feed the runtime.

const rect = (x0, x1, y0, y1) => ({ kind: 'rect', x0, x1, y0, y1 });

// ---------- snap enemies (exact) ----------
// lock = {x, y, dir, code}: the windup lock the runtime builds
// (kite locks on the player, the rest on themselves + facing).
// rects(lock) returns the exact live hit rects.
export const SNAP_TELEGRAPHS = {
    kite: {
        label: 'Kite', color: '#38bdf8', colorNum: 0x38bdf8,
        verb: 'Leave the cross — step diagonally out',
        windupMs: 850, snapMs: 450, recoilMs: 1400,
        lockOn: 'player',
        rects: (h) => [
            rect(h.x - 28, h.x + 28, h.y - 130, h.y + 130),
            rect(h.x - 130, h.x + 130, h.y - 28, h.y + 28),
        ],
    },
    anvil: {
        label: 'Anvil', color: '#94a3b8', colorNum: 0x94a3b8,
        verb: 'Clear the drop square — step behind it',
        windupMs: 950, snapMs: 500, recoilMs: 1700,
        lockOn: 'self',
        rects: (h) => {
            const cx = h.x + h.dir * 160;
            return [rect(cx - 95, cx + 95, h.y - 190, h.y + 48)];
        },
    },
    metronome: {
        label: 'Metronome', color: '#a78bfa', colorNum: 0xa78bfa,
        verb: 'Column alternates sides — hold the centre',
        windupMs: 850, snapMs: 450, recoilMs: 1400,
        lockOn: 'self', alternates: true,
        rects: (h) => {
            const cx = h.x + h.dir * 155;
            return [rect(cx - 58, cx + 58, h.y - 200, h.y + 48)];
        },
    },
    prism: {
        label: 'Prism', color: '#f0abfc', colorNum: 0xf0abfc,
        verb: 'Head-height beam — jump it or stand behind',
        windupMs: 850, snapMs: 450, recoilMs: 1400,
        lockOn: 'self',
        rects: (h) => [rect(
            h.dir > 0 ? h.x + 36 : h.x - 380,
            h.dir > 0 ? h.x + 380 : h.x - 36,
            h.y - 88, h.y - 34)],
    },
    urchin: {
        label: 'Urchin', color: '#2dd4bf', colorNum: 0x2dd4bf,
        verb: 'Spike beds both sides — hug the centre or leave',
        windupMs: 850, snapMs: 450, recoilMs: 1400,
        lockOn: 'self',
        rects: (h) => [
            rect(h.x - 235, h.x - 72, h.y - 6, h.y + 48),
            rect(h.x + 72, h.x + 235, h.y - 6, h.y + 48),
        ],
    },
    // Milestone C snap enemies. Gimbal/plumb lock on the
    // player (inverse verbs: hold the centre / stay grounded);
    // trestle/abacus lock on themselves + facing.
    gimbal: {
        label: 'Gimbal', color: '#facc15', colorNum: 0xfacc15,
        verb: 'Corner brackets snap around you — hold the centre',
        windupMs: 900, snapMs: 450, recoilMs: 1500,
        lockOn: 'player',
        rects: (h) => [-1, 1].flatMap((sx) => [-1, 1].map((sy) =>
            rect(h.x + sx * 118 - 46, h.x + sx * 118 + 46,
                h.y + sy * 118 - 46, h.y + sy * 118 + 46))),
    },
    plumb: {
        label: 'Plumb', color: '#e2e8f0', colorNum: 0xe2e8f0,
        verb: 'Plumb column hangs over you — stay grounded',
        windupMs: 850, snapMs: 500, recoilMs: 1400,
        lockOn: 'player',
        rects: (h) => [rect(h.x - 46, h.x + 46, h.y - 350, h.y - 132)],
    },
    trestle: {
        label: 'Trestle', color: '#fb923c', colorNum: 0xfb923c,
        verb: 'A-frame legs + top bar — hug the centre, do not jump',
        windupMs: 950, snapMs: 500, recoilMs: 1700,
        lockOn: 'self',
        rects: (h) => [
            rect(h.x - 196, h.x - 112, h.y - 6, h.y + 48),
            rect(h.x + 112, h.x + 196, h.y - 6, h.y + 48),
            rect(h.x - 196, h.x + 196, h.y - 218, h.y - 156),
        ],
    },
    abacus: {
        label: 'Abacus', color: '#4ade80', colorNum: 0x4ade80,
        verb: 'Three bead columns ahead — stay behind or thread gaps',
        windupMs: 900, snapMs: 450, recoilMs: 1500,
        lockOn: 'self',
        rects: (h) => [112, 238, 364].map((d) => {
            const cx = h.x + h.dir * d;
            return rect(cx - 32, cx + 32, h.y - 202, h.y + 48);
        }),
    },
    // Milestone B snap enemies. Pennant/trowel lock on the
    // player (stay grounded / jump off-centre); sluice/kiln
    // lock on themselves + facing (doorway gap / stay behind).
    pennant: {
        label: 'Pennant', color: '#f472b6', colorNum: 0xf472b6,
        verb: 'Streamer bar overhead — stay grounded or leave',
        windupMs: 950, snapMs: 450, recoilMs: 1500,
        lockOn: 'player',
        rects: (h) => [
            rect(h.x - 190, h.x + 190, h.y - 118, h.y - 74),
            rect(h.dir > 0 ? h.x + 128 : h.x - 190,
                h.dir > 0 ? h.x + 190 : h.x - 128,
                h.y - 74, h.y - 8),
        ],
    },
    sluice: {
        label: 'Sluice', color: '#60a5fa', colorNum: 0x60a5fa,
        verb: 'Gate frame ahead — stand in the doorway or behind',
        windupMs: 1000, snapMs: 500, recoilMs: 1600,
        lockOn: 'self',
        rects: (h) => {
            const cx = h.x + h.dir * 215;
            return [
                rect(cx - 152, cx - 72, h.y - 232, h.y + 48),
                rect(cx + 72, cx + 152, h.y - 232, h.y + 48),
                rect(cx - 152, cx + 152, h.y - 232, h.y - 172),
            ];
        },
    },
    trowel: {
        label: 'Trowel', color: '#84cc16', colorNum: 0x84cc16,
        verb: 'Blade at your feet, handle centre — jump off-centre',
        windupMs: 950, snapMs: 450, recoilMs: 1500,
        lockOn: 'player',
        rects: (h) => [
            rect(h.x - 188, h.x + 188, h.y + 4, h.y + 48),
            rect(h.x - 28, h.x + 28, h.y - 192, h.y + 4),
        ],
    },
    kiln: {
        label: 'Kiln', color: '#ef4444', colorNum: 0xef4444,
        verb: 'Three fired shelves ahead — stay behind or beyond',
        windupMs: 1050, snapMs: 500, recoilMs: 1800,
        lockOn: 'self',
        rects: (h) => {
            const span = (a, b, y0, y1) => rect(
                h.dir > 0 ? h.x + a : h.x - b,
                h.dir > 0 ? h.x + b : h.x - a, y0, y1);
            return [
                span(58, 332, h.y + 6, h.y + 48),
                span(92, 302, h.y - 112, h.y - 68),
                span(58, 272, h.y - 230, h.y - 186),
            ];
        },
    },
    // Dec 29 snap enemies. Bellows/quill/cistern lock on
    // themselves + facing; moth locks on the player.
    bellows: {
        label: 'Bellows', color: '#fb7185', colorNum: 0xfb7185,
        verb: 'Stepped gust cone ahead — stay behind or beyond',
        windupMs: 950, snapMs: 450, recoilMs: 1500,
        lockOn: 'self',
        rects: (h) => {
            const span = (a, b, y0, y1) => rect(
                h.dir > 0 ? h.x + a : h.x - b,
                h.dir > 0 ? h.x + b : h.x - a, y0, y1);
            return [
                span(52, 168, h.y - 52, h.y + 48),
                span(168, 284, h.y - 104, h.y + 48),
                span(284, 400, h.y - 156, h.y + 48),
            ];
        },
    },
    quill: {
        label: 'Quill', color: '#e7e5e4', colorNum: 0xe7e5e4,
        verb: 'Thin dart line at chest height — duck grounded or jump',
        windupMs: 900, snapMs: 400, recoilMs: 1400,
        lockOn: 'self',
        rects: (h) => [rect(
            h.dir > 0 ? h.x + 40 : h.x - 430,
            h.dir > 0 ? h.x + 430 : h.x - 40,
            h.y - 72, h.y - 44)],
    },
    cistern: {
        label: 'Cistern', color: '#2dd4bf', colorNum: 0x2dd4bf,
        verb: 'Elite rain columns ahead — thread the gaps or stay behind',
        windupMs: 1050, snapMs: 500, recoilMs: 1800,
        lockOn: 'self',
        rects: (h) => [96, 216, 336].map((d) => {
            const cx = h.x + h.dir * d;
            return rect(cx - 34, cx + 34, h.y - 300, h.y + 48);
        }),
    },
    moth: {
        label: 'Lantern Moth', color: '#fbbf24', colorNum: 0xfbbf24,
        verb: 'Wing bars above and below — hold the middle, do not jump',
        windupMs: 950, snapMs: 450, recoilMs: 1500,
        lockOn: 'player',
        rects: (h) => [
            rect(h.x - 200, h.x + 200, h.y - 150, h.y - 104),
            rect(h.x - 200, h.x + 200, h.y + 18, h.y + 64),
        ],
    },
    // Dec 30 snap enemies (provisional). Funnel/sickle/cart
    // lock on themselves + facing; beacon locks the player.
    funnel: {
        label: 'Funnel', color: '#38bdf8', colorNum: 0x38bdf8,
        verb: 'Stepped down-draft ahead — stay behind or beyond',
        windupMs: 950, snapMs: 450, recoilMs: 1500,
        lockOn: 'self',
        rects: (h) => {
            const span = (a, b, y0, y1) => rect(
                h.dir > 0 ? h.x + a : h.x - b,
                h.dir > 0 ? h.x + b : h.x - a, y0, y1);
            return [
                span(52, 172, h.y - 220, h.y - 120),
                span(172, 292, h.y - 170, h.y - 60),
                span(292, 412, h.y - 120, h.y + 48),
            ];
        },
    },
    sickle: {
        label: 'Sickle', color: '#a3e635', colorNum: 0xa3e635,
        verb: 'Low blade and high handle ahead — jump between them',
        windupMs: 900, snapMs: 450, recoilMs: 1450,
        lockOn: 'self',
        rects: (h) => {
            const span = (a, b, y0, y1) => rect(
                h.dir > 0 ? h.x + a : h.x - b,
                h.dir > 0 ? h.x + b : h.x - a, y0, y1);
            return [
                span(48, 360, h.y + 8, h.y + 48),
                span(48, 300, h.y - 216, h.y - 176),
            ];
        },
    },
    beacon: {
        label: 'Beacon', color: '#f472b6', colorNum: 0xf472b6,
        verb: 'Cross of light on you — step diagonally out',
        windupMs: 1000, snapMs: 450, recoilMs: 1600,
        lockOn: 'player',
        rects: (h) => [
            rect(h.x - 30, h.x + 30, h.y - 240, h.y + 80),
            rect(h.x - 240, h.x + 240, h.y - 86, h.y - 26),
        ],
    },
    cart: {
        label: 'Cart', color: '#fb923c', colorNum: 0xfb923c,
        verb: 'Elite rolling wall ahead — jump it or stay behind',
        windupMs: 1050, snapMs: 500, recoilMs: 1800,
        lockOn: 'self',
        rects: (h) => {
            const span = (a, b, y0, y1) => rect(
                h.dir > 0 ? h.x + a : h.x - b,
                h.dir > 0 ? h.x + b : h.x - a, y0, y1);
            return [
                span(56, 392, h.y - 96, h.y + 48),
                span(140, 308, h.y - 176, h.y - 96),
            ];
        },
    },
};

// ---------- rect bosses 31-36 (exact) ----------
// arena = {left, right, ceilingY, groundTop} in world px (the
// runtime derives these from the room via _bossKit.computeArena;
// the editor approximates the room around the spawner and says
// so — the shape maths itself is exact). code = pattern code
// (safe column / shelf tier / constellation shift).
export const ARCHIVIST_TIERS = ['low', 'high', 'mid', 'high', 'low', 'mid'];
export const PRISMARCH_R = 150;

export function cartographerColumn(arena, i) {
    const w = (arena.right - arena.left) / 5;
    return rect(arena.left + i * w + 12, arena.left + (i + 1) * w - 12,
        arena.ceilingY + 40, arena.groundTop);
}

export function archivistBand(arena, code) {
    const tier = ARCHIVIST_TIERS[code % ARCHIVIST_TIERS.length];
    const gt = arena.groundTop;
    const band = tier === 'low' ? [gt - 110, gt]
        : tier === 'high' ? [gt - 310, gt - 200] : [gt - 215, gt - 115];
    return { tier, shape: rect(arena.left + 16, arena.right - 16,
        band[0], band[1]) };
}

export function prismarchDiamonds(arena, code) {
    const shift = (code % 3 - 1) * 90;
    const w = arena.right - arena.left;
    return [0.22, 0.5, 0.78].map((f) => ({
        kind: 'diamond',
        cx: arena.left + w * f + shift,
        cy: arena.groundTop - 115,
        r: PRISMARCH_R,
    }));
}

// Milestone C rect bosses. Harrow furrows are parallelograms
// (kind 'polygon', pts exact; cx/shift/top/ground carry the
// judge maths), Sievewright is a rect lattice, Anchorwright
// discs are circles. Phase 3 adds a second pattern code at
// runtime (crossed furrows / extra lattice uprights / centre
// disc) — codes 3+ below encode those phase-3 variants so the
// preview can cycle them too.
export function harrowFurrows(arena, code) {
    const dir = code % 2 === 0 ? 1 : -1;
    const offset = (Math.floor(code / 2) % 2 === 0 ? -35 : 35);
    const w = arena.right - arena.left;
    const top = arena.ceilingY + 40, ground = arena.groundTop;
    const shift = dir * 220;
    return [0.25, 0.5, 0.75].map((f) => {
        const cx = arena.left + w * f + offset;
        return {
            kind: 'polygon', cx, shift, top, ground, halfW: 55,
            x0: Math.min(cx, cx + shift) - 55,
            x1: Math.max(cx, cx + shift) + 55, y0: top, y1: ground,
            pts: [
                { x: cx - 55, y: ground }, { x: cx + 55, y: ground },
                { x: cx + 55 + shift, y: top },
                { x: cx - 55 + shift, y: top },
            ],
        };
    });
}
export function sieveLattice(arena, code) {
    const w = arena.right - arena.left;
    const gt = arena.groundTop;
    const shift = ((code % 3) - 1) * 60;
    const uprights = code >= 3
        ? [0.125, 0.25, 0.5, 0.75, 0.875] : [0.25, 0.5, 0.75];
    return [
        ...uprights.map((f) => {
            const cx = arena.left + w * f + shift;
            return rect(cx - 45, cx + 45, arena.ceilingY + 40, gt);
        }),
        rect(arena.left + 16, arena.right - 16, gt - 212, gt - 132),
        rect(arena.left + 16, arena.right - 16, gt - 382, gt - 302),
    ];
}
export function anchorDiscs(arena, code) {
    const w = arena.right - arena.left;
    const gt = arena.groundTop;
    const low = code % 2 === 0;
    const sideY = low ? gt - 150 : gt - 330;
    const discs = [0.22, 0.78].map((f) => ({
        kind: 'circle', cx: arena.left + w * f, cy: sideY, r: 170,
    }));
    if (code >= 2) {
        discs.push({ kind: 'circle', cx: arena.left + w * 0.5,
            cy: low ? gt - 330 : gt - 150, r: 170 });
    }
    return discs;
}

// Milestone B rect bosses. Turnstile corner blocks leave a
// safe cross (vertical lane + horizontal band); Combwright
// teeth alternate long/short; Aureole is an annulus ring
// (safe inside or outside). Phase-3 codes 3+ narrow the
// turnstile lane / widen comb teeth; aureole codes 2+ add a
// second, inner ring.
export function turnstileBlocks(arena, code) {
    const w = arena.right - arena.left;
    const gt = arena.groundTop;
    const cx = arena.left + w * [0.32, 0.5, 0.68][code % 3];
    const half = code >= 3 ? 96 : 128;
    const bandTop = gt - 302, bandBot = gt - 192;
    const top = arena.ceilingY + 40;
    return [
        rect(arena.left + 16, cx - half, top, bandTop),
        rect(cx + half, arena.right - 16, top, bandTop),
        rect(arena.left + 16, cx - half, bandBot, gt),
        rect(cx + half, arena.right - 16, bandBot, gt),
        { ...rect(cx - half, cx + half, top, gt), kind: 'safeRect' },
    ];
}
export function combTeeth(arena, code) {
    const w = arena.right - arena.left;
    const gt = arena.groundTop;
    const top = arena.ceilingY + 40;
    const shift = ((code % 3) - 1) * 52;
    const half = code >= 3 ? 56 : 46;
    return [0.14, 0.32, 0.5, 0.68, 0.86].map((f, i) => {
        const cx = arena.left + w * f + shift;
        const long = (i + code) % 2 === 0;
        return rect(cx - half, cx + half, top,
            long ? gt : gt - 152);
    });
}
// Dec 29 rect bosses 40-42 (exact, provisional numbers).
export function sundialShadows(arena, code) {
    const w = arena.right - arena.left;
    const shift = ((code % 3) - 1) * w * 0.08;
    const half = code >= 3 ? 54 : 44;
    const bars = [0.22, 0.5, 0.78].map((f) => {
        const cx = arena.left + w * f + shift;
        return rect(cx - half, cx + half,
            arena.ceilingY + 40, arena.groundTop);
    });
    if (code >= 3) {
        bars.push(rect(arena.left, arena.right,
            arena.groundTop - 300, arena.groundTop - 252));
    }
    // Safe mark (Dec 30 polish): the floor gap between the
    // first two shadow bars, drawn green, never a hit rect.
    bars.push({ ...rect(bars[0].x1, bars[1].x0,
        arena.groundTop - 120, arena.groundTop),
        kind: 'safeRect' });
    return bars;
}
// Tidegate strata (Dec 30 fix 1): heights above the floor,
// lined up with standable ledges so every band can be HELD
// for the whole 700ms live window, never flap-hovered.
// Player body is 87.5px tall, so feet at F need the stratum
// to cover F..F+87.5. Tier 0 = floor (feet 0), tier 1 =
// 128px ledges (Boss Arena side ledges / editor steps),
// tier 2 covers BOTH the editor slab (192) and the Boss
// Arena centre ledge (224). Phase 3 narrows by 8px a side
// and every one of those feet heights stays inside.
export const TIDEGATE_STRATA = [
    { bottom: 0, top: 150 },
    { bottom: 96, top: 240 },
    { bottom: 176, top: 336 },
];
export const TIDEGATE_TIERS = [0, 1, 2, 1];
export function tidegateBands(arena, code) {
    const gt = arena.groundTop;
    const tier = TIDEGATE_TIERS[((code % 4) + 4) % 4];
    const narrow = code >= 4 ? 8 : 0;
    const stratum = TIDEGATE_STRATA[tier];
    // Tier 0's bottom IS the floor: narrowing it would put a
    // danger strip under the player's feet, so only its top
    // narrows in phase 3.
    const safeBottom = gt - (stratum.bottom
        + (tier === 0 ? 0 : narrow));
    const safeTop = gt - (stratum.top - narrow);
    return [
        rect(arena.left, arena.right,
            arena.ceilingY + 40, safeTop),
        rect(arena.left, arena.right, safeBottom, gt),
        { ...rect(arena.left, arena.right, safeTop, safeBottom),
            kind: 'safeRect' },
    ].filter((r) => r.y1 > r.y0);
}
export function foundryPools(arena, code) {
    const w = arena.right - arena.left;
    const shift = ((code % 3) - 1) * w * 0.07;
    const half = code >= 3 ? 118 : 104;
    const pools = [0.2, 0.5, 0.8].flatMap((f) => {
        const cx = arena.left + w * f + shift;
        return [
            rect(cx - half, cx + half,
                arena.groundTop - 64, arena.groundTop),
            rect(cx - 30, cx + 30,
                arena.ceilingY + 40, arena.groundTop - 64),
        ];
    });
    // Safe mark (Dec 30 polish): floor between pool 1 and 2.
    pools.push({ ...rect(pools[0].x1, pools[2].x0,
        arena.groundTop - 120, arena.groundTop),
        kind: 'safeRect' });
    return pools;
}
// Dec 30 rect bosses 43-45 (exact, provisional). Every safe
// spot is on the floor or a 128px ledge — reachable and
// holdable with existing movement, checked in test_editor.
export function meridianWalls(arena, code) {
    const w = arena.right - arena.left;
    const cx = arena.left + w * [0.35, 0.5, 0.65][code % 3];
    const gapHalf = code >= 3 ? 78 : 96;
    return [
        rect(arena.left, cx - gapHalf,
            arena.ceilingY + 40, arena.groundTop),
        rect(cx + gapHalf, arena.right,
            arena.ceilingY + 40, arena.groundTop),
        { ...rect(cx - gapHalf, cx + gapHalf,
            arena.groundTop - 120, arena.groundTop),
            kind: 'safeRect' },
    ];
}
export function greenhouseVines(arena, code) {
    const w = arena.right - arena.left;
    const shift = ((code % 3) - 1) * w * 0.06;
    const half = code >= 3 ? 52 : 44;
    const cols = [0.16, 0.38, 0.62, 0.84].map((f) => {
        const cx = arena.left + w * f + shift;
        return rect(cx - half, cx + half,
            arena.ceilingY + 40, arena.groundTop);
    });
    cols.push({ ...rect(cols[1].x1, cols[2].x0,
        arena.groundTop - 120, arena.groundTop),
        kind: 'safeRect' });
    return cols;
}
export function observatorySteps(arena, code) {
    const w = arena.right - arena.left;
    const mirror = code % 2 === 1;
    const tall = code >= 4 ? 56 : 44;
    const steps = [0, 1, 2, 3].map((i) => {
        const f = mirror ? 3 - i : i;
        const x0 = arena.left + w * (0.08 + f * 0.22);
        const top = arena.groundTop - (i + 1) * 72;
        return rect(x0, x0 + w * 0.16, top, top + tall);
    });
    // Floor strip under the lowest step stays safe.
    steps.push({ ...rect(arena.left + w * 0.08,
        arena.left + w * 0.24, arena.groundTop - 64,
        arena.groundTop), kind: 'safeRect' });
    return steps;
}
export function aureoleRings(arena, code) {
    const cx = (arena.left + arena.right) / 2;
    const cy = arena.groundTop - 176;
    const wide = code % 2 === 1;
    const rings = [{ kind: 'ring', cx, cy,
        rIn: wide ? 272 : 212, rOut: wide ? 392 : 332 }];
    if (code >= 2) {
        rings.push({ kind: 'ring', cx, cy, rIn: 96, rOut: 150 });
    }
    return rings;
}

export const RECT_BOSS_TELEGRAPHS = {
    boss31: {
        label: 'Cartographer', color: '#2dd4bf', colorNum: 0x2dd4bf,
        verb: 'Stand in the safe (green) meridian column',
        teleMs: [1500, 1350, 1200], liveMs: 650, codes: 5,
        shapes: (arena, code) => [
            ...[0, 1, 2, 3, 4].filter((i) => i !== code % 5)
                .map((i) => cartographerColumn(arena, i)),
            { ...cartographerColumn(arena, code % 5), kind: 'safeRect' },
        ],
    },
    boss32: {
        label: 'Archivist', color: '#f59e0b', colorNum: 0xf59e0b,
        verb: 'Mind the shelf height — jump low, stay under high',
        teleMs: [1350, 1200, 1100], liveMs: 600,
        codes: ARCHIVIST_TIERS.length,
        shapes: (arena, code) => [archivistBand(arena, code).shape],
    },
    boss33: {
        label: 'Prismarch', color: '#e879f9', colorNum: 0xe879f9,
        verb: 'Stand between the diamond blast zones',
        teleMs: [1400, 1250, 1150], liveMs: 650, codes: 3,
        shapes: (arena, code) => prismarchDiamonds(arena, code),
    },
    boss34: {
        label: 'Harrow', color: '#a3e635', colorNum: 0xa3e635,
        verb: 'Diagonal furrows plough the field — stand between them',
        teleMs: [1450, 1300, 1150], liveMs: 650, codes: 4,
        shapes: (arena, code) => harrowFurrows(arena, code),
    },
    boss35: {
        label: 'Sievewright', color: '#818cf8', colorNum: 0x818cf8,
        verb: 'Lattice mesh ignites — stay in a cell, stay grounded',
        teleMs: [1400, 1250, 1150], liveMs: 650, codes: 6,
        shapes: (arena, code) => sieveLattice(arena, code),
    },
    boss36: {
        label: 'Anchorwright', color: '#38bdf8', colorNum: 0x38bdf8,
        verb: 'Anchor discs bloom low/high — centre when low, grounded when high',
        teleMs: [1450, 1300, 1150], liveMs: 700, codes: 4,
        shapes: (arena, code) => anchorDiscs(arena, code),
    },
    boss37: {
        label: 'Turnstile', color: '#f97316', colorNum: 0xf97316,
        verb: 'Corner blocks ignite — stand in the safe cross lane',
        teleMs: [1500, 1350, 1200], liveMs: 650, codes: 6,
        shapes: (arena, code) => turnstileBlocks(arena, code),
    },
    boss38: {
        label: 'Combwright', color: '#22d3ee', colorNum: 0x22d3ee,
        verb: 'Comb teeth drop long/short — stand under a short tooth',
        teleMs: [1450, 1300, 1150], liveMs: 650, codes: 6,
        shapes: (arena, code) => combTeeth(arena, code),
    },
    boss39: {
        label: 'Aureole', color: '#fde047', colorNum: 0xfde047,
        verb: 'Halo ring ignites — stand inside it or outside it',
        teleMs: [1500, 1350, 1200], liveMs: 700, codes: 4,
        shapes: (arena, code) => aureoleRings(arena, code),
    },
    boss40: {
        label: 'Sundial', color: '#f59e0b', colorNum: 0xf59e0b,
        verb: 'Shadow bars sweep — stand between the shadows',
        teleMs: [1500, 1350, 1200], liveMs: 650, codes: 6,
        shapes: (arena, code) => sundialShadows(arena, code),
    },
    boss41: {
        label: 'Tidegate', color: '#38bdf8', colorNum: 0x38bdf8,
        verb: 'Tide bands close — stand in the green stratum',
        teleMs: [1550, 1400, 1250], liveMs: 700, codes: 8,
        shapes: (arena, code) => tidegateBands(arena, code),
    },
    boss42: {
        label: 'Foundry', color: '#ef4444', colorNum: 0xef4444,
        verb: 'Crucible pools + pour streams — stand between pools',
        teleMs: [1500, 1350, 1200], liveMs: 650, codes: 6,
        shapes: (arena, code) => foundryPools(arena, code),
    },
    boss43: {
        label: 'Meridian', color: '#818cf8', colorNum: 0x818cf8,
        verb: 'Walls close — stand in the green meridian gap',
        teleMs: [1500, 1350, 1200], liveMs: 650, codes: 6,
        shapes: (arena, code) => meridianWalls(arena, code),
    },
    boss44: {
        label: 'Greenhouse', color: '#4ade80', colorNum: 0x4ade80,
        verb: 'Vine columns fall — stand between the vines',
        teleMs: [1500, 1350, 1200], liveMs: 650, codes: 6,
        shapes: (arena, code) => greenhouseVines(arena, code),
    },
    boss45: {
        label: 'Observatory', color: '#e879f9', colorNum: 0xe879f9,
        verb: 'Star steps descend — hold the floor pocket',
        teleMs: [1500, 1350, 1200], liveMs: 650, codes: 6,
        shapes: (arena, code) => observatorySteps(arena, code),
    },
};

// ---------- older bosses 21/24/30 (exact, Milestone C) ----------
// arena = {left, right, ceilingY, groundTop} world px, same
// contract as the rect bosses. The boss classes delegate to
// these tables/functions; the editor preview reads them too.
export const GATEWRIGHT = {
    gapHalf: 130, bandHalfH: 55, liveMs: 600,
    teleMs: [1150, 1150, 980], // by phase 1/2/3
    slotFracs: [0.22, 0.5, 0.78],
    // [tier, slot] sets: P1 one band, P2/P3 two bands.
    setsP1: [[[0, 1]], [[1, 0]], [[2, 2]]],
    setsP23: [[[0, 0], [2, 2]], [[0, 2], [2, 0]],
        [[1, 1], [0, 0]]],
};
export function gatewrightTierY(arena, tier) {
    return tier === 0 ? arena.groundTop - 120
        : tier === 1 ? (arena.ceilingY + arena.groundTop) / 2
        : arena.ceilingY + 220;
}
export function gatewrightSlotX(arena, slot) {
    const w = arena.right - arena.left;
    return arena.left + w * GATEWRIGHT.slotFracs[slot];
}
export function gatewrightBands(arena, phase, code) {
    const sets = phase === 1
        ? GATEWRIGHT.setsP1 : GATEWRIGHT.setsP23;
    return sets[((code % sets.length) + sets.length)
        % sets.length].map(([tier, slot]) => ({
            gapX: gatewrightSlotX(arena, slot),
            bandY: gatewrightTierY(arena, tier),
            gapHalf: GATEWRIGHT.gapHalf,
        }));
}
export function gatewrightSegments(arena, band) {
    const y0 = band.bandY - GATEWRIGHT.bandHalfH;
    const y1 = band.bandY + GATEWRIGHT.bandHalfH;
    return [
        rect(arena.left, band.gapX - band.gapHalf, y0, y1),
        rect(band.gapX + band.gapHalf, arena.right, y0, y1),
    ].filter((seg) => seg.x1 > seg.x0);
}

export const LAMPLIGHTER = {
    liveMs: 550, poolH: 190,
    teleMs: [1700, 1500, 1350],       // by phase 1/2/3
    poolRadius: [150, 132, 118],      // by phase 1/2/3
    thirdSeq: [1, 2, 1, 0],
};
export function lamplighterThirdX(arena, third) {
    const w = arena.right - arena.left;
    return arena.left + w * (third + 0.5) / 3;
}
export function lamplighterPools(arena, phase, code) {
    const seq = LAMPLIGHTER.thirdSeq;
    const third = seq[((code % seq.length) + seq.length)
        % seq.length];
    const r = LAMPLIGHTER.poolRadius[phase - 1];
    const pools = [{ x: lamplighterThirdX(arena, third), r }];
    if (phase === 3) {
        const other = (third + 1 + (code % 2)) % 3;
        pools.push({ x: lamplighterThirdX(arena, other), r });
    }
    return pools;
}

export const EXAMINER = {
    liveMs: 750,
    teleMs: [2600, 2200, 2000],       // by phase 1/2/3
    // PERMS[p][zone] = symbol in that zone.
    perms: [[0, 1, 2], [1, 2, 0], [2, 0, 1],
        [0, 2, 1], [2, 1, 0], [1, 0, 2]],
    correctSeq: [0, 2, 1, 1, 0, 2],
};
export function examinerZoneRect(arena, i) {
    const w = (arena.right - arena.left) / 3;
    const y0 = Math.max(arena.ceilingY + 40,
        arena.groundTop - 250);
    return rect(arena.left + i * w + 18,
        arena.left + (i + 1) * w - 18, y0, arena.groundTop);
}
export function examinerPattern(code) {
    const n = ((code % 6) + 6) % 6;
    return { perm: n % EXAMINER.perms.length,
        correct: EXAMINER.correctSeq[n] };
}

export function checkerboardTiles(arena, code) {
    const parity = ((code % 2) + 2) % 2;
    const tw = (arena.right - arena.left) / 8;
    const th = (arena.groundTop - arena.ceilingY) / 4;
    const out = [];
    for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 8; col++) {
            const r = rect(arena.left + col * tw,
                arena.left + (col + 1) * tw,
                arena.ceilingY + row * th,
                arena.ceilingY + (row + 1) * th);
            out.push((col + row) % 2 === parity
                ? r : { ...r, kind: 'safeRect' });
        }
    }
    return out;
}
export const OLDER_BOSS_TELEGRAPHS = {
    boss25: {
        label: 'Checkerboard King', color: '#f8fafc',
        colorNum: 0xf8fafc,
        verb: 'Checkerboard flips — stand on the safe colour',
        teleMs: [1150, 1150, 980], liveMs: 600,
        codes: 2,
        shapes: (arena, code) => checkerboardTiles(arena, code),
    },
    boss21: {
        label: 'Lamplighter', color: '#fde68a',
        colorNum: 0xfde68a,
        verb: 'Get in the pool of light before the dark flashes',
        teleMs: LAMPLIGHTER.teleMs, liveMs: LAMPLIGHTER.liveMs,
        codes: 4,
        // Safe pool cylinder (exact rim/height) + the dark
        // everywhere else, drawn as the arena rect behind it.
        shapes: (arena, code) => [
            rect(arena.left, arena.right,
                arena.ceilingY + 40, arena.groundTop),
            ...lamplighterPools(arena, 1, code).map((pool) => ({
                ...rect(pool.x - pool.r, pool.x + pool.r,
                    arena.groundTop - LAMPLIGHTER.poolH,
                    arena.groundTop),
                kind: 'safeRect',
            })),
        ],
    },
    boss24: {
        label: 'Gatewright', color: '#fb7185',
        colorNum: 0xfb7185,
        verb: 'Gate bands with a moving opening — stand in the opening',
        teleMs: GATEWRIGHT.teleMs, liveMs: GATEWRIGHT.liveMs,
        codes: 6,
        // Codes 0-2: phase-1 single bands; 3-5: phase-2/3
        // double bands (same sets the runtime cycles).
        shapes: (arena, code) => gatewrightBands(
            arena, code < 3 ? 1 : 2, code % 3)
            .flatMap((band) => [
                ...gatewrightSegments(arena, band),
                { ...rect(band.gapX - band.gapHalf,
                    band.gapX + band.gapHalf,
                    band.bandY - GATEWRIGHT.bandHalfH,
                    band.bandY + GATEWRIGHT.bandHalfH),
                    kind: 'safeRect' },
            ]),
    },
    boss30: {
        label: 'Examiner', color: '#a78bfa',
        colorNum: 0xa78bfa,
        verb: 'Answer the prompt — stand in the matching symbol zone',
        teleMs: EXAMINER.teleMs, liveMs: EXAMINER.liveMs,
        codes: 6,
        shapes: (arena, code) => {
            const { perm, correct } = examinerPattern(code);
            const safe = EXAMINER.perms[perm].indexOf(correct);
            return [0, 1, 2].map((i) => ({
                ...examinerZoneRect(arena, i),
                kind: i === safe ? 'safeRect' : 'rect',
            }));
        },
    },
};


// ---------- approximate previews (classic + boss1-30) ----------
// Shape vocabulary, all relative to the spawner (x, y) with the
// floor assumed ~48px below centre (marker sits a tile-ish
// above the ground it guards): rect / circle / ring (annulus) /
// line (lane with width). dir = facing (+1 default; the editor
// previews facing right and labels it). Timing is a coarse
// windup/live/punish split for the scrub bar, NOT runtime data.
const lane = (len, halfH, dy = 0) => (x, y, dir) => [rect(
    dir > 0 ? x : x - len, dir > 0 ? x + len : x,
    y + dy - halfH, y + dy + halfH)];
const column = (halfW, up, down = 48) => (x, y) => [
    rect(x - halfW, x + halfW, y - up, y + down)];
const disc = (r, dy = 0) => (x, y) => [
    { kind: 'circle', cx: x, cy: y + dy, r }];
const ring = (rIn, rOut, dy = 0) => (x, y) => [
    { kind: 'ring', cx: x, cy: y + dy, rIn, rOut }];
const bands = (x, y) => [
    rect(x - 420, x + 420, y - 110, y + 48),
    rect(x - 420, x + 420, y - 310, y - 200),
];
const columns3 = (x, y) => [-280, 0, 280].map((dx) =>
    rect(x + dx - 70, x + dx + 70, y - 420, y + 48));

const approx = (label, color, verb, shapes,
    windupMs = 900, liveMs = 500, recoilMs = 1400) => ({
    label, color, verb, shapes, windupMs, liveMs, recoilMs,
    exact: false,
});

export const APPROX_TELEGRAPHS = {
    // Classic enemies.
    duck: approx('Duck', '#fbbf24', 'Walks at you — contact threat',
        disc(46), 400, 600, 600),
    bat: approx('Bat', '#a78bfa', 'Flies at you — contact threat',
        disc(52), 400, 600, 600),
    charger: approx('Charger', '#f97316', 'Charges the lane it faces',
        lane(380, 42), 700, 500, 1100),
    bomber: approx('Bomber', '#e879f9', 'Blast disc around it',
        disc(120), 800, 400, 1200),
    turret: approx('Turret', '#94a3b8', 'Aimed shots along its sight line',
        lane(520, 16, -10), 600, 300, 900),
    spitter: approx('Spitter', '#84cc16', 'Arced spit toward you',
        lane(360, 60, -40), 700, 400, 1000),
    swarmer: approx('Swarmer', '#f472b6', 'Rushes you in a pack',
        disc(60), 400, 600, 600),
    splitter: approx('Splitter', '#e879f9', 'Splits when killed',
        disc(56), 400, 600, 600),
    harrier: approx('Harrier', '#38bdf8', 'Dives along a diagonal lane',
        lane(420, 44, 30), 800, 450, 1200),
    aegis: approx('Aegis', '#f472b6', 'Frontal shield — hit its back',
        lane(90, 70), 500, 700, 800),
    wisp: approx('Wisp', '#a78bfa', 'Phases in and out near you',
        disc(70), 600, 500, 900),
    needler: approx('Needler', '#fb7185', 'Long-range needle shots',
        lane(640, 14, -10), 700, 300, 1000),
    percher: approx('Percher', '#94a3b8', 'Telegraphed dive at your spot',
        lane(400, 50, 60), 900, 450, 1300),
    serpent: approx('Serpent', '#a3e635', 'Telegraphed arc lunge',
        lane(300, 64, 10), 850, 450, 1200),
    bellcrab: approx('Bellcrab', '#facc15',
        'Floor shockwaves both ways — jump them',
        (x, y) => [rect(x - 420, x - 40, y + 8, y + 48),
            rect(x + 40, x + 420, y + 8, y + 48)], 800, 500, 1300),
    strider: approx('Strider', '#e2e8f0',
        'Marks a column, drops a star shard — sidestep',
        column(56, 380), 900, 400, 1300),
    spool: approx('Spool', '#f472b6',
        'Dashed thread line snaps — step off the line',
        lane(460, 18, 20), 900, 350, 1300),
    cinder: approx('Cinder', '#fb923c',
        'Dashed ring ignites — step inside or outside',
        ring(120, 190), 850, 450, 1300),
    tick: approx('Tick', '#38bdf8',
        'Dashed wedge snaps in front — step behind it',
        lane(240, 80, 0), 850, 420, 1300),
    gloam: approx('Gloam', '#a5b4fc',
        'Dashed shadow lane snaps on the floor — jump it',
        lane(420, 30, 30), 800, 450, 1300),
    clapper: approx('Clapper', '#f59e0b',
        'Dashed arc band snaps in front — step behind/inside/outside',
        ring(150, 240), 850, 450, 1300),
    mirrorling: approx('Mirrorling', '#e879f9',
        'Column strikes your spot, then its mirror image',
        columns3, 800, 400, 1300),
    latch: approx('Latch', '#fb7185',
        'Head-height bar snaps — jump it or pass its ends',
        lane(320, 26, -60), 800, 450, 1300),
    sunman: approx('Sunman', '#fde047', 'Homing sun sprite',
        disc(64), 500, 700, 800),
    // Bosses 1-24 + miniboss: arena-wide verbs, coarse shapes.
    boss: approx('Boss', '#ef4444', 'Flowline boss — arena fight',
        columns3, 1200, 600, 2000),
    miniboss: approx('Bombardier', '#f97316', 'Bombardment discs',
        (x, y) => [-240, 0, 240].map((dx) => (
            { kind: 'circle', cx: x + dx, cy: y + 20, r: 90 })),
        1000, 500, 1600),
    boss2: approx('Warden', '#ef4444', 'Arena slam zones',
        columns3, 1200, 600, 2000),
    boss3: approx('Sentinel', '#ef4444', 'Sweeping arena hazards',
        bands, 1200, 600, 2000),
    boss4: approx('Architect', '#2dd4bf', 'Builds climbable pylons',
        columns3, 1200, 700, 2000),
    boss5: approx('Choreographer', '#c084fc',
        'Sliding walls: jump cyan, stay low under pink',
        bands, 1200, 700, 2000),
    boss6: approx('Ritualist', '#f59e0b',
        'Trip 4 nodes in order; jump the shockwaves',
        ring(200, 300, 20), 1200, 600, 2000),
    boss7: approx('Duelist', '#ef4444',
        'Survive the sword string, then punish',
        lane(420, 70), 1000, 800, 2200),
    boss8: approx('Rememberer', '#38bdf8',
        'Echo orbs burst where you stood — keep moving',
        (x, y) => [-200, 200].map((dx) => (
            { kind: 'circle', cx: x + dx, cy: y, r: 100 })),
        1100, 500, 2000),
    boss9: approx('Sniper', '#f87171',
        'Laser curtains: cyan gap stay down, orange gap jump',
        bands, 1400, 700, 2400),
    boss10: approx('Flip', '#a3e635', 'The room turns over',
        bands, 1300, 700, 2200),
    boss11: approx('Conductor', '#818cf8',
        'Summons mobs; kill them to expose it',
        ring(160, 260), 1200, 700, 2000),
    boss12: approx('Decoy', '#e879f9', 'Every figure is real; hit any',
        columns3, 1100, 600, 2000),
    boss13: approx('Reshuffler', '#2dd4bf',
        'Stand on the pad to link; the route rebuilds',
        columns3, 1200, 700, 2000),
    boss14: approx('Counterweight', '#a78bfa',
        'Swing bands by height tier',
        bands, 1300, 650, 2200),
    boss15: approx('Floodwarden', '#fb923c',
        'Tide rises to the line — climb above it',
        (x, y) => [rect(x - 460, x + 460, y - 60, y + 160)],
        1400, 900, 2200),
    boss16: approx('Bellwright', '#facc15',
        'Resonance columns: stand between them',
        columns3, 1300, 650, 2200),
    boss17: approx('Orrery', '#e2e8f0',
        'Moons sweep a telegraphed orbit',
        ring(220, 330), 1300, 700, 2200),
    boss18: approx('Loomweaver', '#f472b6',
        'Warp threads snap wall to wall',
        bands, 1250, 500, 2200),
    boss19: approx('Glasswright', '#34d399',
        'Ring bands ignite — stand inside or outside',
        ring(190, 300), 1300, 650, 2200),
    boss20: approx('Clockwright', '#38bdf8',
        'One hand sweeps the room — do not be where it points',
        lane(520, 34, -30), 1300, 650, 2200),
    boss22: approx('Tollkeeper', '#d97706',
        'Arc bands toll with a moving gap — stand in the gap',
        ring(200, 320), 1300, 650, 2200),
    boss23: approx('Mirrorwright', '#e879f9',
        'Diagonal slash, then its mirrored echo',
        lane(520, 60, -20), 1250, 600, 2200),
    // Bosses 25-30: bespoke engines; shapes are stand-ins for
    // the verb, labelled approximate in the editor.
    boss25: approx('Checkerboard King', '#f8fafc',
        'Checkerboard flips — stand on the safe colour',
        (x, y) => [-360, -120, 120, 360].map((dx, i) => ({
            ...rect(x + dx - 110, x + dx + 110, y - 420, y + 48),
            kind: i % 2 ? 'safeRect' : 'rect',
        })), 1400, 600, 2200),
    boss26: approx('Moonkeeper', '#c7d2fe',
        'Crescent sweeps its lane — dodge the arc',
        ring(180, 300, -40), 1350, 700, 2200),
    boss27: approx('Carouselle', '#2dd4bf',
        'Rotating ring with a gap — ride the gap',
        ring(230, 340), 1350, 700, 2200),
    boss28: approx('Furnace Heart', '#f97316',
        'Vent columns + ember rings — stand clear',
        columns3, 1350, 600, 2200),
    boss29: approx('Starweaver', '#fde68a',
        'Constellation lines ignite — stand off every line',
        (x, y) => [lane(560, 20, -120)(x - 280, y, 1)[0],
            lane(560, 20, 10)(x - 280, y, 1)[0]],
        1350, 650, 2200),
};

// Spawn-name -> short type key ('spawnBoss31' -> 'boss31',
// 'spawnKite' -> 'kite', 'spawnMiniboss' -> 'miniboss').
export function telegraphTypeForSpawn(name) {
    if (typeof name !== 'string' || !name.startsWith('spawn')) return null;
    const rest = name.slice(5);
    if (!rest) return null;
    return rest[0].toLowerCase() + rest.slice(1);
}

// One preview model for a spawner at world (x, y):
// {type, label, color, verb, exact, windupMs, liveMs,
//  recoilMs, totalMs, shapes, note}
// Shapes are world-px, for pattern `code` (rect bosses) and
// facing `dir`. Exact types read the shared tables above;
// approximate types are labelled via exact:false + note.
// Returns null for non-enemy spawns.
export function telegraphPreviewFor(name, x, y,
    { dir = 1, code = 0, arena = null } = {}) {
    const type = telegraphTypeForSpawn(name);
    if (!type) return null;
    const snap = SNAP_TELEGRAPHS[type];
    if (snap) {
        // Kite locks on the player: preview the cross centred
        // on a stand-in player spot in front of the spawner.
        const lock = snap.lockOn === 'player'
            ? { x: x + dir * 220, y: y + 40, dir, code: dir > 0 ? 1 : 0 }
            : { x, y: y + 6, dir, code: dir > 0 ? 1 : 0 };
        return {
            type, label: snap.label, color: snap.color,
            verb: snap.verb, exact: true,
            windupMs: snap.windupMs, liveMs: snap.snapMs,
            recoilMs: snap.recoilMs,
            totalMs: snap.windupMs + snap.snapMs + snap.recoilMs,
            shapes: snap.rects(lock),
            note: snap.lockOn === 'player'
                ? 'exact shapes/timing; locks on the player '
                    + '(shown on a stand-in spot)'
                : snap.alternates
                    ? 'exact shapes/timing; column alternates sides '
                        + 'each volley (one side shown)'
                    : 'exact shapes/timing from the shared definition',
        };
    }
    const boss = RECT_BOSS_TELEGRAPHS[type];
    if (boss) {
        // Editor room estimate: the runtime arena comes from
        // the actual room walls; preview assumes a room centred
        // on the spawner with the floor just below it.
        const room = arena ?? {
            left: x - 480, right: x + 480,
            ceilingY: y - 560, groundTop: y + 96,
        };
        return {
            type, label: boss.label, color: boss.color,
            verb: boss.verb, exact: true,
            windupMs: boss.teleMs[0], liveMs: boss.liveMs,
            recoilMs: 2200,
            totalMs: boss.teleMs[0] + boss.liveMs + 2200,
            shapes: boss.shapes(room, code),
            note: 'exact shapes/timing (phase-1 telegraph; later '
                + 'phases are faster); room bounds estimated '
                + 'around the spawner',
            codes: boss.codes,
        };
    }
    const older = OLDER_BOSS_TELEGRAPHS[type];
    if (older) {
        const room = arena ?? {
            left: x - 480, right: x + 480,
            ceilingY: y - 560, groundTop: y + 96,
        };
        return {
            type, label: older.label, color: older.color,
            verb: older.verb, exact: true,
            windupMs: older.teleMs[0], liveMs: older.liveMs,
            recoilMs: 2200,
            totalMs: older.teleMs[0] + older.liveMs + 2200,
            shapes: older.shapes(room, code),
            note: 'exact shapes/timing (phase-1 telegraph; '
                + 'later phases are faster); room bounds '
                + 'estimated around the spawner',
            codes: older.codes,
        };
    }
    const ap = APPROX_TELEGRAPHS[type];
    if (!ap) return null;
    return {
        type, label: ap.label, color: ap.color, verb: ap.verb,
        exact: false,
        windupMs: ap.windupMs, liveMs: ap.liveMs,
        recoilMs: ap.recoilMs,
        totalMs: ap.windupMs + ap.liveMs + ap.recoilMs,
        shapes: ap.shapes(x, y, dir),
        note: 'approximate preview — shape/timing are a '
            + 'stand-in for the verb; playtest for exact',
    };
}

// Phase at time tMs into the preview loop:
// 'telegraph' (dashed, safe to cross) | 'live' (damaging) |
// 'punish' (recoil/open window). Loops over totalMs.
export function telegraphPhaseAt(preview, tMs) {
    if (!preview) return null;
    const total = preview.totalMs;
    const t = ((tMs % total) + total) % total;
    if (t < preview.windupMs) {
        return { phase: 'telegraph', t, phaseT: t,
            phaseMs: preview.windupMs };
    }
    if (t < preview.windupMs + preview.liveMs) {
        return { phase: 'live', t, phaseT: t - preview.windupMs,
            phaseMs: preview.liveMs };
    }
    return { phase: 'punish', t,
        phaseT: t - preview.windupMs - preview.liveMs,
        phaseMs: preview.recoilMs };
}
