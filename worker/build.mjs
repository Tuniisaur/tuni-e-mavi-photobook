import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const [page, worker, manifest] = await Promise.all([
  read('dist/index.html'), read('worker/index.mjs'), read('.openai/hosting.json')
]);
const output = new URL('dist/', root);
await mkdir(new URL('server/', output), { recursive: true });
await mkdir(new URL('.openai/', output), { recursive: true });
await writeFile(new URL('server/index.js', output), 'const page = ' + JSON.stringify(page) + ';\n' + worker);
await writeFile(new URL('.openai/hosting.json', output), manifest);
