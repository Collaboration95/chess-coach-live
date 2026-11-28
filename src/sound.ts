// Move sounds: CC0 Kenney "Impact Sounds" samples (see public/sounds/README.md), played via WebAudio buffers.
// The AudioContext is created lazily on the first user gesture.
export type MoveSound = 'move' | 'capture' | 'castle' | 'check' | 'illegal';

const KEY = 'cc-sound';
const BASE = (import.meta as any).env?.BASE_URL ?? '/';
const FILES: Record<string, string[]> = {
  move: ['move0', 'move1', 'move2'],
  capture: ['capture0', 'capture1'],
  castle: ['castle'],
  check: ['check'],
  illegal: ['illegal'],
};
// per-sound gain on top of the master level: subtle, never masks the coach's voice
const GAIN: Record<string, number> = { move: 0.9, capture: 0.95, castle: 0.85, check: 0.55, illegal: 0.3 };
const MASTER = 0.32;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let on = true;
const buffers = new Map<string, AudioBuffer>();
try { if (localStorage.getItem(KEY) === '0') on = false; } catch { /* ignore */ }

// debug counters for tests
const dbg = ((window as any).__sound = { calls: 0, last: '', kinds: [] as string[], played: 0 });

function ensure(): AudioContext | null {
  if (!ctx) {
    try {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = MASTER;
      master.connect(ctx.destination);
      for (const names of Object.values(FILES)) for (const n of names) void load(n);
    } catch { ctx = null; return null; }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

async function load(name: string): Promise<void> {
  if (!ctx || buffers.has(name)) return;
  try {
    const r = await fetch(`${BASE}sounds/${name}.wav`);
    buffers.set(name, await ctx.decodeAudioData(await r.arrayBuffer()));
  } catch { /* sound just stays silent */ }
}

/** Create/resume the audio context. Runs automatically on the first pointerdown/keydown anywhere. */
export function unlockAudio(): void { ensure(); }
for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, unlockAudio, { capture: true, passive: true });

export function isSoundOn(): boolean { return on; }
export function setSoundOn(v: boolean): void {
  on = v;
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* ignore */ }
  if (v) { ensure(); play('move'); }
}

function shot(kind: string, delay = 0, rate = 1): void {
  const c = ctx;
  const names = FILES[kind];
  const buf = buffers.get(names[Math.floor(Math.random() * names.length)]);
  if (!c || !master || !buf) return;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate * (0.97 + Math.random() * 0.06);
  const g = c.createGain();
  g.gain.value = GAIN[kind] ?? 1;
  src.connect(g).connect(master);
  src.start(c.currentTime + delay);
  dbg.played++;
}

export function play(kind: MoveSound): void {
  dbg.calls++; dbg.last = kind; dbg.kinds.push(kind);
  if (!on || !ensure()) return;
  switch (kind) {
    case 'move': shot('move'); break;
    case 'capture': shot('capture'); break;
    case 'castle': shot('castle'); shot('castle', 0.14, 0.9); break;
    case 'check': shot('move'); shot('check', 0.05); break;
    case 'illegal': shot('illegal'); break;
  }
}

/** Pick the sound for a chess.js move. */
export function playForMove(mv: { san: string; flags: string; captured?: string }): void {
  if (/[+#]/.test(mv.san)) play('check');
  else if (/[kq]/.test(mv.flags)) play('castle');
  else if (mv.captured) play('capture');
  else play('move');
}
