# Build plan (Sonnet 5.5 high subagents, one slice each, all inside apps/openai/)

Shared contract (fixed now so the slices don't wait on each other):
- `src/board.ts`: `initBoard(el)`, `getFen()`, `tryMove(san|{from,to}) → {ok, san, fen}`, `playLine(sans[], {fromFen?, msPerMove}) → Promise`, `setArrows([{from,to}])`, `restore()`, `reset()`, `onUserMove(cb)`.
- `src/engine.ts`: `analyze(fen, {moveSan?, multipv=3, movetimeMs=600}) → {evalCp|mate, bestSan, lines:[{sans[], evalCp|mate}], fenAfter}`.
- `src/live.ts`: `connect({tools, instructions, onTranscript, onLatency, onState}) → {stop, sendEvent}`. `tools` is a map of name → async handler returning JSON.

1. **Board + one screen** (`index.html`, `src/board.ts`, `src/style.css`): chess.js plus a hand-rolled SVG/CSS board (no framework), drag-to-move, animated `playLine`, arrows, the Start overlay, transcript panel, latency badge. Look: Prompt Fu (github.com/Collaboration95/prompt-fu) made meadowy: cream #fff8ec cards, ink #2b2350, mint/orange/pink/lav accents, Fredoka + Titan One, chunky rounded buttons with a bottom shadow, grass/flower/bush background drawn in CSS/SVG. Board 2/3 left, coach panel 1/3 right.
2. **Engine** (`src/engine.ts`, `public/stockfish*`): stockfish.js WASM worker, UCI multipv, SAN conversion through chess.js, hypothetical-move support, ~600 ms budget, plus a test page or console check.
3. **GPT Live loop + token server** (`server.js`, `src/live.ts`, `vite.config.ts`, `package.json`): check the current OpenAI docs for gpt-live-1 client secrets and WebRTC SDP exchange first. Mic in, audio out, data-channel tool calls (`response.function_call_arguments.done` → handler → `function_call_output` + `response.create`), barge-in, and latency measured from end of user speech to first audio.
4. **Integration (me, the orchestrator):** `src/main.ts` wires tools to board + engine, writes the coach system prompt (explain only the engine output, short sentences, play the line with `show_line` while talking), runs an end-to-end voice test and rehearses the demo script.
5. **Later (after 19:45):** deploy (ChatGPT Sites bundle + token endpoint, falling back to an iframe).

Timeline: slices 1–3 run in parallel 18:55–19:20 · integration 19:20–19:45 · polish/deploy 19:45–20:00 · freeze 20:00.
