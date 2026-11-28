import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5113);
// NOTE: gpt-live-1 / gpt-live-1.1 mint fine but /v1/realtime/calls rejects them ("not supported in realtime mode"):
// they use a separate Live API (POST /v1/live/sessions, server-proxied SDP, delegation-based, no function tools). So use gpt-realtime-2.1.
const MODELS = (process.env.REALTIME_MODEL ? [process.env.REALTIME_MODEL] : ['gpt-realtime-2.1', 'gpt-realtime-2.1-mini']);
const VOICE = process.env.REALTIME_VOICE || 'marin';

const app = express();

app.use('/token', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'content-type');
  res.set('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

async function mint(model) {
  const r = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expires_after: { anchor: 'created_at', seconds: 600 },
      session: {
        type: 'realtime',
        model,
        output_modalities: ['audio'],
        audio: {
          input: {
            transcription: { model: 'gpt-live-transcribe' },
            turn_detection: { type: 'semantic_vad', eagerness: 'auto', create_response: true, interrupt_response: true },
          },
          output: { voice: VOICE },
        },
      },
    }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`mint ${model} -> HTTP ${r.status}: ${text.slice(0, 300).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***')}`);
  const j = JSON.parse(text);
  return { value: j.value, expires_at: j.expires_at, model };
}

app.get('/token', async (_req, res) => {
  if (!process.env.OPENAI_API_KEY) return res.status(500).json({ error: 'OPENAI_API_KEY not set on server' });
  let lastErr;
  for (const m of MODELS) {
    try {
      return res.json(await mint(m));
    } catch (e) {
      lastErr = e;
      console.error(String(e.message));
    }
  }
  res.status(502).json({ error: String(lastErr?.message || lastErr) });
});


// ---------------------------------------------------------------------------
// Server-backed tools for the voice coach: /api/research and /api/game
// ---------------------------------------------------------------------------
const RESEARCH_MODELS = (process.env.RESEARCH_MODEL ? [process.env.RESEARCH_MODEL] : ['gpt-5.5', 'gpt-5.4-mini']);
const LICHESS = 'https://lichess.org';

app.use('/api', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'content-type');
  res.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use('/api', express.json({ limit: '100kb' }));

// --- Responses API + web_search -------------------------------------------
async function webSearchAsk(instructions, input, { timeoutMs = 25000 } = {}) {
  let lastErr;
  for (const model of RESEARCH_MODELS) {
    try {
      const r = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          instructions,
          input,
          tools: [{ type: 'web_search', search_context_size: 'low' }],
          reasoning: { effort: 'low' },
          include: ['web_search_call.action.sources'],
        }),
      });
      const text = await r.text();
      if (!r.ok) throw new Error(`${model} HTTP ${r.status}: ${text.slice(0, 200).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***')}`);
      const j = JSON.parse(text);
      let out = '';
      const sources = [];
      const seen = new Set();
      const fallbackSrc = [];
      for (const o of j.output || []) {
        if (o.type === 'web_search_call') {
          for (const x of o.action?.sources || []) if (x.url) fallbackSrc.push({ title: x.title || x.url, url: x.url.replace(/[?&]utm_source=openai/, '') });
        }
        if (o.type !== 'message') continue;
        for (const c of o.content || []) {
          if (c.type !== 'output_text') continue;
          out += c.text;
          for (const a of c.annotations || []) {
            if (a.type === 'url_citation' && a.url) {
              const url = a.url.replace(/[?&]utm_source=openai/, '');
              if (!seen.has(url)) { seen.add(url); sources.push({ title: a.title || url, url }); }
            }
          }
        }
      }
      if (!sources.length) for (const x of fallbackSrc.slice(0, 6)) if (!seen.has(x.url)) { seen.add(x.url); sources.push(x); }
      return { text: out, sources, model };
    } catch (e) {
      lastErr = e;
      console.error('[web]', String(e.message));
    }
  }
  throw lastErr;
}

