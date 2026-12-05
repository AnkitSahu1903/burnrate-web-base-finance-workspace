import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const path = 'supabase/functions/burnrate-api';
const target = resolve(process.argv[2] ?? 'supabase-edge-build', path);
const { dependencies } = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const packages = ['csv-parse', 'exceljs', 'express', 'mingo', 'mongoose', 'pdfkit', 'pg', 'razorpay'];
const imports = Object.fromEntries(packages.map((key) => [key, `npm:${key}@${dependencies[key]}`]));
imports['csv-parse/sync'] = imports['csv-parse'] + '/sync';

await mkdir(target, { recursive: true });
for (const file of ['index.ts', 'compat.ts', 'deno.lock']) {
  await cp(resolve(root, path, file), resolve(target, file));
}
for (const part of ['backend/src', 'shared']) {
  await cp(resolve(root, part), resolve(target, 'source', part), { recursive: true });
}
await writeFile(resolve(target, 'deno.json'), JSON.stringify({ imports }, null, 2) + '\n');
const fontFile = resolve(root, 'backend/assets/fonts/NotoSansDevanagari-Regular.ttf');
const font = gzipSync(await readFile(fontFile)).toString('base64');
await writeFile(resolve(target, 'report-font.js'), `export default '${font}';\n`);
await cp(resolve(root, 'backend/assets/fonts/NotoSansDevanagari-OFL.txt'), resolve(target, 'report-font-license.txt'));
