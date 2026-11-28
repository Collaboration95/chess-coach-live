import { isSoundOn, setSoundOn } from './sound';
// Coach panel, start overlay, toasts and the procedural meadow. No frameworks.

const $ = (id: string) => document.getElementById(id) as HTMLElement;

// ---------- meadow (grass, bush border, flowers) ----------
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BUSH = ['#3f9560', '#47a068', '#388a58', '#4fa86e'];
const PETAL = ['#ff7aa8', '#fff8ec', '#ff8a3d', '#a6a8e8', '#ffd23f'];

function flowerSvg(x: number, y: number, s: number, color: string): string {
  let p = '';
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    p += `<circle cx="${(x + Math.cos(a) * s * 1.05).toFixed(1)}" cy="${(y + Math.sin(a) * s * 1.05).toFixed(1)}" r="${s}" fill="${color}"/>`;
  }
  return p + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(s * 0.7).toFixed(1)}" fill="#ffc83d"/>`;
}

function buildMeadow(): void {
  const svg = $('meadow') as unknown as SVGSVGElement;
  const w = innerWidth, h = innerHeight;
  const pad = Math.round(Math.min(56, Math.max(38, h * 0.06)));
  document.documentElement.style.setProperty('--pad', pad + 'px');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const r = rng(7);
  let s = '';
  // soft light/dark patches
  for (let i = 0; i < 26; i++) {
    const x = r() * w, y = r() * h, rx = 60 + r() * 140;
    s += `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${rx.toFixed(0)}" ry="${(rx * 0.55).toFixed(0)}" fill="${r() > 0.5 ? '#b4e0a6' : '#7fc08c'}" opacity=".28"/>`;
  }
  // grass tufts
  for (let i = 0; i < 90; i++) {
    const x = r() * w, y = r() * h, k = 4 + r() * 5;
    s += `<path d="M${x - k},${y} q${k * 0.4},${-k * 1.6} ${k * 0.6},${-k * 2} q${k * 0.1},${k * 1.2} ${k * 0.4},${k * 2} M${x},${y} q${-k * 0.1},${-k * 2} ${k * 0.3},${-k * 2.6} q0,${k * 1.6} ${k * 0.5},${k * 2.6} M${x + k * 0.6},${y} q${k * 0.7},${-k * 1.2} ${k * 1.2},${-k * 1.7} q${-k * 0.3},${k * 1.1} ${-k * 0.2},${k * 1.7}" fill="#5a9f6e" opacity=".55"/>`;
  }
  // flowers scattered in the grass
  for (let i = 0; i < 32; i++) s += flowerSvg(r() * w, r() * h, 2.6 + r() * 2.2, PETAL[Math.floor(r() * PETAL.length)]);
  // bush ring: two rows of overlapping blobs around the edge
  const row = (d: number, rad: number, step: number, light: number) => {
    const spots: [number, number][] = [];
    for (let x = -10; x < w + 20; x += step) { spots.push([x + r() * 8, d + r() * 6]); spots.push([x + r() * 8, h - d - r() * 6]); }
    for (let y = -10; y < h + 20; y += step) { spots.push([d + r() * 6, y + r() * 8]); spots.push([w - d - r() * 6, y + r() * 8]); }
    for (const [x, y] of spots) {
      const rr = rad * (0.85 + r() * 0.35);
      const c = BUSH[Math.floor(r() * BUSH.length)];
      s += `<circle cx="${x.toFixed(0)}" cy="${(y + 3).toFixed(0)}" r="${rr.toFixed(0)}" fill="#2c6b44" opacity=".32"/>`;
      s += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${rr.toFixed(0)}" fill="${c}"/>`;
      s += `<circle cx="${(x - rr * 0.25).toFixed(0)}" cy="${(y - rr * 0.3).toFixed(0)}" r="${(rr * 0.5).toFixed(0)}" fill="#8fdba0" opacity="${light}"/>`;
      if (r() < 0.22) s += flowerSvg(x + (r() - 0.5) * rr, y + (r() - 0.5) * rr, 2.6 + r() * 1.6, PETAL[Math.floor(r() * PETAL.length)]);
    }
  };
  row(pad * 0.15, pad * 0.62, 30, 0.3);
  row(pad * 0.55, pad * 0.5, 26, 0.38);
  svg.innerHTML = s;

  // swaying flowers growing out of the hedge
  const fl = $('flowers');
  const rf = rng(21);
  const spots = [[0.012, 0.32], [0.985, 0.58], [0.34, 1], [0.7, 1], [0.012, 0.8], [0.66, 0.015]];
  fl.innerHTML = spots.map(([fx, fy], i) => {
    const col = PETAL[(i * 2) % 4];
    const hgt = 56 + rf() * 26;
    const top = fy === 1 ? '' : `top:${(fy * h).toFixed(0)}px;`;
    const bot = fy === 1 ? `bottom:${(pad * 0.2).toFixed(0)}px;` : '';
    return `<div class="sway" style="left:${(fx * w).toFixed(0)}px;${top}${bot}animation-delay:${(-i * 0.7).toFixed(1)}s">
      <svg width="40" height="${hgt.toFixed(0)}" viewBox="0 0 40 ${hgt.toFixed(0)}">
        <path d="M20 ${hgt} C18 ${hgt * 0.6} 22 ${hgt * 0.4} 20 22" stroke="#3f8559" stroke-width="3.5" fill="none" stroke-linecap="round"/>
        <path d="M20 ${hgt * 0.62} q-12 -4 -14 -14 q12 0 14 14z" fill="#5aa874"/>
        ${flowerSvg(20, 15, 7, col)}
      </svg></div>`;
  }).join('');
}

