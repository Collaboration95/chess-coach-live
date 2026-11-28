# ChatGPT Sites deployment

The Sites Worker serves the Vite frontend and its Stockfish JavaScript and WASM.
The browser uses same-origin `GET /token`, `POST /api/research`, and
`POST /api/game`. The Worker forwards those requests to the existing Tailscale
Funnel backend using the Sites runtime variable `BACKEND_URL`. Set it to the
backend's HTTPS origin, including its port, before deploying. The proxy allows
45 seconds for each request and disables response caching. The browser uses the
short-lived token to connect directly to OpenAI Realtime.

Run `npm ci` and `npm run build:site` from the app root. The build embeds the
frontend assets in `dist/server/index.js` and copies the hosting manifest
into `dist/.openai/`. Reuse the project ID in `.openai/hosting.json`, push
the exact source revision to the Site source repository, and save and deploy
the packaged Worker. Keep the existing public link access for the demo.
