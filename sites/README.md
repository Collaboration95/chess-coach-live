# ChatGPT Sites deployment

The Site serves the Vite frontend, including the Stockfish worker and WASM in
`dist/stockfish/`. Voice sessions, research, and game lookup use the existing
Tailscale Funnel backend. The browser receives short-lived Realtime client
secrets from `/token`.

Run `npm ci` and `npm run build:site` from the app root. The build script
sets the public backend URLs. Reuse the Site project in
`.openai/hosting.json`, push the exact source revision to the Site source
repository, and save and deploy a version with the packaged `dist/` directory.
For the hackathon demo, the Site uses public link access.