// ---------- themes ----------
export type Theme = 'meadow' | 'mono' | 'night' | 'wood';
export const THEMES: Theme[] = ['meadow', 'mono', 'night', 'wood'];
const THEME_KEY = 'cc-theme';
let theme: Theme = 'meadow';
try { const t = localStorage.getItem(THEME_KEY) as Theme | null; if (t && THEMES.includes(t)) theme = t; } catch {}

/** Switch the visual theme (CSS vars on <html data-theme>, 400 ms color transition, persisted). Returns false for unknown names. */
export function setTheme(name: string): boolean {
  const t = String(name || '').toLowerCase().trim() as Theme;
  if (!THEMES.includes(t)) return false;
  theme = t;
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(THEME_KEY, t); } catch {}
  document.querySelectorAll<HTMLElement>('.tdot').forEach((d) => d.setAttribute('aria-pressed', String(d.dataset.t === t)));
  return true;
}
export function getTheme(): Theme { return theme; }

// ---------- session start (overlay click OR first typed message) ----------
export const EXAMPLES: { label: string; text: string }[] = [
  { label: 'What if I play Nf3?', text: 'What if I play knight to f3?' },
  { label: 'What should I play here?', text: 'What should I play here?' },
  { label: 'Teach me the Italian Game', text: 'Teach me the Italian Game' },
  { label: 'Game 3 of the World Championship', text: 'Show me game 3 of the World Championship' },
];
let started = false;
let startCb: ((o: { text?: string }) => void) | null = null;
let sendCb: ((text: string) => void) | null = null;

function begin(text?: string): void {
  if (started) return;
  started = true;
  const ov = $('overlay');
  ov.classList.add('hide');
  setTimeout(() => (ov.style.display = 'none'), 450);
  document.body.classList.remove('pre');
  $('pause').hidden = false;
  $('mute').hidden = false;
  startCb?.({ text });
}

/** cb fires once: from the Start button (no text) or from the first typed message (text-start: caller should connect muted and say(text)). */
export function onStart(cb: (o: { text?: string }) => void): void {
  startCb = cb;
}

/** Typed messages after the session is running. */
export function onSend(cb: (text: string) => void): void {
  sendCb = cb;
}

export function hasStarted(): boolean { return started; }

function submit(raw: string): void {
  const text = raw.trim();
  if (!text) return;
  ($('ask') as HTMLInputElement).value = '';
  if (!started) begin(text); else sendCb?.(text);
}

// ---------- onboarding hint ----------
export function dismissHint(): void {
  const h = document.getElementById('hint');
  if (!h || h.classList.contains('gone')) return;
  h.classList.add('gone');
  setTimeout(() => h.remove(), 550);
}

// ---------- mute ----------
let isMuted = false;
let muteCb: ((muted: boolean) => void) | null = null;

