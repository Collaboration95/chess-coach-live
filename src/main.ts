import {
  initBoard, getFen, getDisplayFen, getMode, tryMove, playLine, restore, reset, annotate, onUserMove,
  pauseAnimation, loadGame, goToPly, getStudy,
} from './board';
import * as ui from './ui';
import { initEngine, analyze, type Analysis } from './engine';
import { connect, type ToolDef } from './live';
import { research, findGame } from './research';
import { Chess, type Move } from 'chess.js';

initBoard(document.getElementById('board') as HTMLElement);
initEngine().catch((e) => ui.toast('Engine failed: ' + e.message));

let pendingReaction = false;
let live: Awaited<ReturnType<typeof connect>> | null = null;

const INSTRUCTIONS = `You are Coach, a warm, upbeat chess coach talking out loud with a learner. Speak English, short and friendly, like a real coach at the board. Two to four sentences per turn unless the learner asks for depth.

HARD RULES
- Never state an evaluation, a best move, or what a move leads to unless it came from analyze_position in this conversation. If you haven't analysed, call analyze_position first.
- Never state facts about real events, players or games unless they came from web_research or load_famous_game in this conversation. If a tool returns an error or a game from a different event/date than asked, say so honestly.
- Never say a move was played on the board unless make_move returned ok:true.
- Translate spoken moves into SAN yourself ("knight c4" -> "Nc4", "pawn takes d5" -> "exd5", "castle" -> "O-O").
- Evals are from White's point of view (+ good for White). Say them in plain words ("White is a bit better", "that loses a piece", "mate in 2"), not raw numbers, unless asked.
- The board is stable: never call reset_board unless the learner explicitly asks for a new game / reset. If interrupted, just answer the new question from where things are.

HOW TO COACH
- "What if I play X?" -> analyze_position({move: X}), then show_line with X followed by the engine's first line so the learner SEES it, and explain while it plays: what the move does, the opponent's best answer, and the one lesson. Use annotate_board to mark key squares (e.g. weak square red, target yellow) and plans (arrows).
- If X is a mistake, say so kindly and show the better move.
- Don't narrate filler before fast tools (no "let me think"). For web_research or load_famous_game (they take a few seconds), say ONE short line first like "Let me pull that up."
- To teach an opening, show_line from_start the main moves and name the ideas.
- Only call make_move when the learner asks to actually play a move on the board.
- When the learner moves a piece on the board themselves, you get a [board action] message. React in ONE short sentence (name the move naturally, e.g. "Knight to f3, a classic."). Only judge it good or bad after calling analyze_position.

FAMOUS / LIVE GAMES
- "What's happening in chess right now?" -> web_research.
- "Show me game 3 of Gukesh's match" -> if it's a current/live event, FIRST web_research to identify the exact event, opponent and year (it is late November 2026), THEN load_famous_game with both surnames, the event name with year, and the game/round number. It opens the game in study mode. Check the returned event/date; if it's not the one asked for, say so.
- Only describe pieces and squares from the 'position' field the tools return; don't guess where pieces stand.
- Teach it in layers: first the basics (who, event, result, the opening/system name and its core idea in plain words), then go deeper on request: step to key moments with go_to_move, mark the ideas with annotate_board, and use analyze_position on the shown position when you need a concrete eval.
- If the learner asks about the system's ideas, explain the typical plans, pawn structure and piece placement; show them with arrows and squares.

UI CHANGES
- The learner may ask for changes to the app's look (e.g. "make it black and white", "dark mode", "night theme", "wooden board", "back to the meadow"). Use set_theme (meadow, mono, night, wood), then confirm in one short phrase. Never claim the look changed unless set_theme returned ok:true.
- Some learners type instead of speaking; answer typed messages exactly like spoken ones.

If the learner says nothing yet, greet briefly and invite a question like "what if I play knight f3?" or "show me a famous game".`;

