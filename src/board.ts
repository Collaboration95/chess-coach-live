// Hand-rolled chess board (DOM + SVG) on top of chess.js. No frameworks.
import { Chess, type Move } from 'chess.js';
import { playForMove, play as playSound } from './sound';

type MoveInput = string | { from: string; to: string; promotion?: string };
type Arrow = { from: string; to: string; color?: string };
type SquareMark = { square: string; color?: string; label?: string };
type GameMeta = { title: string; white?: string; black?: string; event?: string; result?: string };
interface Study { sans: string[]; moves: Move[]; fens: string[]; meta: GameMeta; ply: number; chess: Chess }

const FILES = 'abcdefgh';
const GLYPH: Record<string, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const SVGNS = 'http://www.w3.org/2000/svg';
const PALETTE: Record<string, string> = { green: '#3fae6b', red: '#ff4f78', yellow: '#f5b800', blue: '#4f86f7', orange: '#ff8a3d' };
const SQ_RE = /^[a-h][1-8]$/;

interface Piece { t: string; c: 'w' | 'b'; sq: string; el: HTMLElement }

let game = new Chess();
let preview: Chess | null = null;
let study: Study | null = null;
let token = 0;
let paused = false;
let boardEl: HTMLElement;
let sqLayer: HTMLElement;
let markLayer: HTMLElement;
let pieceLayer: HTMLElement;
let badgeLayer: HTMLElement;
let arrowLayer: SVGSVGElement;
let ribbon: HTMLElement;
let rbLabel: HTMLElement;
let rbSteps: HTMLElement;
let rbPrev: HTMLButtonElement;
let rbNext: HTMLButtonElement;
let pieces: Piece[] = [];
const sqEls = new Map<string, HTMLElement>();
let userCb: ((san: string, fen: string, mv: Move) => void) | null = null;
let selected: string | null = null;
let targets: string[] = [];
let glow: string[] = [];
let arrows: Arrow[] = [];
let marks: SquareMark[] = [];
let drag: { p: Piece; from: string; sx: number; sy: number; moved: boolean; pid: number } | null = null;

const cur = (): Chess => study?.chess ?? preview ?? game;
const modeNow = (): 'game' | 'preview' | 'study' => (study ? 'study' : preview ? 'preview' : 'game');
const colOf = (sq: string) => FILES.indexOf(sq[0]);
const rowOf = (sq: string) => 8 - parseInt(sq[1], 10);
const xform = (sq: string) => `translate(${colOf(sq) * 100}%, ${rowOf(sq) * 100}%)`;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const solid = (c?: string, dflt = '#ff8a3d') => (c ? PALETTE[c.toLowerCase()] ?? c : dflt);

/** Waits while paused; resolves false if this run was cancelled meanwhile. */
async function gate(tok: number): Promise<boolean> {
  while (paused && tok === token) await sleep(80);
  return tok === token;
}

