# Chess Coach Live (OpenAI · GPT Live)

- **One-liner:** a chess coach you talk to. Ask "what if knight c4?", Stockfish checks it, and the coach plays the line out on the board while it explains.
- **Moment:** cut in mid-explanation ("wait, why not take?") and it stops, re-runs the engine and answers the new question in under a second.
- **The one screen:** cosy meadow, in the Prompt Fu look (cream cards, Fredoka/Titan One, soft greens). Board takes the left 2/3; the right 1/3 is the coach (avatar + "GPT Live · 420 ms"), what it's referencing (engine lines, opening names) and the live two-way transcript as chat bubbles. One "Start" overlay, nothing else.
- **In:** voice in/out with `gpt-live-1` over WebRTC (barge-in). Tools: `analyze(move?)`, `show_line(moves[])`, `make_move(san)`, `reset_board()`. Stockfish WASM in a Web Worker, rules from chess.js. The user can also drag pieces. Optional: "teach me the Italian" walks through the opening using `show_line`.
- **Out:** menus, settings, accounts, game clock, playing a full game against the engine, PGN import, voices from other vendors.
- **Honesty rule:** every eval or best move the coach mentions comes from an `analyze` result; it only says a move was played after `make_move` returns ok.
- **Stack:** Vite + vanilla TS · chess.js · stockfish.js (worker) · Express on :5103 that only mints the ephemeral client secret (key read from `../../.env`).
- **Run:** `npm i && npm run dev` (Vite on :5103, `/token` proxied to Express) · **URL:** TBD (ChatGPT Sites front end + small token box)