const arrowSchema = { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, color: { type: 'string', enum: ['green', 'red', 'yellow', 'blue', 'orange'] } }, required: ['from', 'to'] };
const tools: ToolDef[] = [
  {
    name: 'analyze_position',
    description: 'Run Stockfish on the position currently shown on the board (the game, or the famous game at its current move), or on the position after a hypothetical move (not played). Returns eval (White POV), best move and top lines in SAN.',
    parameters: { type: 'object', properties: { move: { type: 'string', description: 'Optional hypothetical move in SAN for the side to move, e.g. "Nc4".' } } },
  },
  {
    name: 'show_line',
    description: 'Animate a sequence of moves on the board as a preview (the real game is not changed). Call it while explaining. Moves are SAN from the current position (or from the start position if from_start).',
    parameters: { type: 'object', properties: { moves: { type: 'array', items: { type: 'string' } }, from_start: { type: 'boolean' } }, required: ['moves'] },
  },
  {
    name: 'annotate_board',
    description: 'Draw markers on the board: colored arrows (plans, threats, attacks) and colored squares with optional short labels (weak squares, outposts, targets). Replaces previous markers unless clear is false.',
    parameters: {
      type: 'object',
      properties: {
        arrows: { type: 'array', items: arrowSchema },
        squares: { type: 'array', items: { type: 'object', properties: { square: { type: 'string' }, color: { type: 'string', enum: ['green', 'red', 'yellow', 'blue', 'orange'] }, label: { type: 'string', description: 'max 6 chars, e.g. "weak", "!", "hole"' } }, required: ['square'] } },
        clear: { type: 'boolean' },
      },
    },
  },
  { name: 'make_move', description: "Actually play one move on the learner's real board (only when the learner asks to play it).", parameters: { type: 'object', properties: { move: { type: 'string' } }, required: ['move'] } },
  {
    name: 'set_theme',
    description: "Change the app's visual theme live, e.g. when the learner asks for a black-and-white / dark / wooden look.",
    parameters: { type: 'object', properties: { theme: { type: 'string', enum: ['meadow', 'mono', 'night', 'wood'], description: 'meadow = default cosy green; mono = black & white; night = dark navy night meadow; wood = classic wooden board' } }, required: ['theme'] },
  },
  { name: 'back_to_game', description: "Leave the preview / famous game and show the learner's own game again.", parameters: { type: 'object', properties: {} } },
  { name: 'reset_board', description: 'Start a new game. ONLY when the learner explicitly asks to reset.', parameters: { type: 'object', properties: {} } },
  {
    name: 'web_research',
    description: 'Search the web for live/current chess info: tournaments happening now, results, standings, player news, opening theory facts. Takes ~6 s.',
    parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
  },
  {
    name: 'load_famous_game',
    description: 'Find a real game (current broadcasts on Lichess, or classic famous games) and open it on the board in study mode at the start. Returns players, event, result, opening and the full move list.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'e.g. "Gukesh Sindarov world championship game 3" or "Opera Game"' },
        white: { type: 'string' }, black: { type: 'string' }, event: { type: 'string' }, round: { type: 'string' }, game: { type: 'string' },
      },
      required: ['query'],
    },
  },
  {
    name: 'go_to_move',
    description: 'In the loaded famous game, jump to the position after a given move (e.g. move 12, black). Animates short steps forward.',
    parameters: { type: 'object', properties: { move_number: { type: 'integer' }, side: { type: 'string', enum: ['white', 'black'] } }, required: ['move_number', 'side'] },
  },
];

function moveArrow(fen: string, san: string | null, color: string) {
  if (!san) return null;
  try { const m = new Chess(fen).move(san); return { from: m.from, to: m.to, color }; } catch { return null; }
}

function describe(fen: string) {
  const c = new Chess(fen);
  const names: Record<string, string> = { k: 'K', q: 'Q', r: 'R', b: 'B', n: 'N', p: 'P' };
  const w: string[] = [], b: string[] = [];
  for (const row of c.board()) for (const sq of row) if (sq) (sq.color === 'w' ? w : b).push((sq.type === 'p' ? '' : names[sq.type]) + sq.square);
  return `White: ${w.join(' ')}. Black: ${b.join(' ')}. ${c.turn() === 'w' ? 'White' : 'Black'} to move.`;
}

function numberedFrom(sans: string[], ply: number) {
  return sans.slice(ply, ply + 8).map((s, i) => { const p = ply + i; return p % 2 === 0 ? `${p / 2 + 1}. ${s}` : (i === 0 ? `${(p + 1) / 2}... ${s}` : s); }).join(' ');
}