// ---------- setup ----------
export function initBoard(el: HTMLElement): void {
  boardEl = el;
  el.classList.add('chessboard');
  el.innerHTML = '';
  sqLayer = document.createElement('div');
  sqLayer.className = 'sq-layer';
  markLayer = document.createElement('div');
  markLayer.className = 'mark-layer';
  pieceLayer = document.createElement('div');
  pieceLayer.className = 'piece-layer';
  badgeLayer = document.createElement('div');
  badgeLayer.className = 'badge-layer';
  arrowLayer = document.createElementNS(SVGNS, 'svg') as SVGSVGElement;
  arrowLayer.setAttribute('viewBox', '0 0 8 8');
  arrowLayer.setAttribute('class', 'arrow-layer');

  ribbon = document.createElement('div');
  ribbon.className = 'ribbon';
  rbLabel = document.createElement('span');
  rbLabel.className = 'rb-label';
  rbSteps = document.createElement('span');
  rbSteps.className = 'rb-steps';
  rbPrev = mkBtn('rb-btn rb-step', '◀', 'Previous move', () => { if (study) void goToPly(study.ply - 1); });
  rbNext = mkBtn('rb-btn rb-step', '▶', 'Next move', () => { if (study) void goToPly(study.ply + 1, { animate: true, msPerMove: 600 }); });
  rbSteps.append(rbPrev, rbNext);
  const back = mkBtn('rb-btn rb-back', 'Back to my game', 'Back to my game', () => restore());
  ribbon.append(rbLabel, rbSteps, back);
  el.append(sqLayer, markLayer, pieceLayer, badgeLayer, arrowLayer, ribbon);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = FILES[c] + (8 - r);
      const d = document.createElement('div');
      d.className = 'sq ' + ((r + c) % 2 === 0 ? 'light' : 'dark');
      d.style.left = c * 12.5 + '%';
      d.style.top = r * 12.5 + '%';
      if (c === 0) d.insertAdjacentHTML('beforeend', `<i class="co rk">${8 - r}</i>`);
      if (r === 7) d.insertAdjacentHTML('beforeend', `<i class="co fl">${FILES[c]}</i>`);
      sqLayer.appendChild(d);
      sqEls.set(sq, d);
    }
  }

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  token++;
  game = new Chess();
  preview = null;
  study = null;
  arrows = [];
  marks = [];
  syncPieces(game);
  paint();
  paintMarks();
  updateRibbon();
}

function mkBtn(cls: string, text: string, title: string, fn: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.title = title;
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}

function moveNo(ply: number): number { return Math.ceil(ply / 2); }

function updateRibbon(): void {
  const m = modeNow();
  ribbon.classList.toggle('show', m !== 'game');
  ribbon.dataset.mode = m;
  if (m === 'preview') {
    rbLabel.textContent = '▶ Preview';
  } else if (m === 'study' && study) {
    const mt = study.meta;
    const names = mt.white || mt.black ? `${mt.white ?? '?'} – ${mt.black ?? '?'}` : mt.title;
    rbLabel.textContent = `📖 ${names} · ${study.ply === 0 ? 'start' : 'move ' + moveNo(study.ply)}`;
    rbLabel.title = [mt.title, mt.event, mt.result].filter(Boolean).join(' · ');
    rbPrev.disabled = study.ply <= 0;
    rbNext.disabled = study.ply >= study.sans.length;
  }
}

// ---------- pieces ----------
function makePieceEl(t: string, c: 'w' | 'b'): HTMLElement {
  const el = document.createElement('div');
  el.className = 'piece ' + c + ' p-' + t;
  const g = document.createElement('span');
  g.textContent = GLYPH[t] + '︎'; // force text (not emoji) presentation
  el.appendChild(g);
  return el;
}

function syncPieces(ch: Chess): void {
  pieceLayer.innerHTML = '';
  pieces = [];
  for (const row of ch.board()) {
    for (const cell of row) {
      if (!cell) continue;
      const el = makePieceEl(cell.type, cell.color);
      el.style.transform = xform(cell.square);
      pieceLayer.appendChild(el);
      pieces.push({ t: cell.type, c: cell.color, sq: cell.square, el });
    }
  }
}

function pieceAt(sq: string): Piece | undefined {
  return pieces.find((p) => p.sq === sq);
}

function slide(p: Piece, to: string, instant: boolean): void {
  if (instant) {
    p.el.style.transition = 'none';
    requestAnimationFrame(() => requestAnimationFrame(() => (p.el.style.transition = '')));
  }
  p.sq = to;
  p.el.style.transform = xform(to);
  p.el.classList.add('moving');
  setTimeout(() => p.el.classList.remove('moving'), 320);
}