/** Reflect the mic-muted state in the header (red pill). Does not fire the callback. */
export function setMuted(m: boolean): void {
  isMuted = !!m;
  const b = $('mute');
  b.classList.toggle('on', isMuted);
  b.innerHTML = isMuted ? '&#127897;&#65039; Press <kbd>M</kbd> to speak' : '&#128308; Listening &middot; <kbd>M</kbd> to stop';
  b.setAttribute('aria-pressed', String(isMuted));
  $('coach').classList.toggle('muted', isMuted);
}
export function isMicMuted(): boolean { return isMuted; }
export function onMuteToggle(cb: (muted: boolean) => void): void { muteCb = cb; }

// ---------- coach header ----------
const STATUS_TEXT: Record<string, string> = {
  idle: 'Idle', connecting: 'Connecting…', listening: 'Listening', thinking: 'Thinking…', speaking: 'Speaking',
};

let lastStatus = 'idle';
let isPaused = false;
let pauseCb: ((paused: boolean) => void) | null = null;

export function getStatus(): string { return lastStatus; }

export function setStatus(s: 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking'): void {
  lastStatus = s;
  $('coach').dataset.status = s;
  $('status-text').textContent = isPaused ? 'Paused' : STATUS_TEXT[s] ?? s;
}

/** Reflect the paused state in the coach header (dim ring, "Paused" label, button text). Does not fire the callback. */
export function setPaused(p: boolean): void {
  isPaused = !!p;
  $('coach').classList.toggle('paused', isPaused);
  const b = $('pause');
  b.classList.toggle('on', isPaused);
  b.textContent = isPaused ? '\u25B6 Resume' : '\u23F8 Pause';
  b.setAttribute('aria-pressed', String(isPaused));
  $('status-text').textContent = isPaused ? 'Paused' : STATUS_TEXT[lastStatus] ?? lastStatus;
}

/** Register the handler for the coach-header pause button (visible after Start is clicked). */
export function onPauseToggle(cb: (paused: boolean) => void): void {
  pauseCb = cb;
}

export function setLatency(ms: number | null): void {
  const el = $('latency');
  el.classList.remove('good', 'mid', 'slow');
  if (ms == null || !isFinite(ms)) { el.textContent = '— ms'; return; }
  el.textContent = `${Math.round(ms)} ms`;
  el.classList.add(ms < 700 ? 'good' : ms < 1400 ? 'mid' : 'slow');
}

