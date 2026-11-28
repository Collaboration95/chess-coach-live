// Stages a scripted scene in the running dev app and records README media.
// No session is started (no mic, no paid API call): we drive the board and UI modules directly.
//
//   npm run dev                      # in another terminal (http://localhost:5103)
//   npm i --no-save playwright-core  # once
//   node scripts/capture.mjs
//
// Writes docs/images/{hero,mono,study}.png and docs/images/demo.gif (needs ffmpeg).
import { chromium } from 'playwright-core';
import { mkdir, rm, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const URL_ = process.env.APP_URL || 'http://localhost:5103';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const root = fileURLToPath(new URL('../', import.meta.url));
const images = resolve(root, 'docs/images');
const frames = resolve(root, 'docs/.frames');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await mkdir(images, { recursive: true });
await rm(frames, { recursive: true, force: true });
await mkdir(frames, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.warn('page error:', e.message));
await page.goto(URL_, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);

// Skip the Start overlay without opening a session.
await page.evaluate(() => {
  const ov = document.getElementById('overlay');
  if (ov) ov.style.display = 'none';
  document.body.classList.remove('pre');
  for (const id of ['pause', 'mute']) { const b = document.getElementById(id); if (b) b.hidden = false; }
});

// Helper: run code against the app's own board/ui modules.
const run = (fn, arg) => page.evaluate(
  async ({ src, arg }) => {
    // Vite may serve modules as /src/x.ts?t=...; import the exact URL the app loaded (same instance).
    const urlOf = (f) => performance.getEntriesByType('resource').map((e) => e.name).find((u) => new RegExp('/src/' + f + '\\.ts(\\?|$)').test(u)) || '/src/' + f + '.ts';
    const board = await import(urlOf('board'));
    const ui = await import(urlOf('ui'));
    return new Function('board', 'ui', 'arg', `return (async () => { ${src} })()`)(board, ui, arg);
  },
  { src: fn, arg },
);

// ---- frame recorder (~4 fps) ----
let n = 0;
let recording = false;
async function record() {
  while (recording) {
    const t = Date.now();
    await page.screenshot({ path: `${frames}/f${String(n++).padStart(4, '0')}.png` });
    await sleep(Math.max(0, 250 - (Date.now() - t)));
  }
}
const shot = (name) => page.screenshot({ path: `${images}/${name}.png` });

// ---- scene ----
await run(`ui.dismissHint(); ui.setTheme('meadow'); ui.setLatency(null); ui.setStatus('listening');`);
await sleep(600);
recording = true;
const rec = record();
await sleep(800);

await run(`ui.upsertBubble('u1','user','what if I play knight to c3?',true); ui.setStatus('thinking');`);
await sleep(900);
await run(`ui.setLatency(412);
  ui.showReference({ kind: 'engine', title: 'Stockfish: 1. Nc3', lines: [
    { label: 'best', sans: ['e4','e5','Nf3'], eval: '+0.3' },
    { label: 'your move', sans: ['Nc3','d5','d4'], eval: '+0.2' },
  ], note: 'Playable. It develops a piece and keeps e4 in reserve.' });`);
await sleep(700);

await run(`ui.setStatus('speaking');
  ui.upsertBubble('c1','coach','Good idea.', false);`);
const say = 'Good idea. Nc3 develops a piece and eyes d5 and b5. Watch the line: black plays d5, white answers d4, and the bishop pins the knight.';
const words = say.split(' ');
const playing = run(
  `return board.playLine(['Nc3','d5','d4','Nf6','Bg5','Nbd7'], { msPerMove: 800 });`,
);
for (let i = 3; i <= words.length; i += 3) {
  await run(`ui.upsertBubble('c1','coach', arg, false)`, words.slice(0, i).join(' '));
  await sleep(260);
}
await run(`ui.upsertBubble('c1','coach', arg, true)`, say);
await playing;
await run(`board.annotate({
  arrows: [{ from: 'c3', to: 'd5', color: 'orange' }, { from: 'g5', to: 'f6', color: 'red' }],
  squares: [{ square: 'd4', color: 'green', label: 'center' }, { square: 'f6', color: 'red' }],
});`);
await sleep(900);
await shot('hero');
await sleep(900);

await run(`ui.setStatus('listening'); ui.upsertBubble('u2','user','switch to black and white', true);`);
await sleep(600);
await run(`ui.setTheme('mono'); ui.setStatus('speaking'); ui.upsertBubble('c2','coach','Done. Black and white it is.', true);`);
await sleep(1200);
await shot('mono');
await sleep(700);
await run(`ui.setTheme('meadow'); ui.setStatus('listening'); board.restore();`);
await sleep(1200);
recording = false;
await rec;

// ---- study still: a famous game with markers ----
await run(`
  const opera = ['e4','e5','Nf3','d6','d4','Bg4','dxe5','Bxf3','Qxf3','dxe5','Bc4','Nf6','Qb3','Qe7','Nc3','c6','Bg5','b5','Nxb5','cxb5','Bxb5+','Nbd7','O-O-O','Rd8','Rxd7','Rxd7','Rd1','Qe6','Bxd7+','Nxd7','Qb8+','Nxb8','Rd8#'];
  board.loadGame(opera, { title: 'The Opera Game', white: 'Paul Morphy', black: 'Duke of Brunswick & Count Isouard', event: 'Paris, 1858', result: '1-0' });
  await board.goToPly(30, { animate: false });
  ui.clearReferences();
  document.getElementById('transcript').innerHTML = '';
  ui.upsertBubble('s1','user','show me the Opera Game', true);
  ui.upsertBubble('s2','coach','Morphy sacrifices his queen on b8. Black has to take, and then the rook mates on d8.', true);
  ui.showReference({ kind: 'game', title: 'The Opera Game, move 16', lines: [{ label: 'next', sans: ['Qb8+','Nxb8','Rd8#'] }], note: 'Paul Morphy vs Duke of Brunswick and Count Isouard, Paris 1858.' });
  board.annotate({ arrows: [{ from: 'b3', to: 'b8', color: 'orange' }, { from: 'd1', to: 'd8', color: 'green' }], squares: [{ square: 'b8', color: 'yellow', label: '!!' }] });
`);
await sleep(1000);
await shot('study');
await browser.close();

// ---- gif ----
const list = (await readdir(frames)).filter((f) => f.endsWith('.png'));
console.log(`recorded ${list.length} frames`);
const ff = spawnSync('ffmpeg', ['-version']);
if (ff.status !== 0) {
  console.log('ffmpeg not found: skipped demo.gif (stills saved).');
} else {
  const out = resolve(images, 'demo.gif');
  const r = spawnSync('ffmpeg', [
    '-y', '-framerate', '4', '-i', `${frames}/f%04d.png`,
    '-vf', 'scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
    '-loop', '0', out,
  ], { stdio: 'inherit' });
  if (r.status !== 0) console.error('ffmpeg failed');
  else console.log('wrote', out);
}
await rm(frames, { recursive: true, force: true });