const RESEARCH_INSTR =
  'You are the research desk for a voice chess coach. It is late November 2026 (today is 2026-11-28). ' +
  'Search the web and answer concisely and factually in at most 120 words, in plain spoken prose (no markdown, no bullet lists, no URLs in the text). ' +
  'Include player names, event, round/game numbers, results and openings whenever relevant. If sources disagree or you cannot confirm something, say so briefly.';

app.post('/api/research', async (req, res) => {
  const t0 = Date.now();
  try {
    const question = String(req.body?.question || '').trim();
    if (!question) return res.json({ error: 'missing question' });
    if (!process.env.OPENAI_API_KEY) return res.json({ error: 'OPENAI_API_KEY not set on server' });
    const { text, sources, model } = await webSearchAsk(RESEARCH_INSTR, question);
    const answer = text.replace(/\s*\(\[[^\]]*\]\([^)]*\)\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*/g, '').trim();
    res.json({ answer, sources, model, ms: Date.now() - t0 });
  } catch (e) {
    res.json({ error: `research failed: ${String(e.message || e).slice(0, 200)}`, ms: Date.now() - t0 });
  }
});

// --- PGN parsing ------------------------------------------------------------
function stripMovetext(mt) {
  let s = mt.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ').replace(/^%[^\n]*/gm, ' ');
  for (let i = 0; i < 12 && /\(/.test(s); i++) s = s.replace(/\([^()]*\)/g, ' ');
  s = s.replace(/\$\d+/g, ' ').replace(/\[%[^\]]*\]/g, ' ').replace(/\d+\s*\.(\s*\.\.)?/g, ' ').replace(/\.\.\./g, ' ');
  return s.split(/\s+/).filter(Boolean)
    .filter((t) => !/^(1-0|0-1|1\/2-1\/2|\*|½-½)$/.test(t))
    .map((t) => t.replace(/[!?]+$/, '').replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O'))
    .filter(Boolean);
}

// Replay tokens with chess.js; stop at the first illegal move.
function validateMoves(tokens, fen) {
  const chess = fen ? new Chess(fen) : new Chess();
  let valid = 0;
  for (const tok of tokens) {
    try { chess.move(tok); valid++; } catch { break; }
  }
  return { sans: chess.history(), valid, declared: tokens.length };
}

function parsePgnGames(text) {
  const games = [];
  for (const chunk of text.split(/\n\s*\n(?=\[Event )/)) {
    if (!chunk.includes('[')) continue;
    const h = {};
    for (const m of chunk.matchAll(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm)) h[m[1]] = m[2];
    const mt = chunk.replace(/^\[.*\]\s*$/gm, '').trim();
    games.push({ h, mt });
  }
  return games;
}

function cleanName(n) { return String(n || '').replace(/\s+/g, ' ').trim(); }
function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }


function buildGameJson(h, sans, extra) {
  return {
    title: `${cleanName(h.White)} vs ${cleanName(h.Black)}${h.Event ? ` - ${h.BroadcastName || h.Event}` : ''}${h.Round ? ` (round ${h.Round})` : ''}`,
    white: cleanName(h.White), black: cleanName(h.Black),
    event: h.BroadcastName || h.Event || '', round: h.Round || '', date: (h.Date || h.UTCDate || '').replace(/\./g, '-'),
    result: h.Result || '*', eco: h.ECO || '', opening: h.Opening || '',
    sans, plies: sans.length,
    ...extra,
  };
}

// --- Lichess broadcasts -------------------------------------------------------
const lcache = new Map();
async function lichessGet(pathOrUrl, { json = false, timeoutMs = 9000 } = {}) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : LICHESS + pathOrUrl;
  const hit = lcache.get(url);
  if (hit && Date.now() - hit.t < 30000) return hit.v;
  const r = await fetch(url, { headers: { Accept: json ? 'application/json' : 'application/x-chess-pgn', 'User-Agent': 'chess-coach-hackathon' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`lichess ${r.status} ${url}`);
  const ct = r.headers.get('content-type') || '';
  if (!json && ct.includes('text/html')) throw new Error(`lichess returned html for ${url}`);
  const v = json ? await r.json() : await r.text();
  lcache.set(url, { t: Date.now(), v });
  return v;
}

const STOP = new Set(('game games round rounds chess vs versus against the and between from play played show me please analyze analyse analysis ' +
  'latest last recent current today yesterday tonight move moves pgn board load find get match one first second third fourth fifth sixth seventh eighth ninth tenth ' +
  'what who whose which where when how did does was were his her their with for you can could would that this these those into onto about game\'s').split(/\s+/));
const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12 };

function parseQuery(a) {
  const q = ` ${String(a.query || '')} `.toLowerCase();
  let round = a.round != null && a.round !== '' ? String(a.round).match(/\d+/)?.[0] : undefined;
  let game = a.game != null && a.game !== '' ? String(a.game).match(/\d+/)?.[0] : undefined;
  if (!game) game = q.match(/\bgame\s*(?:no\.?\s*|number\s*|#)?(\d+)/)?.[1] || q.match(/\b(\d+)(?:st|nd|rd|th)\s+game\b/)?.[1];
  if (!round) round = q.match(/\bround\s*(?:no\.?\s*|number\s*|#)?(\d+)/)?.[1] || q.match(/\b(\d+)(?:st|nd|rd|th)\s+round\b/)?.[1];
  for (const [w, n] of Object.entries(ORD)) {
    if (!game && new RegExp(`\\b${w}\\s+game\\b`).test(q)) game = String(n);
    if (!round && new RegExp(`\\b${w}\\s+round\\b`).test(q)) round = String(n);
  }
  const year = q.match(/\b(19\d\d|20\d\d)\b/)?.[1];
  const stripped = q.replace(/\bgame\s*(?:no\.?\s*|number\s*|#)?\d+/g, ' ').replace(/\bround\s*(?:no\.?\s*|number\s*|#)?\d+/g, ' ').replace(/\b\d+(?:st|nd|rd|th)\b/g, ' ');
  const tokens = norm(stripped).split(' ').filter((t) => t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t));
  const players = [a.white, a.black].filter(Boolean).flatMap((n) => norm(n).split(' ').filter((t) => t.length >= 2));
  return { year, round, game, tokens: [...new Set(tokens)], white: a.white && norm(a.white), black: a.black && norm(a.black), event: a.event && norm(a.event), players };
}

function nameHas(name, tok) { return norm(name).split(' ').some((w) => w === tok || (tok.length >= 4 && w.startsWith(tok)) || (w.length >= 4 && tok.startsWith(w))); }

function roundNums(roundTag) {
  const m = String(roundTag || '').match(/^(\d+)(?:\.(\d+))?/);
  return m ? { r: m[1], b: m[2] } : {};
}

function scoreGame(g, p, tourName) {
  const { h } = g;
  const wn = norm(h.White), bn = norm(h.Black);
  let s = 0;
  if (p.white) { if (p.white.split(' ').some((t) => t.length >= 2 && nameHas(wn, t)) || nameHas(bn, p.white.split(' ')[0])) s += 6; else return -1; }
  if (p.black) { if (p.black.split(' ').some((t) => t.length >= 2 && nameHas(bn, t)) || nameHas(wn, p.black.split(' ')[0])) s += 6; else return -1; }
  const evn = norm(`${h.BroadcastName || ''} ${h.Event || ''} ${tourName || ''}`);
  let hitPlayers = 0, hitEvent = 0;
  for (const t of p.tokens) {
    if (nameHas(wn, t) || nameHas(bn, t)) hitPlayers++;
    else if (evn.split(' ').some((w) => w === t || (t.length >= 4 && w.startsWith(t)))) hitEvent++;
  }
  if (p.event) for (const t of p.event.split(' ').filter((x) => x.length >= 3)) if (evn.includes(t)) hitEvent++;
  s += 5 * hitPlayers + 2 * hitEvent;
  const rn = roundNums(h.Round);
  if (p.year) { const y = String(h.Date || h.UTCDate || '').slice(0, 4); if (y && y !== p.year) return -1; }
  const want = p.round || p.game;
  if (want) {
    if (rn.r === want) s += 6; else return -1; // never silently return a different round/game number
    if (p.round && p.game) { if (rn.b === p.game) s += 3; else return -1; }
  }
  if (p.tokens.length && hitPlayers + hitEvent === 0 && !p.event) return -1;
  if (h.Result && h.Result !== '*') s += 1;
  return s;
}

async function lichessFind(p, t0) {
  const queries = [...new Set([p.event, p.tokens.join(' '), ...p.tokens, ...p.players].filter(Boolean))].slice(0, 5);
  const searches = await Promise.allSettled([
    ...queries.map((q) => lichessGet(`/api/broadcast/search?q=${encodeURIComponent(q)}`, { json: true })),
    lichessGet('/api/broadcast/top', { json: true }),
  ]);
  const tours = new Map();
  for (const s of searches) {
    if (s.status !== 'fulfilled') continue;
    const v = s.value;
    const arr = v.currentPageResults || [...(v.active || []), ...(v.upcoming || []), ...((v.past && v.past.currentPageResults) || [])];
    for (const it of arr) if (it?.tour?.id && !tours.has(it.tour.id)) tours.set(it.tour.id, it.tour);
  }
  // rank tours by token overlap with name/players info
  const words = new Set([...p.tokens, ...(p.event ? p.event.split(' ').filter((x) => x.length >= 3) : [])]);
  const ranked = [...tours.values()].map((t, i) => {
    const hay = norm(`${t.name} ${t.info?.players || ''}`);
    let h = 0; for (const w of words) if (hay.includes(w)) h++;
    return { t, h, i };
  }).filter((x) => x.h > 0 || !words.size).sort((a, b) => b.h - a.h || (b.t.createdAt || 0) - (a.t.createdAt || 0) || a.i - b.i).slice(0, 4);
  if (!ranked.length) return { notes: 'no matching broadcast tournament' };

  const details = await Promise.allSettled(ranked.map((x) => lichessGet(`/api/broadcast/${x.t.id}`, { json: true })));
  const want = p.round || p.game;
  const now = Date.now();
  const jobs = [];
  details.forEach((d, i) => {
    if (d.status !== 'fulfilled') return;
    const tour = d.value.tour || ranked[i].t;
    let rounds = (d.value.rounds || []).filter((r) => r.finished || r.ongoing || (r.startsAt && r.startsAt <= now + 3600e3));
    if (want) {
      const m = rounds.filter((r) => new RegExp(`(^|\\D)${want}(\\D|$)`).test(r.name));
      rounds = m.length ? m : rounds.slice(-1).filter(() => false);
    } else rounds = rounds.slice(-3);
    for (const r of rounds.slice(-6)) jobs.push({ tour, round: r });
  });
  if (!jobs.length) return { notes: 'no matching round in the broadcast' };
  const pgns = await Promise.allSettled(jobs.map((j) => lichessGet(`/api/broadcast/round/${j.round.id}.pgn`, { timeoutMs: 12000 })));
  let best = null;
  pgns.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    for (const g of parsePgnGames(r.value)) {
      if (!stripMovetext(g.mt).length) continue; // not started yet
      const s = scoreGame(g, p, jobs[i].tour.name);
      if (s < 0) continue;
      const when = `${g.h.UTCDate || g.h.Date || ''} ${g.h.UTCTime || ''}`;
      if (!best || s > best.s || (s === best.s && when > best.when)) best = { s, g, when, job: jobs[i] };
    }
  });
  if (!best) return { notes: `searched ${jobs.length} round(s) of ${ranked.map((x) => x.t.name).join(' | ')}; no matching game` };
  const { g, job } = best;
  const v = validateMoves(stripMovetext(g.mt), g.h.FEN && g.h.SetUp === '1' ? g.h.FEN : undefined);
  if (!v.sans.length) return { notes: 'game found but has no moves yet' };
  return {
    game: buildGameJson(g.h, v.sans, {
      source_url: g.h.GameURL || g.h.BroadcastURL || job.round.url || job.tour.url,
      method: 'lichess-broadcast', broadcast: job.tour.name, round_name: job.round.name,
      ongoing: !g.h.Result || g.h.Result === '*', validated_plies: v.valid, declared_plies: v.declared,
    }),
  };
}

// --- Famous games table (all verified by chess.js at startup) ---------------------
const FAMOUS = [
  { keys: [/opera game/, /morphy.*(brunswick|isouard)/, /(brunswick|isouard).*morphy/, /\bmorphy\b/], title: 'The Opera Game', white: 'Paul Morphy', black: 'Duke of Brunswick & Count Isouard', event: 'Paris Opera House (casual)', date: '1858', result: '1-0', eco: 'C41', opening: 'Philidor Defense',
    pgn: '1.e4 e5 2.Nf3 d6 3.d4 Bg4 4.dxe5 Bxf3 5.Qxf3 dxe5 6.Bc4 Nf6 7.Qb3 Qe7 8.Nc3 c6 9.Bg5 b5 10.Nxb5 cxb5 11.Bxb5+ Nbd7 12.O-O-O Rd8 13.Rxd7 Rxd7 14.Rd1 Qe6 15.Bxd7+ Nxd7 16.Qb8+ Nxb8 17.Rd8#' },
  { keys: [/immortal game/, /anderssen.*kieseritzky/, /kieseritzky/], title: 'The Immortal Game', white: 'Adolf Anderssen', black: 'Lionel Kieseritzky', event: 'London (casual)', date: '1851', result: '1-0', eco: 'C33', opening: "King's Gambit Accepted, Bishop's Gambit",
    pgn: '1.e4 e5 2.f4 exf4 3.Bc4 Qh4+ 4.Kf1 b5 5.Bxb5 Nf6 6.Nf3 Qh6 7.d3 Nh5 8.Nh4 Qg5 9.Nf5 c6 10.g4 Nf6 11.Rg1 cxb5 12.h4 Qg6 13.h5 Qg5 14.Qf3 Ng8 15.Bxf4 Qf6 16.Nc3 Bc5 17.Nd5 Qxb2 18.Bd6 Bxg1 19.e5 Qxa1+ 20.Ke2 Na6 21.Nxg7+ Kd8 22.Qf6+ Nxf6 23.Be7#' },
  { keys: [/evergreen/, /anderssen.*dufresne/, /dufresne/], title: 'The Evergreen Game', white: 'Adolf Anderssen', black: 'Jean Dufresne', event: 'Berlin (casual)', date: '1852', result: '1-0', eco: 'C52', opening: 'Evans Gambit',
    pgn: '1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.b4 Bxb4 5.c3 Ba5 6.d4 exd4 7.O-O d3 8.Qb3 Qf6 9.e5 Qg6 10.Re1 Nge7 11.Ba3 b5 12.Qxb5 Rb8 13.Qa4 Bb6 14.Nbd2 Bb7 15.Ne4 Qf5 16.Bxd3 Qh5 17.Nf6+ gxf6 18.exf6 Rg8 19.Rad1 Qxf3 20.Rxe7+ Nxe7 21.Qxd7+ Kxd7 22.Bf5+ Ke8 23.Bd7+ Kf8 24.Bxe7#' },
  { keys: [/deep blue/, /kasparov.*(ibm|blue)/, /(ibm|blue).*kasparov/], title: 'Deep Blue vs Kasparov, 1997 match, game 6', white: 'Deep Blue', black: 'Garry Kasparov', event: 'IBM Man-Machine match, New York', round: '6', date: '1997-05-11', result: '1-0', eco: 'B17', opening: 'Caro-Kann Defense, Karpov Variation',
    pgn: '1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nd7 5.Ng5 Ngf6 6.Bd3 e6 7.N1f3 h6 8.Nxe6 Qe7 9.O-O fxe6 10.Bg6+ Kd8 11.Bf4 b5 12.a4 Bb7 13.Re1 Nd5 14.Bg3 Kc8 15.axb5 cxb5 16.Qd3 Bc6 17.Bf5 exf5 18.Rxe7 Bxe7 19.c4' },
  { keys: [/fischer.*spassky/, /spassky.*fischer/, /match of the century/, /reykjavik.*1972/, /1972.*(world|match|reykjavik)/], title: 'Fischer vs Spassky, 1972 World Championship, game 6', white: 'Bobby Fischer', black: 'Boris Spassky', event: 'World Championship match, Reykjavik', round: '6', date: '1972-07-23', result: '1-0', eco: 'D59', opening: "Queen's Gambit Declined, Tartakower",
    pgn: '1.c4 e6 2.Nf3 d5 3.d4 Nf6 4.Nc3 Be7 5.Bg5 O-O 6.e3 h6 7.Bh4 b6 8.cxd5 Nxd5 9.Bxe7 Qxe7 10.Nxd5 exd5 11.Rc1 Be6 12.Qa4 c5 13.Qa3 Rc8 14.Bb5 a6 15.dxc5 bxc5 16.O-O Ra7 17.Be2 Nd7 18.Nd4 Qf8 19.Nxe6 fxe6 20.e4 d4 21.f4 Qe7 22.e5 Rb8 23.Bc4 Kh8 24.Qh3 Nf8 25.b3 a5 26.f5 exf5 27.Rxf5 Nh7 28.Rcf1 Qd8 29.Qg3 Re7 30.h4 Rbb7 31.e6 Rbc7 32.Qe5 Qe8 33.a4 Qd8 34.R1f2 Qe8 35.R2f3 Qd8 36.Bd3 Qe8 37.Qe4 Nf6 38.Rxf6 gxf6 39.Rxf6 Kg8 40.Bc4 Kh8 41.Qf4' },
  { keys: [/game of the century/, /byrne.*fischer/, /fischer.*byrne/, /donald byrne/], title: 'Byrne vs Fischer, "The Game of the Century"', white: 'Donald Byrne', black: 'Bobby Fischer', event: 'Rosenwald Memorial, New York', date: '1956-10-17', result: '0-1', eco: 'D92', opening: 'Grunfeld Defense',
    pgn: '1.Nf3 Nf6 2.c4 g6 3.Nc3 Bg7 4.d4 O-O 5.Bf4 d5 6.Qb3 dxc4 7.Qxc4 c6 8.e4 Nbd7 9.Rd1 Nb6 10.Qc5 Bg4 11.Bg5 Na4 12.Qa3 Nxc3 13.bxc3 Nxe4 14.Bxe7 Qb6 15.Bc4 Nxc3 16.Bc5 Rfe8+ 17.Kf1 Be6 18.Bxb6 Bxc4+ 19.Kg1 Ne2+ 20.Kf1 Nxd4+ 21.Kg1 Ne2+ 22.Kf1 Nc3+ 23.Kg1 axb6 24.Qb4 Ra4 25.Qxb6 Nxd1 26.h3 Rxa2 27.Kh2 Nxf2 28.Re1 Rxe1 29.Qd8+ Bf8 30.Nxe1 Bd5 31.Nf3 Ne4 32.Qb8 b5 33.h4 h5 34.Ne5 Kg7 35.Kg1 Bc5+ 36.Kf1 Ng3+ 37.Ke1 Bb4+ 38.Kd1 Bb3+ 39.Kc1 Ne2+ 40.Kb1 Nc3+ 41.Kc1 Rc2#' },
];
for (const f of FAMOUS) {
  const v = validateMoves(stripMovetext(f.pgn));
  if (v.valid !== v.declared) console.error(`[famous] ILLEGAL in "${f.title}" after ply ${v.valid}/${v.declared}`);
  f.sans = v.sans;
}

function famousFind(a) {
  const q = norm(`${a.query || ''} ${a.white || ''} ${a.black || ''} ${a.event || ''}`);
  const hits = FAMOUS.filter((f) => f.keys.some((k) => k.test(q)));
  if (!hits.length) return null;
  let f = hits[0];
  // Fischer-Spassky: only game 6 is stored; refuse other game numbers honestly
  const gn = parseQuery(a).game;
  if (f.round && gn && gn !== f.round) return null;
  return { title: f.title, white: f.white, black: f.black, event: f.event, round: f.round || '', date: f.date, result: f.result, eco: f.eco, opening: f.opening, sans: f.sans, plies: f.sans.length,
    source_url: 'https://en.wikipedia.org/wiki/List_of_chess_games', method: 'builtin-famous', validated_plies: f.sans.length };
}

// --- Web fallback (Responses API + web_search, validated with chess.js) ----------------
const GAME_INSTR =
  'You find the actual move list of a real chess game using web search. It is late November 2026. ' +
  'Reply with ONE strict JSON object and nothing else (no markdown fences): ' +
  '{"white":"","black":"","event":"","round":"","date":"YYYY-MM-DD","result":"1-0|0-1|1/2-1/2|*","eco":"","opening":"","pgn":"full movetext in SAN, e.g. 1. e4 e5 2. Nf3 ...","source_url":""}. ' +
  'Copy the moves from a real source (chessgames.com, lichess, chess.com, FIDE, Wikipedia); never invent or guess moves. If you cannot find the real game, reply {"error":"not found"}.';

async function webFindGame(a) {
  const desc = [a.query, a.white && `White: ${a.white}`, a.black && `Black: ${a.black}`, a.event && `Event: ${a.event}`, a.round && `Round: ${a.round}`, a.game && `Game: ${a.game}`].filter(Boolean).join('; ');
  const { text, sources } = await webSearchAsk(GAME_INSTR, desc, { timeoutMs: 40000 });
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return { notes: 'web search returned no JSON' };
  let j; try { j = JSON.parse(m[0]); } catch { return { notes: 'web search returned malformed JSON' }; }
  if (j.error || !j.pgn) return { notes: `web: ${j.error || 'no pgn'}` };
  const v = validateMoves(stripMovetext(String(j.pgn)));
  if (v.valid < 6) return { notes: `web moves failed validation (${v.valid}/${v.declared} legal plies)` };
  const h = { White: j.white, Black: j.black, Event: j.event, Round: j.round, Date: String(j.date || '').replace(/-/g, '.'), Result: j.result, ECO: j.eco, Opening: j.opening };
  return { game: buildGameJson(h, v.sans, { source_url: j.source_url || sources[0]?.url || '', method: 'web', validated_plies: v.valid, declared_plies: v.declared, truncated: v.valid < v.declared, sources }) };
}

app.post('/api/game', async (req, res) => {
  const t0 = Date.now();
  const a = req.body || {};
  const done = (o) => res.json({ ...o, ms: Date.now() - t0 });
  try {
    if (!String(a.query || a.white || a.black || a.event || '').trim()) return done({ error: 'missing query' });
    const fam = famousFind(a);
    if (fam) return done(fam);
    const p = parseQuery(a);
    const notes = [];
    try {
      const r = await lichessFind(p, t0);
      if (r.game) return done(r.game);
      notes.push(`lichess: ${r.notes}`);
    } catch (e) { notes.push(`lichess error: ${String(e.message).slice(0, 120)}`); }
    if (process.env.OPENAI_API_KEY) {
      try {
        const r = await webFindGame(a);
        if (r.game) return done(r.game);
        notes.push(r.notes);
      } catch (e) { notes.push(`web error: ${String(e.message).slice(0, 120)}`); }
    }
    return done({ error: `Could not find a verified game for "${a.query || ''}". ${notes.join(' | ')}` });
  } catch (e) {
    return done({ error: `game lookup failed: ${String(e.message || e).slice(0, 200)}` });
  }
});

const dist = path.join(__dirname, 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
}

app.listen(PORT, () => console.log(`token server on :${PORT} (models: ${MODELS.join(' > ')}, voice ${VOICE}, key ${process.env.OPENAI_API_KEY ? 'loaded' : 'MISSING'})`));
