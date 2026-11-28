import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = new URL('../dist/', import.meta.url);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};
const assets = [];

for (const file of (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name))
  .sort()) {
  const path = '/' + relative(fileURLToPath(dist), file).split('/').map(encodeURIComponent).join('/');
  const type = contentTypes[extname(path)] ?? 'application/octet-stream';
  assets.push([path, [type, (await readFile(file)).toString('base64')]]);
}

const worker = await readFile(new URL('./worker.js', import.meta.url), 'utf8');
await mkdir(new URL('server/', dist), { recursive: true });
await mkdir(new URL('.openai/', dist), { recursive: true });
await writeFile(new URL('server/index.js', dist), `const assets = new Map(${JSON.stringify(assets)});\n${worker}`);
await copyFile(new URL('../.openai/hosting.json', import.meta.url), new URL('.openai/hosting.json', dist));