// ---------- chess-notation chips ----------
const PG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙' };
const PNAME: Record<string, string> = { king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: 'P' };
const URL_RE = /(?:https?:\/\/|www\.)\S+/gi;
const CASTLE_SPOKEN = /(?<![\w])(?:(?:king|queen)\s?side\s+castl(?:e|es|ing)|castl(?:e|es|ing)\s+(?:king|queen)\s?side|short\s+castl(?:e|es|ing)|long\s+castl(?:e|es|ing)|castles)(?![\w])/gi;
const SPOKEN = /(?<![\w])(king|queen|rook|bishop|knight|pawn)\s+(?:(takes|captures|taking|x)\s+)?(?:(?:to|on|at)\s+)?([a-h][1-8])(?![\w])/gi;
const SAN_CASTLE = /(?<![\w-])(?:O-O-O|O-O|0-0-0|0-0)[+#]?(?![\w-])/g;
const SAN = /(?<![\w])(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])(?:=[QRBN])?[+#]?(?![\w])/g;
const SAN_LOWER = /(?<=^|[\s(])[kqrbn][a-h][1-8](?![\w])/g; // transcriber lower-cased "Be4"

interface Hit { s: number; e: number; kind: 'mv' | 'sq'; glyph?: string; text: string }

function scan(text: string, out: Hit[]): void {
  for (const m of text.matchAll(CASTLE_SPOKEN)) {
    out.push({ s: m.index!, e: m.index! + m[0].length, kind: 'mv', text: /queen|long/i.test(m[0]) ? 'O-O-O' : 'O-O' });
  }
  for (const m of text.matchAll(SPOKEN)) {
    const pc = PNAME[m[1].toLowerCase()];
    out.push({ s: m.index!, e: m.index! + m[0].length, kind: 'mv', glyph: PG[pc], text: (m[2] ? 'x' : '') + m[3].toLowerCase() });
  }
  for (const m of text.matchAll(SAN_CASTLE)) {
    out.push({ s: m.index!, e: m.index! + m[0].length, kind: 'mv', text: m[0].replace(/0/g, 'O') });
  }
  for (const m of text.matchAll(SAN)) {
    const t = m[0];
    const first = t[0];
    if (/[KQRBN]/.test(first)) out.push({ s: m.index!, e: m.index! + t.length, kind: 'mv', glyph: PG[first], text: t.slice(1) });
    else if (/^[a-h][1-8]$/.test(t)) out.push({ s: m.index!, e: m.index! + t.length, kind: 'sq', text: t });
    else out.push({ s: m.index!, e: m.index! + t.length, kind: 'mv', glyph: PG.P, text: t });
  }
  for (const m of text.matchAll(SAN_LOWER)) {
    out.push({ s: m.index!, e: m.index! + m[0].length, kind: 'mv', glyph: PG[m[0][0].toUpperCase()], text: m[0].slice(1) });
  }
}

function chipEl(h: Hit): HTMLElement {
  const c = document.createElement('span');
  c.className = h.kind === 'sq' ? 'chip c-sq' : 'chip c-mv';
  if (h.glyph) {
    const g = document.createElement('i');
    g.textContent = h.glyph + '︎';
    c.appendChild(g);
  }
  c.appendChild(document.createTextNode(h.text));
  return c;
}

/** Render text into el (text nodes + chess chips only; never innerHTML). */
function renderRich(el: HTMLElement, text: string): void {
  const nodes: Node[] = [];
  const plain = (t: string) => { if (t) nodes.push(document.createTextNode(t)); };
  let pos = 0;
  const segs: [number, number, boolean][] = []; // [start, end, isUrl]
  for (const m of text.matchAll(URL_RE)) {
    segs.push([pos, m.index!, false], [m.index!, m.index! + m[0].length, true]);
    pos = m.index! + m[0].length;
  }
  segs.push([pos, text.length, false]);
  for (const [a, b, isUrl] of segs) {
    const part = text.slice(a, b);
    if (isUrl || !part) { plain(part); continue; }
    const hits: Hit[] = [];
    scan(part, hits);
    hits.sort((x, y) => x.s - y.s || (y.e - y.s) - (x.e - x.s));
    let at = 0;
    for (const h of hits) {
      if (h.s < at) continue; // overlaps a longer/earlier match
      plain(part.slice(at, h.s));
      nodes.push(chipEl(h));
      at = h.e;
    }
    plain(part.slice(at));
  }
  el.replaceChildren(...nodes);
}

// ---------- transcript ----------
const bubbles = new Map<string, HTMLElement>();

export function upsertBubble(id: string, role: 'user' | 'coach', text: string, final = true): void {
  const box = $('transcript');
  let b = bubbles.get(id);
  if (!b) {
    b = document.createElement('div');
    b.className = 'bubble ' + role;
    bubbles.set(id, b);
    box.appendChild(b);
  }
  renderRich(b, text ?? '');
  b.classList.toggle('live', !final);
  box.scrollTop = box.scrollHeight;
}

// ---------- "on the board" references ----------
const KIND_ICON: Record<string, string> = { engine: 'ENGINE', game: 'GAME', web: 'WEB' };

export function showReference(ref: {
  title: string;
  lines?: { label?: string; sans: string[]; eval?: string }[];
  note?: string;
  links?: { label: string; url: string }[];
  kind?: 'engine' | 'game' | 'web';
}): void {
  const box = $('refs');
  const kind = ref.kind && KIND_ICON[ref.kind] ? ref.kind : 'engine';
  const card = document.createElement('div');
  card.className = 'ref k-' + kind;
  const t = document.createElement('div');
  t.className = 'ref-title';
  const ic = document.createElement('span');
  ic.className = 'ref-kind';
  ic.textContent = KIND_ICON[kind];
  t.append(ic, document.createTextNode(ref.title));
  card.appendChild(t);
  for (const ln of ref.lines ?? []) {
    const row = document.createElement('div');
    row.className = 'ref-line';
    if (ln.label) {
      const l = document.createElement('span');
      l.className = 'lab';
      l.textContent = ln.label;
      row.appendChild(l);
    }
    const mv = document.createElement('span');
    mv.className = 'mv';
    mv.textContent = (ln.sans ?? []).join(' ');
    row.appendChild(mv);
    if (ln.eval) {
      const e = document.createElement('span');
      const v = ln.eval.trim();
      e.className = 'ev ' + (/m|#/i.test(v) ? 'mate' : v.startsWith('-') ? 'neg' : 'pos');
      e.textContent = v;
      row.appendChild(e);
    }
    card.appendChild(row);
  }
  if (ref.note) {
    const n = document.createElement('div');
    n.className = 'ref-note';
    n.textContent = ref.note;
    card.appendChild(n);
  }
  const links = (ref.links ?? []).filter((l) => l && /^https?:\/\//i.test(l.url ?? ''));
  if (links.length) {
    const lr = document.createElement('div');
    lr.className = 'ref-links';
    for (const l of links) {
      const a = document.createElement('a');
      a.className = 'ref-link';
      a.href = l.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = (l.label || l.url) + ' ↗';
      lr.appendChild(a);
    }
    card.appendChild(lr);
  }
  box.prepend(card);
  box.scrollTop = 0;
  while (box.children.length > 4) box.lastElementChild?.remove();
}

export function clearReferences(): void {
  $('refs').innerHTML = '';
}

// ---------- toast ----------
export function toast(msg: string): void {
  const box = $('toasts');
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  box.appendChild(t);
  while (box.children.length > 3) box.firstElementChild?.remove();
  setTimeout(() => t.classList.add('out'), 3600);
  setTimeout(() => t.remove(), 4000);
}

// ---------- init ----------
function init(): void {
  if ((window as any).__ccUi) return; // a second module instance (e.g. dynamic import in tests) must not re-bind the DOM
  (window as any).__ccUi = true;
  buildMeadow();
  let rt: number | undefined;
  addEventListener('resize', () => { clearTimeout(rt); rt = window.setTimeout(buildMeadow, 150); });
  // reuse the panel owl on the start card
  const owl = $('owl').cloneNode(true) as SVGElement;
  owl.removeAttribute('id');
  $('ov-owl').appendChild(owl);
  const togglePause = () => { setPaused(!isPaused); pauseCb?.(isPaused); };
  const toggleMute = () => { setMuted(!isMuted); muteCb?.(isMuted); };
  $('pause').addEventListener('click', (e) => { togglePause(); (e.currentTarget as HTMLElement).blur(); });
  $('mute').addEventListener('click', (e) => { toggleMute(); (e.currentTarget as HTMLElement).blur(); });
  $('start').addEventListener('click', () => begin());
  // keyboard: M = mute, Space = pause (not while typing, not before the session starts)
  addEventListener('keydown', (e) => {
    if (!started || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.isContentEditable)) return;
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); toggleMute(); }
    else if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); togglePause(); }
  });
  // text box + quick chips + hint list
  $('askform').addEventListener('submit', (e) => { e.preventDefault(); submit(($('ask') as HTMLInputElement).value); });
  const list = $('hint-list'), qc = $('qchips');
  for (const ex of EXAMPLES) {
    const li = document.createElement('li');
    li.textContent = `\u201C${ex.text}\u201D`;
    list.appendChild(li);
  }
  for (const ex of EXAMPLES.slice(0, 3)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'qchip';
    b.textContent = ex.label;
    b.addEventListener('click', () => submit(ex.text));
    qc.appendChild(b);
  }
  $('hint-x').addEventListener('click', dismissHint);
  // theme dots
  const tb = $('themes');
  for (const t of THEMES) {
    const d = document.createElement('button');
    d.type = 'button';
    d.className = 'tdot';
    d.dataset.t = t;
    d.title = t[0].toUpperCase() + t.slice(1) + ' theme';
    d.setAttribute('aria-label', d.title);
    d.addEventListener('click', () => setTheme(t));
    tb.appendChild(d);
  }
  const sb = document.createElement('button');
  sb.type = 'button';
  sb.className = 'sdot';
  const paintSnd = () => { sb.textContent = isSoundOn() ? '🔊' : '🔇'; sb.title = isSoundOn() ? 'Move sounds on' : 'Move sounds off'; sb.setAttribute('aria-label', sb.title); sb.setAttribute('aria-pressed', String(isSoundOn())); };
  sb.addEventListener('click', () => { setSoundOn(!isSoundOn()); paintSnd(); });
  paintSnd();
  tb.appendChild(sb);
  setTheme(theme);
  setMuted(true);
  setStatus('idle');
  setLatency(null);
}
init();
