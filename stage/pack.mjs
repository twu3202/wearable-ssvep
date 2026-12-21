// SPDX-License-Identifier: Apache-2.0
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const notices = await read('../NOTICE') + '\n' + await read('../LICENSE');
async function pack(page, entry, style, name) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('public/' + entry, import.meta.url))],
    bundle: true, write: false, format: 'iife', target: 'es2022', minify: true,
  });
  const css = await read('public/' + style);
  const html = (await read('public/' + page))
    .replace('<html lang="en">', '<html lang="en" data-offline>')
    .replace('<link rel="stylesheet" href="./' + style + '">', () => '<style>' + css + '</style>')
    .replace('<script type="module" src="./' + entry + '"></script>', () => '<script>' + outputFiles[0].text + '</script>')
    .replace('</body>', () => '<!--\n' + notices + '\n-->\n</body>');
  const dest = new URL('../docs/' + name, import.meta.url);
  await mkdir(new URL('./', dest), { recursive: true });
  await writeFile(dest, html);
  console.log(dest.href);
}
await pack('index.html','app.mjs','style.css','wearable-stage.html');
await pack('jam.html','jam-ui.mjs','jam.css','jam.html');
