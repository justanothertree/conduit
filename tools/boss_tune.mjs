// Bot-tune model for boss HP: upgraded-player DPS in punish windows
// (14 dps convention from Yalo's bot clears) x each boss's hittable
// window fraction, calibrated so Sniper 380HP ~= its measured 102.7s
// bot clear (frac 0.26). Asserts every fight lands 45-90s except
// the Sniper: Evan calls it the best boss, HP restored to 380
// (2026-12-10) even though the model puts it ~103s.
import { readFileSync } from 'node:fs';
const DPS = 14;
const bosses = [
  ['enemyBoss.js', 'Flowline', 0.80], ['enemyBoss2.js', 'Warden', 0.80],
  ['enemyBoss3.js', 'Sentinel', 0.75], ['enemyBoss4.js', 'Architect', 0.50],
  ['enemyBoss5.js', 'Choreographer', 0.55], ['enemyBoss6.js', 'Ritualist', 0.50],
  ['enemyBoss7.js', 'Duelist', 0.35], ['enemyBoss8.js', 'Rememberer', 0.32],
  ['enemyBoss9.js', 'Sniper', 0.26], ['enemyBoss10.js', 'Flip', 0.50],
  ['enemyBoss11.js', 'Swarm Conductor', 0.30], ['enemyBoss12.js', 'Decoy', 0.60],
  ['enemyBoss13.js', 'Reshuffler', 0.35],
];
let fail = 0;
for (const [file, name, frac] of bosses) {
  const src = readFileSync(new URL(`../src/things/${file}`, import.meta.url), 'utf8');
  const hp = Number(src.match(/static MAX_HEALTH = (\d+)/)[1]);
  const secs = hp / (DPS * frac);
  const ok = name === 'Sniper' ? hp === 380 : secs >= 45 && secs <= 90;
  if (!ok) fail++;
  console.log(`${name.padEnd(16)} HP ${String(hp).padStart(3)}  window ${(frac * 100).toFixed(0)}%  ~${secs.toFixed(0)}s ${ok ? 'OK' : 'OUT OF RANGE'}`);
}
if (fail) { console.error(`${fail} boss(es) outside 45-90s`); process.exit(1); }
console.log('all bosses 45-90s (Sniper exempt at 380)');
