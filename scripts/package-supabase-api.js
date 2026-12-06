import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const worker = 'supabase/functions/burnrate-api';
const runtime = process.argv[3] ?? 'burnrate-api';
if (!['burnrate-api', 'burnrate-web-api'].includes(runtime)) throw new Error('Unknown BurnRate Edge function.');
const path = 'supabase/functions/' + runtime;
const target = resolve(process.argv[2] ?? 'supabase-edge-build', path);
const { dependencies } = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const packages = ['csv-parse', 'exceljs', 'express', 'mingo', 'mongoose', 'pdfkit', 'pg', 'razorpay'];
const imports = Object.fromEntries(packages.map((key) => [key, `npm:${key}@${dependencies[key]}`]));
imports['csv-parse/sync'] = imports['csv-parse'] + '/sync';

await mkdir(target, { recursive: true });
await cp(resolve(root, path, 'index.ts'), resolve(target, 'index.ts'));
for (const file of ['compat.ts', 'deno.lock']) {
  await cp(resolve(root, worker, file), resolve(target, file));
}
for (const part of ['backend/src', 'shared']) {
  await cp(resolve(root, part), resolve(target, 'source', part), { recursive: true });
}
await writeFile(resolve(target, 'deno.json'), JSON.stringify({ imports }, null, 2) + '\n');
const fontFile = resolve(root, 'backend/assets/fonts/NotoSansDevanagari-Regular.ttf');
const font = gzipSync(await readFile(fontFile)).toString('base64');
await writeFile(resolve(target, 'report-font.js'), `export default '${font}';\n`);
await cp(resolve(root, 'backend/assets/fonts/NotoSansDevanagari-OFL.txt'), resolve(target, 'report-font-license.txt'));
