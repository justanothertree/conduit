import Phaser from 'phaser';

// TEMP DIAGNOSTIC (2026-12-01): World 3 boots to a black "100%" screen —
// the loader finishes but the scene never starts, and the cloud browser
// can't open DevTools, so the error is invisible. This overlay prints the
// first uncaught error on screen so it can be read off the live page.
// REMOVE with the real World 3 fix — do not ship.
if (typeof window !== 'undefined') {
    const showDiagError = (msg) => {
        try {
            document.title = 'ERR: ' + String(msg).slice(0, 120);
            let el = document.getElementById('yodo-diag-error');
            if (!el) {
                el = document.createElement('div');
                el.id = 'yodo-diag-error';
                el.style.cssText = 'position:fixed;left:8px;top:8px;right:8px;z-index:99999;background:#fff;color:#c00;font:14px monospace;padding:10px;white-space:pre-wrap;word-break:break-word;';
                document.body.appendChild(el);
            }
            el.textContent = 'GAME ERROR: ' + msg;
        } catch (e) { /* the diagnostic must never throw */ }
    };
    window.addEventListener('error', (e) => showDiagError((e.message || 'unknown error') + ' @ ' + (e.filename || '?') + ':' + (e.lineno || '?') + ':' + (e.colno || '?')));
    window.addEventListener('unhandledrejection', (e) => showDiagError('unhandled rejection: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))));
}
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
import Level7 from './scenes/Level7.js';
import Level8 from './scenes/Level8.js';
import setupChat from './domStuff/Chat.js';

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
    LevelYaya1, LevelFlow, World1, World2, World3,
    PlayerUI, Inventory, EscMenu],
};

let game = new Phaser.Game(config);

const resizeGame = () => {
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

setupChat();