// SPDX-License-Identifier: Apache-2.0
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('public/app.mjs', import.meta.url))],
  bundle: true, write: false, format: 'iife', target: 'es2022', minify: true,
});
const css = await read('public/style.css');
const notices = await read('../NOTICE') + '\n' + await read('../LICENSE');
const html = (await read('public/index.html'))
  .replace('<html lang="en">', '<html lang="en" data-offline>')
  .replace('<link rel="stylesheet" href="./style.css">', () => '<style>' + css + '</style>')
  .replace('<script type="module" src="./app.mjs"></script>', () => '<script>' + outputFiles[0].text + '</script>')
  .replace('</body>', () => '<!--\n' + notices + '\n-->\n</body>');
const dest = new URL('../docs/wearable-stage.html', import.meta.url);
await mkdir(new URL('./', dest), { recursive: true });
await writeFile(dest, html);
console.log(dest.href);