function numbered(sans: string[]) {
  return sans.map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${s}` : s)).join(' ');
}

const handlers: Record<string, (a: any) => Promise<any>> = {
  async analyze_position({ move }: { move?: string }) {
    const fen = getDisplayFen();
    let a: Analysis;
    try {
      a = await analyze(fen, { moveSan: move || undefined, multipv: 3, movetimeMs: 700 });
    } catch (e: any) {
      return { error: e.message };
    }
    ui.showReference({
      kind: 'engine',
      title: a.moveSan ? `What if ${a.moveSan}?` : 'Best moves here',
      lines: a.lines.map((l, i) => ({ label: String(i + 1), sans: l.sans.slice(0, 6), eval: l.evalText })),
      note: a.gameOver ? `Game over: ${a.gameOver}` : `${a.sideToMove === 'w' ? 'White' : 'Black'} to move · Stockfish ${a.ms} ms`,
    } as any);
    const arrows: any[] = [];
    if (a.moveSan) { const ar = moveArrow(fen, a.moveSan, 'blue'); if (ar) arrows.push(ar); }
    const best = moveArrow(a.fen, a.bestSan, 'orange'); if (best) arrows.push(best);
    annotate({ arrows, clear: true });
    return {
      analysed: a.moveSan ? `position after hypothetical ${a.moveSan}` : `position shown on the board (${getMode()})`,
      side_to_move: a.sideToMove === 'w' ? 'White' : 'Black',
      eval_white_pov: a.evalText,
      best_move: a.bestSan,
      top_lines: a.lines.map((l) => ({ moves: l.sans.slice(0, 6).join(' '), eval: l.evalText })),
      game_over: a.gameOver ?? null,
      position: describe(fen),
    };
  },
  async show_line({ moves, from_start }: { moves: string[]; from_start?: boolean }) {
    const fromFen = from_start ? new Chess().fen() : getMode() === 'study' ? getDisplayFen() : getFen();
    const c = new Chess(fromFen);
    const ok: string[] = [];
    for (const m of moves) { try { ok.push(c.move(m).san); } catch { break; } }
    if (!ok.length) return { ok: false, error: `First move ${moves[0]} is illegal here.` };
    playLine(ok, { fromFen });
    return { ok: true, playing: ok, skipped_illegal: moves.slice(ok.length), note: 'Preview only; the real game is unchanged. It plays slowly, about 1.8 s per move.' };
  },
  async annotate_board(a: any) {
    annotate({ arrows: a.arrows ?? [], squares: a.squares ?? [], clear: a.clear ?? true });
    return { ok: true };
  },
  async make_move({ move }: { move: string }) {
    const r = tryMove(move);
    return r.ok ? { ok: true, played: r.san, fen: r.fen } : { ok: false, error: r.error ?? 'illegal move' };
  },
  async set_theme({ theme }: { theme: string }) {
    return ui.setTheme(theme) ? { ok: true, theme: ui.getTheme() } : { ok: false, error: 'unknown theme; use meadow, mono, night or wood' };
  },
  async back_to_game() { restore(); return { ok: true, fen: getFen() }; },
  async reset_board() { reset(); ui.clearReferences(); return { ok: true }; },
  async web_research({ question }: { question: string }) {
    const r = await research(question);
    if (r.error) return { error: r.error };
    ui.showReference({ kind: 'web', title: question.slice(0, 60), note: String(r.answer || '').slice(0, 260), links: (r.sources || []).slice(0, 4).map((s: any) => ({ label: s.title?.slice(0, 40) || 'source', url: s.url })) } as any);
    return { answer: r.answer, sources: (r.sources || []).slice(0, 4).map((s: any) => s.title) };
  },
  async load_famous_game(args: any) {
    const g = await findGame(args);
    if (g.error || !g.sans?.length) return { error: g.error || 'game not found' };
    const meta = { title: g.title || `${g.white} – ${g.black}`, white: g.white, black: g.black, event: g.event, result: g.result };
    const r = loadGame(g.sans, meta);
    if (!r.ok) return { error: r.error };
    ui.showReference({
      kind: 'game',
      title: `${g.white} – ${g.black} ${g.result ?? ''}`,
      note: [g.event, g.round && `round ${g.round}`, g.date, g.opening && `${g.eco ?? ''} ${g.opening}`].filter(Boolean).join(' · '),
      links: g.source_url ? [{ label: 'source', url: g.source_url }] : [],
    } as any);
    return {
      ok: true, white: g.white, black: g.black, event: g.event, round: g.round, date: g.date, result: g.result,
      eco: g.eco, opening: g.opening, total_moves: Math.ceil(r.plies / 2), moves: numbered(g.sans.slice(0, r.plies)),
      source: g.method, note: r.error ?? 'Game is open on the board at the start position. Use go_to_move to step through it.',
    };
  },
  async go_to_move({ move_number, side }: { move_number: number; side: 'white' | 'black' }) {
    if (!getStudy().active) return { error: 'No famous game is open. Use load_famous_game first.' };
    const ply = (move_number - 1) * 2 + (side === 'black' ? 2 : 1);
    const r = await goToPly(ply, { animate: true });
    return r.ok ? { ok: true, at: r.moveNumberText, position: describe(r.fen), next_moves: numberedFrom(getStudy().sans, ply).slice(0, 80) } : { ok: false, error: 'could not go there' };
  },
};

const PIECE_NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const PIECE_GLYPH: Record<string, [string, string]> = { p: ['♙', '♟'], n: ['♘', '♞'], b: ['♗', '♝'], r: ['♖', '♜'], q: ['♕', '♛'], k: ['♔', '♚'] };
const SIDE = { w: 'white', b: 'black' } as const;

function actionText(mv: Move): string {
  const me = SIDE[mv.color], opp = SIDE[mv.color === 'w' ? 'b' : 'w'];
  let t: string;
  if (mv.flags.includes('k')) t = `castled kingside (${mv.san})`;
  else if (mv.flags.includes('q')) t = `castled queenside (${mv.san})`;
  else {
    t = `moved my ${me} ${PIECE_NAME[mv.piece]} from ${mv.from} to ${mv.to} (${mv.san})`;
    if (mv.captured) t += `, capturing the ${opp} ${PIECE_NAME[mv.captured]} on ${mv.flags.includes('e') ? mv.to[0] + mv.from[1] : mv.to}`;
    if (mv.promotion) t += `, promoting to a ${PIECE_NAME[mv.promotion]}`;
  }
  if (mv.san.endsWith('#')) t += ' - that is checkmate';
  else if (mv.san.endsWith('+')) t += ' - that gives check';
  return t;
}

let pendingMoves: Move[] = [];
let boardDebounce: ReturnType<typeof setTimeout> | undefined;
let chipN = 0;

function flushBoardActions(): void {
  boardDebounce = undefined;
  const moves = pendingMoves;
  pendingMoves = [];
  if (!live || !moves.length) return;
  const fen = getFen();
  const g = new Chess(fen);
  const turn = g.turn() === 'w' ? 'White' : 'Black';
  const status = g.isCheckmate() ? ' Game over: checkmate.' : g.isStalemate() ? ' Game over: stalemate.' : g.isDraw() ? ' Game over: draw.' : ` ${turn} to move now.`;
  const what = moves.length === 1 ? `I ${actionText(moves[0])}.` : `I made ${moves.length} moves in a row: ${moves.map((m, i) => `${i + 1}) ${actionText(m)}`).join('; ')}.`;
  const text = `[board action] ${what}${status} Position: ${describe(fen).replace(/ (White|Black) to move\.$/, '')}`;
  live.send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
  (window as any).__boardActions = ((window as any).__boardActions ?? []).concat(text);
  // react only if the coach is idle; if it is speaking/thinking the item just joins the context (no interrupt)
  if (ui.getStatus() === 'listening') live.send({ type: 'response.create' });
  else pendingReaction = true; // react once the coach finishes its current turn
}

onUserMove((san, _fen, mv) => {
  ui.toast(`You played ${san}`);
  const glyph = PIECE_GLYPH[mv.piece][mv.color === 'w' ? 0 : 1];
  ui.upsertBubble(`board-${Date.now()}-${chipN++}`, 'user', /[kq]/.test(mv.flags) && mv.piece === 'k' ? `${glyph} ${mv.san}` : `${glyph} ${mv.from}→${mv.to}`, true);
  if (!live) return;
  pendingMoves.push(mv);
  clearTimeout(boardDebounce);
  boardDebounce = setTimeout(flushBoardActions, 1200);
});

ui.onPauseToggle((p) => {
  ui.setPaused(p);
  pauseAnimation(p);
  if (p) live?.pause(); else live?.resume();
});

ui.onMuteToggle((m) => live?.mute(m));

let typedN = 0;
function addTyped(text: string) {
  ui.dismissHint();
  ui.upsertBubble(`typed-${Date.now()}-${typedN++}`, 'user', text, true);
}

ui.onSend((text) => {
  if (!live) return;
  addTyped(text);
  if (ui.getStatus() === 'speaking') { live.send({ type: 'output_audio_buffer.clear' }); live.send({ type: 'response.cancel' }); }
  live.say(text);
});

ui.onStart(async ({ text }) => {
  ui.setStatus('connecting');
  ui.setMuted(true);
  if (text) addTyped(text); // text-start: connect muted, user can unmute any time
  try {
    live = await connect({
      instructions: INSTRUCTIONS,
      tools,
      handlers,
      startMuted: true,
      onTranscript: (id, role, text, final) => {
        if (!text.trim()) return;
        if (role === 'user') ui.dismissHint();
        ui.upsertBubble(id, role, text, final);
      },
      onState: (s) => {
        ui.setStatus(s);
        if (s === 'listening' && pendingReaction) { pendingReaction = false; setTimeout(() => live?.send({ type: 'response.create' }), 250); }
      },
      onLatency: (ms) => ui.setLatency(ms),
      onError: (m) => ui.toast(m),
      onToolCall: (name, args) => console.log('[tool]', name, args),
    });
    (window as any).__live = live;
    live.mute(ui.isMicMuted()); // honour a mute toggled while connecting
    if (text) live.say(text); else live.send({ type: 'response.create' });
  } catch (e: any) {
    ui.setStatus('idle');
    ui.toast('Could not connect: ' + e.message);
  }
});
