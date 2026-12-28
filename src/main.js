import Phaser from 'phaser';
import Boot from './scenes/Boot.js';
import Preloader from './scenes/Preloader.js';
import EscMenu from './scenes/EscMenu.js';
import Inventory from './scenes/Inventory.js';
import PlayerUI from './scenes/playerUI.js';
import './domStuff/Style.css';
import Home from './scenes/Home.js';
import Level1 from './scenes/Level1.js';
import Level2 from './scenes/Level2.js';
import Level3 from './scenes/Level3.js';
import Level4 from './scenes/Level4.js';
import Level5 from './scenes/Level5.js';
import Level6 from './scenes/Level6.js';
import LevelYaya1 from './scenes/LevelYaya1.js';
import LevelFlow from './scenes/LevelFlow.js';
import World1 from './scenes/World1.js';
import World2 from './scenes/World2.js';
import World3 from './scenes/World3.js';
import World4 from './scenes/World4.js';
import World5 from './scenes/World5.js';
import World6 from './scenes/World6.js';
import World7 from './scenes/World7.js';
import World8 from './scenes/World8.js';
import World9 from './scenes/World9.js';
import World10 from './scenes/World10.js';
import BossArena from './scenes/BossArena.js';
import Level7 from './scenes/Level7.js';
import Level8 from './scenes/Level8.js';
import EditorLevel, { installBackToEditorButton, removeBackToEditorButton, flushEditorGhost, flushEditorResumeSpot, installCommunityMapButtons } from './scenes/EditorLevel.js';
import GameManager from './things/GameManager.js';
import ProceduralLevel, { installDailyMapButtons } from './scenes/ProceduralLevel.js';
import { dailyDateFromSeed } from './things/procgen.js';
import { fetchMap, consumeStashFlag, stashFetchedMap } from './domStuff/communityMaps.js';
import setupChat from './domStuff/Chat.js';
import { initMinimap } from './domStuff/minimap.js';
import { installMotionFx } from './things/motionFx.js';

// Screenshake/hit-flash setting (Esc menu MOTION entry): wrap
// Camera shake/flash once at boot so every call site honors
// Full/Reduced/Off without per-caller edits. Full = passthrough.
installMotionFx(Phaser);

