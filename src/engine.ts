import { Chess } from 'chess.js';

export type Score = { cp?: number; mate?: number }; // White POV
export type Line = { sans: string[]; score: Score; evalText: string };
export type Analysis = {
  fen: string;
  moveSan?: string;
  bestSan: string | null;
  score: Score;
  evalText: string;
  lines: Line[];
  sideToMove: 'w' | 'b';
  gameOver?: string;
  ms: number;
};

let worker: Worker | null = null;
let ready: Promise<void> | null = null;

type Job = {
  fen: string;
  multipv: number;
  infos: Map<number, { score: Score; pv: string[] }>; // side-to-move POV
  done: (bestUci: string | null, aborted: boolean) => void;
};
let job: Job | null = null;

export function evalText(s: Score): string {
  if (s.mate !== undefined) return s.mate === 0 ? 'M0' : s.mate > 0 ? `M${s.mate}` : `-M${-s.mate}`;
  const v = (s.cp ?? 0) / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}

function onMsg(e: MessageEvent) {
  const line = typeof e.data === 'string' ? e.data : String(e.data);
  if (!job) return;
  if (line.startsWith('info ') && line.includes(' pv ') && line.includes(' score ')) {
    const mpv = Number(/ multipv (\d+)/.exec(line)?.[1] ?? 1);
    const m = / score (cp|mate) (-?\d+)/.exec(line);
    if (!m) return;
    const pv = line.split(' pv ')[1].trim().split(/\s+/);
    const score: Score = m[1] === 'cp' ? { cp: +m[2] } : { mate: +m[2] };
    job.infos.set(mpv, { score, pv });
  } else if (line.startsWith('bestmove')) {
    const bm = line.split(/\s+/)[1];
    const j = job;
    job = null;
    j.done(bm && bm !== '(none)' ? bm : null, false);
  }
}

function waitFor(pred: (l: string) => boolean, ms = 15000): Promise<void> {
  return new Promise((res, rej) => {
    const t = setTimeout(() => { worker?.removeEventListener('message', h); rej(new Error('engine boot timeout')); }, ms);
    const h = (e: MessageEvent) => {
      if (pred(String(e.data))) { clearTimeout(t); worker!.removeEventListener('message', h); res(); }
    };
    worker!.addEventListener('message', h);
  });
}

export function initEngine(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    worker = new Worker('/stockfish/stockfish-19-lite-single.js');
    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', (e) => console.error('stockfish worker error', e.message));
    const uciok = waitFor((l) => l.trim() === 'uciok');
    worker.postMessage('uci');
    await uciok;
    worker.postMessage('setoption name Hash value 32');
    const rdy = waitFor((l) => l.trim() === 'readyok');
    worker.postMessage('isready');
    await rdy;
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

function whiteScore(s: Score, stm: 'w' | 'b'): Score {
  const k = stm === 'w' ? 1 : -1;
  return s.mate !== undefined ? { mate: s.mate * k } : { cp: (s.cp ?? 0) * k };
}

function pvToSans(fen: string, pv: string[], max = 8): string[] {
  const c = new Chess(fen);
  const out: string[] = [];
  for (const u of pv.slice(0, max)) {
    try {
      const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      out.push(m.san);
    } catch { break; }
  }
  return out;
}

export async function analyze(
  fen: string,
  opts: { moveSan?: string; multipv?: number; movetimeMs?: number } = {},
): Promise<Analysis> {
  const t0 = performance.now();
  const multipv = opts.multipv ?? 3;
  const movetime = opts.movetimeMs ?? 700;
  const chess = new Chess(fen);
  let moveSan: string | undefined;
  if (opts.moveSan) {
    const raw = opts.moveSan.trim();
    let mv;
    try {
      mv = /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(raw)
        ? chess.move({ from: raw.slice(0, 2).toLowerCase(), to: raw.slice(2, 4).toLowerCase(), promotion: raw[4]?.toLowerCase() })
        : chess.move(raw);
    } catch { mv = null; }
    if (!mv) {
      const legal = new Chess(fen).moves().slice(0, 20).join(', ');
      throw new Error(`Illegal move ${raw} in this position. Legal: ${legal}`);
    }
    moveSan = mv.san;
  }
  const afterFen = chess.fen();
  const stm = chess.turn();
  const base = { fen: afterFen, moveSan, sideToMove: stm };

  if (chess.isGameOver()) {
    const gameOver = chess.isCheckmate() ? 'checkmate' : chess.isStalemate() ? 'stalemate' : 'draw';
    const score: Score = gameOver === 'checkmate' ? { mate: 0 } : { cp: 0 };
    return { ...base, bestSan: null, score, evalText: gameOver === 'checkmate' ? (stm === 'w' ? '-M0' : 'M0') : '0.00', lines: [], gameOver, ms: Math.round(performance.now() - t0) };
  }

  await initEngine();

  // supersede any running search
  if (job) {
    const old = job;
    job = null;
    old.done(null, true);
    worker!.postMessage('stop');
    // the old search will emit a stale 'bestmove'; swallow it before starting new one
    await new Promise<void>((res) => {
      const t = setTimeout(() => { worker!.removeEventListener('message', h); res(); }, 500);
      const h = (e: MessageEvent) => {
        if (String(e.data).startsWith('bestmove')) { clearTimeout(t); worker!.removeEventListener('message', h); res(); }
      };
      worker!.addEventListener('message', h);
    });
  }

  const mine: Job = {
    fen: afterFen, multipv, infos: new Map(),
    done: () => {},
  };
  const result = await new Promise<string | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (job === mine) { job = null; worker!.postMessage('stop'); }
      reject(new Error('engine timeout'));
    }, movetime + 3000);
    mine.done = (best, aborted) => {
      clearTimeout(timer);
      if (aborted) reject(new Error('analysis superseded by a newer request'));
      else resolve(best);
    };
    job = mine;
    worker!.postMessage(`setoption name MultiPV value ${multipv}`);
    worker!.postMessage(`position fen ${afterFen}`);
    worker!.postMessage(`go movetime ${movetime}`);
  });

  const ordered = [...mine.infos.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  const lines: Line[] = ordered.map((v) => {
    const sc = whiteScore(v.score, stm);
    return { sans: pvToSans(afterFen, v.pv), score: sc, evalText: evalText(sc) };
  });
  const top = lines[0];
  const bestSan = result ? (pvToSans(afterFen, [result], 1)[0] ?? null) : null;
  const score = top?.score ?? { cp: 0 };
  return { ...base, bestSan, score, evalText: evalText(score), lines, ms: Math.round(performance.now() - t0) };
}

export async function compareMoves(fen: string, sans: string[]): Promise<{ san: string; evalText: string; score: Score }[]> {
  const out: { san: string; evalText: string; score: Score }[] = [];
  for (const s of sans) {
    try {
      const a = await analyze(fen, { moveSan: s, multipv: 1, movetimeMs: 400 });
      out.push({ san: a.moveSan ?? s, evalText: a.evalText, score: a.score });
    } catch (e) {
      out.push({ san: s, evalText: 'illegal', score: {} });
    }
  }
  return out;
}
