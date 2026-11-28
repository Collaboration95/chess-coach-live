// Browser helpers for the coach's server-backed tools (see server.js /api/research, /api/game).
// Never throw: on any failure resolve with { error } so the voice model can say so honestly.
const API_BASE: string = (import.meta as any).env?.VITE_API_BASE ?? '';

async function post(path: string, body: unknown, timeoutMs: number): Promise<any> {
  try {
    const r = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await r.text();
    try {
      return JSON.parse(text);
    } catch {
      return { error: `bad response (HTTP ${r.status}) from ${path}` };
    }
  } catch (e: any) {
    return { error: `request to ${path} failed: ${String(e?.message || e)}` };
  }
}

/** Web-search backed answer: { answer, sources: [{title,url}], ms } | { error } */
export async function research(question: string): Promise<any> {
  return post('/api/research', { question }, 30000);
}

/** Find the real moves of a game: { title, white, black, event, round, date, result, eco, opening, sans, source_url, method, ... } | { error } */
export async function findGame(args: { query: string; white?: string; black?: string; event?: string; round?: string; game?: string }): Promise<any> {
  return post('/api/game', args, 60000);
}