// Level editor routing: #editor opens the DOM editor instead of
// booting the game up front; Play boots Phaser lazily in the same
// page (editor DOM hidden) and snap-back stops EditorLevel and
// re-shows the editor — no reload, no lost editor state.
// #editor-play is the standalone fallback route. Normal URLs are
// unchanged — EditorLevel is only registered on editor routes, so
// ?scene= validation and the smoke test never see it.
const isEditor = window.location.hash === '#editor';
const isEditorPlay = window.location.hash === '#editor-play';
// Community share link: #map=CODE fetches the published map, stashes
// it like an editor play-test, and boots EditorLevel in community
// mode (race timer + per-map leaderboard). EditorLevel is only
// registered on these routes, same as #editor-play.
const mapMatch = window.location.hash.match(/^#map=([A-Za-z0-9]+)$/);
const communityCode = mapMatch ? mapMatch[1].toUpperCase() : null;
// Procedural run: #proc=SEED derives the map from the seed in
// ProceduralLevel (same seed, same map, every client).
const procMatch = window.location.hash.match(/^#proc=([A-Za-z0-9_-]{1,32})$/);
if (isEditor) {
  import('./domStuff/editor.js')
    .then((m) => m.initEditor())
    .catch((err) => {
      // This catch also catches errors thrown INSIDE initEditor(),
      // not just a stale chunk — log the real error so editor bugs
      // aren't hidden behind the reload message below.
      console.error('Editor failed to load/init:', err);
      // A stale cached index.html after a deploy points at a chunk
      // hash that no longer exists: without this the editor route
      // is a silent blank page. Say so, with the way out.
      const box = document.createElement('div');
      box.textContent = 'The editor failed to load — this can happen '
        + 'right after an update. Reload the page to try again.';
      box.style.cssText = 'position:fixed;inset:0;z-index:100000;'
        + 'display:flex;align-items:center;justify-content:center;'
        + 'background:#101018;color:#eee;font:600 17px system-ui,sans-serif;'
        + 'padding:24px;text-align:center;box-sizing:border-box';
      document.body.appendChild(box);
    });
}

const config = {
  type: Phaser.AUTO,
  width: window.innerWidth,
  height: window.innerHeight,
  backgroundColor: '#000000',
  scale: {
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.CENTER_BOTH
  },
  physics: {
    default: 'arcade',
    arcade: {
      gravity: { y: 720, x: 0 },
      timescale: 1,
      // fps: 60,
      // fixedStep: true,
      tileBias: 55,
      debug: false,
    }
  },
  parent: 'conduit-game',
  input: {
    mouse: {
      wheel: true,
      preventDefaultWheel: false,
    }
  },
  dom: {
    createContainer: true,
  },

  scene: [Boot, Preloader, Home,
    Level1, Level2, Level3, Level4, Level5, Level6, Level7, Level8,
    LevelYaya1, LevelFlow, World1, World2, World3, World4, World5, World6, World7, World8, World9, World10, BossArena,
    ...(isEditor || isEditorPlay || communityCode ? [EditorLevel] : []),
    ...(procMatch ? [ProceduralLevel] : []),
    PlayerUI, Inventory, EscMenu],
};

let game = null;
// In-page editor play-test session: exit callback into the editor
// closure + the real save's area/location, restored on snap-back
// so a test run can never move the player's saved position.
let editorPlaytestExit = null;
let editorSavedPlace = null;

function startGame() {
  game = new Phaser.Game(config);
  // Smoke-test hook (tools/smoke-test.mjs): lets the headless test
  // see which scene is active and drive the player/boss.
  window.__conduitGame = game;
  setupChat();
  initMinimap();
  if (isEditorPlay) installBackToEditorButton();
  if (isEditor) installBackToEditorButton(stopEditorPlaytest);
  if (communityCode) installCommunityMapButtons();
  // Daily Map run (#proc=daily-YYYY-MM-DD): Home/Restart exits.
  if (procMatch && dailyDateFromSeed(procMatch[1])) {
    installDailyMapButtons();
  }
}

if (procMatch && !new URLSearchParams(window.location.search).has('scene')) {
  history.replaceState(null, '',
    `${window.location.pathname}?scene=ProceduralLevel${window.location.hash}`);
}
if (!isEditor && !communityCode) {
  startGame();
} else if (communityCode) {
  // Fetch-then-boot: the scene reads the stash in create(), so the
  // game only starts once the map is in hand. A map just picked in
  // the Community Maps browser is already stashed (consumeStashFlag)
  // and boots without a second download.
  const boot = () => {
    // Land in EditorLevel regardless of the saved area / ?scene=.
    if (!new URLSearchParams(window.location.search).has('scene')) {
      history.replaceState(null, '',
        `${window.location.pathname}?scene=EditorLevel${window.location.hash}`);
    }
    startGame();
  };
  if (consumeStashFlag(communityCode)) {
    boot();
  } else {
    const loading = document.createElement('div');
    loading.id = 'community-loading';
    loading.textContent = `Loading map ${communityCode}\u2026`;
    loading.style.cssText = 'position:fixed;inset:0;z-index:100000;'
      + 'display:flex;align-items:center;justify-content:center;'
      + 'background:#101018;color:#eee;font:600 17px system-ui,sans-serif;'
      + 'padding:24px;text-align:center;box-sizing:border-box';
    document.body.appendChild(loading);
    fetchMap(communityCode)
      .then((data) => {
        stashFetchedMap(communityCode, data);
        loading.remove();
        boot();
      })
      .catch((err) => {
        // Error text is server/user-influenced: textContent only.
        loading.textContent = '';
        const box = document.createElement('div');
        const msg = document.createElement('p');
        msg.textContent = err.message;
        const home = document.createElement('button');
        home.type = 'button';
        home.className = 'conduit-inline-btn';
        home.textContent = 'Go Home';
        home.style.cssText = 'min-height:48px;padding:10px 20px;'
          + 'font:700 15px system-ui,sans-serif;color:#fff;'
          + 'background:#166534;border:2px solid #4ade80;'
          + 'border-radius:10px;cursor:pointer;touch-action:manipulation';
        home.addEventListener('click', () => {
          window.location.href = window.location.pathname;
        });
        box.append(msg, home);
        loading.appendChild(box);
      });
  }
}

// Editor Play/Cursor entry point (editor.js hides its DOM, then
// calls start). First test boots the game (?scene=EditorLevel so
// Preloader lands in the play-test scene, hash stays #editor);
// later tests just restart the scene — assets stay loaded, so
// re-entry is instant. Snap-back stops the play scenes, restores
// the saved place, and hands control back to the editor.
function stopEditorPlaytest() {
  if (!editorPlaytestExit) return;
  const exit = editorPlaytestExit;
  editorPlaytestExit = null;
  // Scene stop is queued; flush the ghost now so the editor's
  // snap-back read sees the whole run, not the 1s-throttled copy.
  flushEditorGhost();
  flushEditorResumeSpot();
  if (game) {
    for (const key of ['EditorLevel', 'PlayerUI', 'EscMenu', 'Inventory']) {
      if (game.scene.isActive(key) || game.scene.isPaused(key)) {
        game.scene.stop(key);
      }
    }
  }
  removeBackToEditorButton();
  if (editorSavedPlace) {
    GameManager.area = editorSavedPlace.area;
    GameManager.location = editorSavedPlace.location;
    GameManager.useLastLocation = editorSavedPlace.useLastLocation;
    GameManager.checkpoint = editorSavedPlace.checkpoint;
    editorSavedPlace = null;
    GameManager.save();
  }
  history.replaceState(null, '', `${window.location.pathname}#editor`);
  exit();
}
if (isEditor) {
  window.__conduitEditorPlaytest = {
    start(onExit) {
      editorPlaytestExit = onExit;
      if (!editorSavedPlace) {
        GameManager.load();
        editorSavedPlace = {
          area: GameManager.area,
          location: { ...GameManager.location },
          useLastLocation: GameManager.useLastLocation,
          checkpoint: GameManager.checkpoint,
        };
      }
      installBackToEditorButton(stopEditorPlaytest);
      if (!game) {
        history.replaceState(null, '',
          `${window.location.pathname}?scene=EditorLevel#editor`);
        startGame();
      } else {
        GameManager.useLastLocation = false;
        GameManager.checkpoint = null;
        game.scene.start('EditorLevel');
      }
    },
  };
}

const resizeGame = () => {
  if (!game) return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  game.scale.resize(width, height);
};

resizeGame(); // Initial call just in case

// A. Use ResizeObserver for layout-triggered changes
if ('ResizeObserver' in window) {
  const ro = new ResizeObserver(() => {
    resizeGame();
  });
  ro.observe(document.body);
}

// B. Fallback: also monitor window resize (catches maximize/minimize)
window.addEventListener('resize', () => {
  setTimeout(resizeGame, 50); // delay helps when toggling F12
});

// The page scrolls from the sticky game down to the card grid.
// Fixed game chrome (touch overlay, minimap, Home buttons, chat)
// must not float over / swallow taps on the cards, so flag the
// scrolled-away state on <body> for the CSS to hide them; scrolling
// back to the game restores everything.
const updateScrolledAway = () => {
  // The scrolling box is <body> (height:100% + overflow-y:scroll in
  // index.html), so window.scrollY stays 0 — read the scrolling
  // element, and listen in capture phase since body scroll events
  // do not bubble to window.
  const top = Math.max(window.scrollY, document.body.scrollTop,
    document.documentElement.scrollTop);
  document.body.classList.toggle(
    'conduit-scrolled-away', top > window.innerHeight * 0.4);
};
window.addEventListener('scroll', updateScrolledAway,
  { passive: true, capture: true });
window.addEventListener('resize', updateScrolledAway);
updateScrolledAway();

window.addEventListener('keydown', function (e) {
  if (e.code === 'Space' && e.target === document.body) {
    e.preventDefault(); // Prevent page from scrolling
  }
});

// Pinch-zoom breaks the fixed-position touch UI, so it's killed here.
// iOS Safari ignores user-scalable=no in the viewport meta — the
// gesturestart/gesturechange prevention is what actually stops it there.
// Trackpad pinch-zoom on desktop arrives as ctrl+wheel.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('gesturechange', (e) => e.preventDefault());
// Trackpad pinch-zoom (ctrl+wheel) is only blocked inside the game canvas —
// blocking it document-wide kills desktop browser zoom, which users expect
// to keep working on the rest of the page.
document.addEventListener('wheel', (e) => {
  if (e.ctrlKey && e.target.closest?.('#conduit-game')) e.preventDefault();
}, { passive: false });