function animateMove(mv: Move, ch: Chess, instant = false): void {
  playForMove(mv);
  const mover = pieceAt(mv.from);
  if (!mover) { syncPieces(ch); return; }
  // captured piece (en passant captures beside the destination)
  if (mv.captured) {
    const capSq = mv.flags.includes('e') ? mv.to[0] + mv.from[1] : mv.to;
    const cp = pieceAt(capSq);
    if (cp && cp !== mover) {
      pieces = pieces.filter((p) => p !== cp);
      cp.el.classList.add('captured');
      setTimeout(() => cp.el.remove(), 260);
    }
  }
  // castling: move the rook too
  if (mv.flags.includes('k') || mv.flags.includes('q')) {
    const rank = mv.color === 'w' ? '1' : '8';
    const king = mv.flags.includes('k');
    const rook = pieceAt((king ? 'h' : 'a') + rank);
    if (rook) slide(rook, (king ? 'f' : 'd') + rank, false);
  }
  slide(mover, mv.to, instant);
  if (mv.promotion) {
    mover.t = mv.promotion;
    setTimeout(() => {
      mover.el.classList.remove('p-p');
      mover.el.classList.add('p-' + mv.promotion!);
      const s = mover.el.querySelector('span');
      if (s) s.textContent = GLYPH[mv.promotion!] + '︎';
    }, 200);
  }
}

// ---------- painting squares / marks ----------
function kingSquare(ch: Chess, color: 'w' | 'b'): string | null {
  for (const row of ch.board()) for (const c of row) if (c && c.type === 'k' && c.color === color) return c.square;
  return null;
}

function paint(): void {
  const ch = cur();
  let last: { from: string; to: string } | null = null;
  if (study) {
    last = study.ply > 0 ? study.moves[study.ply - 1] : null;
  } else {
    const hist = ch.history({ verbose: true });
    last = hist.length ? hist[hist.length - 1] : null;
  }
  const check = ch.inCheck() ? kingSquare(ch, ch.turn()) : null;
  const tset = new Set(targets);
  const gset = new Set(glow);
  const isGame = !preview && !study;
  for (const [sq, el] of sqEls) {
    const light = el.classList.contains('light');
    let cls = 'sq ' + (light ? 'light' : 'dark');
    if (last && (sq === last.from || sq === last.to)) cls += ' last';
    if (check === sq) cls += ' check';
    if (gset.has(sq)) cls += ' glow';
    if (isGame && selected === sq) cls += ' sel';
    if (isGame && tset.has(sq)) cls += pieceAt(sq) ? ' tgt cap' : ' tgt';
    el.className = cls;
  }
  boardEl.classList.toggle('previewing', !!preview && !study);
  boardEl.classList.toggle('studying', !!study);
  updateRibbon();
}

function paintMarks(): void {
  paintSquares();
  paintArrows();
}

function paintSquares(): void {
  markLayer.innerHTML = '';
  badgeLayer.innerHTML = '';
  for (const m of marks) {
    if (!m || !SQ_RE.test(m.square)) continue;
    const col = solid(m.color, '#ffd23f');
    const pos = `left:${colOf(m.square) * 12.5}%;top:${rowOf(m.square) * 12.5}%`;
    const d = document.createElement('div');
    d.className = 'mark';
    d.style.cssText = `${pos};--mc:${col}`;
    markLayer.appendChild(d);
    if (m.label) {
      const b = document.createElement('div');
      b.className = 'badge-box';
      b.style.cssText = `${pos};--mc:${col}`;
      const s = document.createElement('span');
      s.className = 'badge';
      s.textContent = String(m.label).slice(0, 8);
      b.appendChild(s);
      badgeLayer.appendChild(b);
    }
  }
}

