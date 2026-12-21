// SPDX-License-Identifier: Apache-2.0
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Session } from './public/session.mjs';
import { connectObs } from './obs.mjs';

const assets = new Map(['index.html', 'app.mjs', 'style.css', 'band.mjs', 'session.mjs', 'portable.mjs', 'scenes.json']
  .map(name => ['/' + name, new URL('./public/' + name, import.meta.url)]));
export const config = JSON.parse(readFileSync(assets.get('/scenes.json'), 'utf8'));
const types = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', json: 'application/json' };

async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('JSON required');
  let text = '';
  req.setEncoding('utf8');
  for await (const part of req) {
    text += part;
    if (text.length > 2048) throw new Error('Event too large');
  }
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected an object');
  return data;
}

// Only the host touches OBS or writes a take. The glasses receive a tiny snapshot.
// Keep the clock monotonic during a take, with a Unix epoch shared by local decoders.
const clock = () => Math.round(performance.timeOrigin + performance.now());
export function createBridge({ obs = null, status = () => 'Offline cuts', save = () => {}, now = clock } = {}) {
  const session = new Session(config);
  let saved, fileError = false;
  function persist(t) {
    if (session.running || session.run === 'idle' || session.run === saved) return;
    saved = session.run;
    obs?.cancelPending();
    try { save(session.take(t)); }
    catch { fileError = true; console.error('Could not save the take. Download it before restarting.'); }
  }
  function cut(id) {
    if (obs) obs.select(id).catch(error => {
      if (error.name !== 'AbortError') console.error('OBS switch failed. Local cuts are still available.');
    });
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'");
    const json = (value, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    const { host, origin } = req.headers;
    const port = server.address()?.port;
    if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(host) ||
        (origin && origin !== `http://${host}`)) return json({ error: 'Local requests only' }, 403);
    try {
      const url = new URL(req.url, 'http://' + host);
      const path = url.pathname === '/' ? '/index.html' : url.pathname;
      const post = req.method === 'POST';
      if (!post && req.method !== 'GET') return json({ error: 'Unsupported method' }, 405);
      if (!post && assets.has(path)) {
        const bytes = readFileSync(assets.get(path));
        res.writeHead(200, { 'Content-Type': types[path.split('.').pop()] + '; charset=utf-8' });
        return res.end(bytes);
      }
      const data = post ? await body(req) : null;
      const t = now();
      session.tick(t);
      persist(t);
      const state = () => ({ ...session.snapshot(t), output: status(), fileError });
      switch (req.method + ' ' + path) {
        case 'GET /v1/state': return json(state());
        case 'GET /v1/take': return json(session.take(t));
        case 'GET /v1/display':
          // Removing an adb reverse listener leaves existing streams alive.
          // Require a fresh loopback connection for every display heartbeat.
          res.setHeader('Connection', 'close');
          return json(session.display(t, url.searchParams.get('run'), url.searchParams.get('mode'), url.searchParams.get('trial')));
        case 'POST /v1/start':
          session.start(data, randomUUID(), t);
          fileError = false;
          if (session.scene === 'drums') cut('wide');
          return json(state());
        case 'POST /v1/stop':
          if (data.run !== session.run) return json({ error: 'Different take' }, 409);
          session.finish(t);
          persist(t);
          return json(state());
        case 'POST /v1/manual':
        case 'POST /v1/select': {
          const result = session.select(data, t, path === '/v1/manual');
          if (result.accepted && session.scene === 'drums') cut(result.id);
          return json({ ...result, state: state() });
        }
        default: return json({ error: 'Unknown route' }, 404);
      }
    } catch (err) {
      json({ error: err instanceof SyntaxError ? 'Invalid JSON' : err.message }, 400);
    }
  });
  server.on('listening', () => {
    const timer = setInterval(() => {
      const t = now();
      session.tick(t);
      persist(t);
    }, 100);
    timer.unref();
    server.once('close', () => {
      clearInterval(timer);
      const t = now();
      session.finish(t);
      persist(t);
    });
  });
  return server;
}

async function main() {
  const { values } = parseArgs({ options: {
    obs: { type: 'string' }, names: { type: 'string' }, takes: { type: 'string', default: 'takes' },
  } });
  const dir = resolve(values.takes);
  mkdirSync(dir, { recursive: true });
  let message = 'Offline cuts';
  const obs = values.obs === undefined ? null : await connectObs({
    mode: values.obs,
    names: values.names ? JSON.parse(readFileSync(values.names, 'utf8')) :
      Object.fromEntries(config.scenes.drums.actions.map(a => [a.id, a.label])),
    onStatus: text => { message = text; console.log(text); },
  });
  const server = createBridge({
    obs, status: () => message,
    save: take => {
      const name = join(dir, `${take.scene}-${take.startMs}-${take.run}.json`);
      writeFileSync(name, JSON.stringify(take, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      console.log('Saved', name);
    },
  });
  server.on('error', async err => {
    console.error(err.message);
    await obs?.close();
    process.exitCode = 1;
  });
  server.listen(18765, '127.0.0.1', () => console.log('Wearable Stage → http://127.0.0.1:18765'));
  function shutdown() {
    server.close();
    server.closeAllConnections();
    void obs?.close();
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}
