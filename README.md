<img src="docs/images/demo.gif" alt="Chess Coach Live: ask a question out loud, the board plays the line" width="720">

# Chess Coach Live: talk to a chess coach

**AI Voice Hackathon · OpenAI track · Think out loud!**

Ask “what if I play knight c4?” out loud. **Stockfish checks it in the browser in about 0.7 seconds.** The coach plays the line on the board with arrows and marked squares while it explains the idea. Interrupt it mid-sentence and it pivots.

[**Try it ↗**](https://chess-coach-live.gpyes44.chatgpt.site) · [Backend](https://macbook-pro-7.tailca286e.ts.net:10000) · [**Slides ↗**](https://collaboration95.github.io/chess-coach-live/slides.html) · [**Repo ↗**](https://github.com/Collaboration95/chess-coach-live)

*The live demo uses a laptop-hosted backend that may go offline after the event. Run it locally below.*

## How to use

1. **Press Start, or just type.** The mic starts a voice session. A text box with suggestion chips starts one without it.
2. **Ask about any move.** “What if I play knight c3?” The coach checks it with Stockfish, then plays the line out on the board.
3. **Cut in.** Say “wait, why not take?” mid-sentence. It stops, re-checks and answers the new question.
4. **Load a real game.** The coach pulls it, you step through it. **M** turns the mic on and off (it starts off). **Space** pauses.

## Things to say

| Say | What happens |
| --- | --- |
| “What if I play knight c4?” | Stockfish analyses it, the coach plays the line with arrows |
| “What should I play here?” | Best moves from the engine, explained |
| “Show me game 3 of the World Championship” | Loads the real game from Lichess broadcasts, study mode on |
| “Show me the Opera Game” | A built-in classic, stepped through move by move |
| “What's happening in chess right now?” | OpenAI web search, then a short answer |
| “Switch to black and white” | Theme changes live: meadow, mono, night or wood |
| “Back to my game” | Leaves the preview and restores the board |

The mic starts off. Press **M** (or the mic button) to talk; press it again to stop listening.

| Meadow | Black and white | Study mode |
| --- | --- | --- |
| ![The board mid-explanation, with arrows and a Stockfish card](docs/images/hero.png) | ![The same screen in mono](docs/images/mono.png) | ![The Opera Game loaded with markers](docs/images/study.png) |

## Inside

**The browser does the work.** The board (chess.js) and Stockfish 19 lite (single-threaded WASM in a Web Worker) run in the page. Voice goes straight from the browser to OpenAI Realtime (`gpt-realtime-2.1`) over WebRTC. All voice in and out is OpenAI. The latency shows on screen.

**The voice model calls tools in the page.** `analyze_position`, `show_line`, `annotate_board`, `make_move`, `back_to_game`, `reset_board`, `set_theme`, `web_research`, `load_famous_game`, `go_to_move`. The board does what they say.

**The coach only says what it can back up.** Evals come from Stockfish. A move counts as played only after the board confirms it. Real-world facts come from the research tools. Games come from Lichess broadcasts or built-in classics, and every move is validated with chess.js.

**The server stays tiny.** Express mints the ephemeral OpenAI client secret and proxies web research (Responses API with web search) and game lookup. The API key never reaches the browser.

## Run locally

Requires **Node.js 20+** and an OpenAI API key.

```sh
gh repo clone Collaboration95/chess-coach-live
cd chess-coach-live
echo 'OPENAI_API_KEY=sk-...' > .env
npm i
npm run dev
```

Put `OPENAI_API_KEY=...` in a `.env` file next to `package.json`, then open **http://localhost:5103**.

To regenerate the README media with the dev server running: `npm i --no-save playwright-core && node scripts/capture.mjs` (needs Chrome and ffmpeg; it starts no paid session).

<details>
<summary><strong>Repository guide</strong></summary>

| Path | What's there |
| --- | --- |
| [`index.html`](index.html), [`src/style.css`](src/style.css) | The single screen and its four themes |
| [`src/main.ts`](src/main.ts) | Tool definitions and the glue between voice, engine and board |
| [`src/board.ts`](src/board.ts) | DOM and SVG board, line playback, arrows, study mode |
| [`src/engine.ts`](src/engine.ts) | Stockfish worker wrapper |
| [`src/live.ts`](src/live.ts) | OpenAI Realtime over WebRTC |
| [`src/ui.ts`](src/ui.ts) | Transcript, reference cards, status, latency, themes |
| [`src/research.ts`](src/research.ts) | Web research and famous-game lookup calls |
| [`server.js`](server.js) | Token minting, research and Lichess proxy |
| [`docs/slides.html`](docs/slides.html) | Seven-slide HTML deck |
| [`scripts/capture.mjs`](scripts/capture.mjs) | Scripted scene that records the GIF and screenshots |

**Slide controls:** arrow keys, swipe or the buttons. Press **F** for fullscreen.

</details>

---

Built at the AI Voice Hackathon, Singapore, 28 Nov 2026. UI style inspired by [Prompt Fu](https://github.com/Collaboration95/prompt-fu). Stockfish and chess.js do the chess; the coach only talks.