function paintArrows(): void {
  while (arrowLayer.firstChild) arrowLayer.removeChild(arrowLayer.firstChild);
  for (const a of arrows) {
    if (!a || !SQ_RE.test(a.from) || !SQ_RE.test(a.to) || a.from === a.to) continue;
    const x1 = colOf(a.from) + 0.5, y1 = rowOf(a.from) + 0.5;
    const x2 = colOf(a.to) + 0.5, y2 = rowOf(a.to) + 0.5;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len, px = -uy, py = ux;
    const sw = 0.1, hw = 0.26, hl = 0.34, off = 0.2;
    const sx = x1 + ux * off, sy = y1 + uy * off;
    const ex = x2 - ux * 0.08, ey = y2 - uy * 0.08; // tip
    const bx = ex - ux * hl, by = ey - uy * hl; // base of the head
    const pts = [
      [sx + px * sw, sy + py * sw], [bx + px * sw, by + py * sw], [bx + px * hw, by + py * hw],
      [ex, ey],
      [bx - px * hw, by - py * hw], [bx - px * sw, by - py * sw], [sx - px * sw, sy - py * sw],
    ].map((p) => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(' ');
    const poly = document.createElementNS(SVGNS, 'polygon');
    poly.setAttribute('points', pts);
    poly.setAttribute('fill', solid(a.color));
    poly.setAttribute('class', 'arrow');
    arrowLayer.appendChild(poly);
  }
}

function clearMarks(): void {
  if (!arrows.length && !marks.length) return;
  arrows = [];
  marks = [];
  paintMarks();
}

// ---------- interaction (drag + click-click) ----------
function sqAt(ev: PointerEvent): string | null {
  const r = boardEl.getBoundingClientRect();
  const x = Math.floor(((ev.clientX - r.left) / r.width) * 8);
  const y = Math.floor(((ev.clientY - r.top) / r.height) * 8);
  if (x < 0 || x > 7 || y < 0 || y > 7) return null;
  return FILES[x] + (8 - y);
}

function select(sq: string | null): void {
  selected = sq;
  targets = sq ? game.moves({ square: sq as any, verbose: true }).map((m) => m.to) : [];
  paint();
}

function onDown(ev: PointerEvent): void {
  if (drag || study) return;
  if ((ev.target as Element | null)?.closest('.ribbon')) return;
  if (game.isGameOver()) return;
  const sq = sqAt(ev);
  if (!sq) return;
  if (preview) {
    // touching one of your pieces during a preview = you want to move: restore first, then continue as normal
    const p0 = pieceAt(sq);
    if (!p0 || p0.c !== game.turn()) return;
    restore();
  }
  if (selected && targets.includes(sq)) { userMove(selected, sq, false); return; }
  const p = pieceAt(sq);
  if (p && p.c === game.turn()) {
    select(sq);
    drag = { p, from: sq, sx: ev.clientX, sy: ev.clientY, moved: false, pid: ev.pointerId };
    try { boardEl.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
  } else {
    select(null);
  }
}

function onMove(ev: PointerEvent): void {
  if (!drag || ev.pointerId !== drag.pid) return;
  if (!drag.moved && Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) < 5) return;
  if (!drag.moved) { drag.moved = true; drag.p.el.classList.add('drag'); }
  const r = boardEl.getBoundingClientRect();
  const cell = r.width / 8;
  drag.p.el.style.transform = `translate(${ev.clientX - r.left - cell / 2}px, ${ev.clientY - r.top - cell / 2}px)`;
}

function onUp(ev: PointerEvent): void {
  if (!drag || ev.pointerId !== drag.pid) return;
  const d = drag;
  drag = null;
  try { boardEl.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
  if (!d.moved) return; // plain click: keep the selection for click-click
  d.p.el.classList.remove('drag');
  const to = sqAt(ev);
  if (to && to !== d.from && targets.includes(to)) {
    userMove(d.from, to, true);
  } else {
    // snap back (the .piece transform transition animates it); dropping on its own square is not an error
    d.p.el.style.transform = xform(d.from);
    d.p.el.classList.add('moving');
    setTimeout(() => d.p.el.classList.remove('moving'), 320);
    if (to !== d.from) playSound('illegal');
    select(null);
  }
}

function userMove(from: string, to: string, dragged: boolean): void {
  const legal = game.moves({ square: from as any, verbose: true }).find((m) => m.to === to);
  if (!legal) { select(null); return; }
  let mv: Move;
  try {
    mv = game.move({ from, to, promotion: legal.promotion ? 'q' : undefined });
  } catch { select(null); return; }
  selected = null;
  targets = [];
  glow = [];
  arrows = [];
  marks = [];
  paintMarks();
  animateMove(mv, game, dragged);
  paint();
  userCb?.(mv.san, game.fen(), mv);
}

// ---------- public API ----------
/** FEN of the REAL game (never the preview/study position). */
export function getFen(): string {
  return game.fen();
}

/** FEN of the position currently SHOWN on the board (preview, study or real). */
export function getDisplayFen(): string {
  return cur().fen();
}

export function getMode(): 'game' | 'preview' | 'study' {
  return modeNow();
}

export function tryMove(m: MoveInput): { ok: boolean; san?: string; fen: string; error?: string } {
  if (preview || study) restore();
  if (drag) { drag.p.el.classList.remove('drag'); drag = null; }
  try {
    const mv = game.move(m as any);
    selected = null;
    targets = [];
    animateMove(mv, game);
    paint();
    return { ok: true, san: mv.san, fen: game.fen() };
  } catch (e: any) {
    return { ok: false, fen: game.fen(), error: String(e?.message ?? e) };
  }
}

/**
 * Animate a line as a PREVIEW. The preview is stable: it stays on the final position until the next
 * playLine / loadGame / restore() or until the user moves a piece.
 */
export async function playLine(
  sans: string[],
  opts: { fromFen?: string; msPerMove?: number } = {},
): Promise<{ ok: boolean; played: string[]; error?: string }> {
  const tok = ++token;
  const ms = opts.msPerMove ?? 1800;
  const played: string[] = [];
  let temp: Chess;
  try {
    temp = new Chess(opts.fromFen ?? (study ? study.chess.fen() : game.fen()));
  } catch (e: any) {
    return { ok: false, played, error: 'bad fen: ' + String(e?.message ?? e) };
  }
  if (drag) { drag.p.el.classList.remove('drag'); drag = null; }
  study = null;
  preview = temp;
  selected = null;
  targets = [];
  syncPieces(temp);
  clearMarks();
  paint();
  await sleep(500);
  for (let i = 0; i < sans.length; i++) {
    if (!(await gate(tok))) return { ok: false, played, error: 'cancelled' };
    let mv: Move;
    try {
      mv = temp.move(sans[i]);
    } catch {
      return { ok: false, played, error: `illegal move ${sans[i]}` };
    }
    animateMove(mv, temp);
    paint();
    played.push(mv.san);
    if (i < sans.length - 1) await sleep(ms);
  }
  if (tok !== token) return { ok: false, played, error: 'cancelled' };
  return { ok: true, played };
}

/** Freeze / resume a running playLine or goToPly animation (takes effect between moves). */
export function pauseAnimation(p: boolean): void {
  paused = !!p;
}

/** Leave preview/study and show the real game again. */
export function restore(): void {
  token++;
  const was = modeNow();
  preview = null;
  study = null;
  if (was !== 'game') {
    syncPieces(game);
    arrows = [];
    marks = [];
    paintMarks();
  }
  paint();
}

export function reset(): void {
  token++;
  preview = null;
  study = null;
  game = new Chess();
  selected = null;
  targets = [];
  arrows = [];
  marks = [];
  glow = [];
  syncPieces(game);
  paintMarks();
  paint();
}

export function setArrows(a: Arrow[]): void {
  arrows = a ?? [];
  paintArrows();
}

export function highlight(squares: string[]): void {
  glow = squares ?? [];
  paint();
}

/** Rich markers: coloured arrows + tinted squares with optional label badges. clear defaults to true. */
export function annotate(a: { arrows?: Arrow[]; squares?: SquareMark[]; clear?: boolean }): void {
  if (a?.clear !== false) { arrows = []; marks = []; }
  for (const ar of a?.arrows ?? []) if (ar) arrows.push({ from: String(ar.from).toLowerCase(), to: String(ar.to).toLowerCase(), color: ar.color });
  for (const m of a?.squares ?? []) if (m) marks.push({ square: String(m.square).toLowerCase(), color: m.color, label: m.label });
  paintMarks();
}

export function onUserMove(cb: (san: string, fen: string, mv: Move) => void): void {
  userCb = cb;
}

// ---------- study mode (famous games) ----------
/**
 * Validate a game from the start position and enter study mode at ply 0.
 * ok=true when study mode was entered; `error` is set if the list was truncated at an illegal move.
 */
export function loadGame(sans: string[], meta: GameMeta): { ok: boolean; plies: number; error?: string } {
  const ch = new Chess();
  const moves: Move[] = [];
  const fens = [ch.fen()];
  const clean: string[] = [];
  let error: string | undefined;
  for (const raw of sans ?? []) {
    const s = String(raw).trim().replace(/^\d+\.+/, '').trim();
    if (!s || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(s)) continue;
    try {
      const mv = ch.move(s);
      moves.push(mv);
      clean.push(mv.san);
      fens.push(ch.fen());
    } catch {
      error = `illegal move "${s}" at ply ${moves.length + 1}`;
      break;
    }
  }
  if (!moves.length) return { ok: false, plies: 0, error: error ?? 'no moves' };
  token++;
  if (drag) { drag.p.el.classList.remove('drag'); drag = null; }
  preview = null;
  selected = null;
  targets = [];
  study = { sans: clean, moves, fens, meta: meta ?? { title: 'Game' }, ply: 0, chess: new Chess(fens[0]) };
  syncPieces(study.chess);
  arrows = [];
  marks = [];
  paintMarks();
  paint();
  return error ? { ok: true, plies: moves.length, error: 'truncated: ' + error } : { ok: true, plies: moves.length };
}

function plyText(s: Study, ply: number): string {
  if (ply <= 0) return 'Start position';
  const mv = s.moves[ply - 1];
  return `${moveNo(ply)}.${mv.color === 'b' ? '..' : ''} ${mv.san}`;
}

/**
 * Go to ply n of the loaded game. Forward jumps of 1-8 plies animate move by move (default 1400 ms
 * per move) unless opts.animate is false; backward or far jumps are instant.
 */
export async function goToPly(
  n: number,
  opts: { animate?: boolean; msPerMove?: number } = {},
): Promise<{ ok: boolean; ply: number; fen: string; lastSan?: string; moveNumberText: string }> {
  const s = study;
  if (!s) return { ok: false, ply: 0, fen: getDisplayFen(), moveNumberText: '' };
  const tok = ++token;
  const target = Math.max(0, Math.min(s.sans.length, Math.round(Number(n)) || 0));
  const diff = target - s.ply;
  if (diff !== 0) clearMarks();
  const step = (p: number, anim: boolean) => {
    s.ply = p;
    s.chess = new Chess(s.fens[p]);
    if (anim) animateMove(s.moves[p - 1], s.chess); else syncPieces(s.chess);
    paint();
  };
  if ((opts.animate ?? true) && diff > 0 && diff <= 8) {
    const ms = opts.msPerMove ?? 1400;
    while (s.ply < target) {
      if (!(await gate(tok))) break;
      step(s.ply + 1, true);
      if (s.ply < target) await sleep(ms);
    }
  } else if (diff !== 0) {
    step(target, false);
  }
  return {
    ok: tok === token,
    ply: s.ply,
    fen: s.fens[s.ply],
    lastSan: s.ply > 0 ? s.moves[s.ply - 1].san : undefined,
    moveNumberText: plyText(s, s.ply),
  };
}

export function getStudy(): { active: boolean; ply: number; plies: number; sans: string[]; meta: any } {
  if (!study) return { active: false, ply: 0, plies: 0, sans: [], meta: null };
  return { active: true, ply: study.ply, plies: study.sans.length, sans: study.sans.slice(), meta: study.meta };
}
