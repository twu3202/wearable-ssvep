// SPDX-License-Identifier: Apache-2.0

const endpoint = 'ws://127.0.0.1:4455';
const ids = ['hands', 'kick', 'wide', 'split'];

// An OBS call can stay pending after its socket closes. Cancel our wait on
// disconnect and bound each operation, including teardown.
async function bounded(label, run, signal, ms = 2500) {
  signal?.throwIfAborted();
  const { promise, reject } = Promise.withResolvers();
  const cancel = () => reject(signal.reason);
  signal?.addEventListener('abort', cancel);
  const timeout = new Error(`OBS ${label} timed out`);
  const timer = setTimeout(() => reject(timeout), ms);
  try {
    const result = await Promise.race([promise, run()]);
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    // Never forward raw client exceptions, which may contain connection data.
    if (error === timeout) throw error;
    throw new Error(`OBS ${label} failed`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/** One explicitly enabled OBS session. No reconnects or automatic retries. */
export async function connectObs({ mode = 'preview', names, onStatus = () => {}, client }) {
  if (mode !== 'preview' && mode !== 'program') throw new Error('Invalid OBS mode');
  const scenes = new Map(ids.map(id => [id, names?.[id]]));
  const values = [...scenes.values()];
  if (values.some(name => typeof name !== 'string' || !name.trim()) ||
      new Set(values).size !== ids.length) {
    throw new Error('OBS requires four distinct scene names');
  }
  const password = process.env.OBS_PASSWORD;
  if (!password) throw new Error('Set OBS_PASSWORD to enable OBS');
  if (!client) {
    const { default: OBSWebSocket } = await import('obs-websocket-js').catch(() => {
      throw new Error('Install OBS support with npm ci --include=optional in stage');
    });
    client = new OBSWebSocket();
  }

  const controller = new AbortController();
  const { signal } = controller;
  let closing;
  let active;
  let pending;

  function stop(error) {
    if (closing) return closing;
    client.off('ConnectionClosed', disconnected);
    client.off('ConnectionError', disconnected);
    controller.abort(error);
    pending?.reject(error);
    pending = undefined;
    closing = bounded('disconnect', () => client.disconnect(), undefined, 1000)
      .catch(err => onStatus(err.message));
    onStatus(error.message);
    return closing;
  }
  function disconnected(error) {
    // obs-websocket 5.x WebSocketCloseCode::AuthenticationFailed.
    const message = error?.code === 4009 ? 'Check OBS_PASSWORD' : 'OBS disconnected';
    void stop(new Error(message));
  }
  const call = (method, data) => bounded(method, () => client.call(method, data), signal);
  async function requireStudioMode() {
    const response = await call('GetStudioModeEnabled');
    if (response?.studioModeEnabled !== true) throw new Error('Enable OBS Studio Mode for preview');
  }

  client.on('ConnectionClosed', disconnected);
  client.on('ConnectionError', disconnected);
  try {
    await bounded('connection', () => client.connect(endpoint, password, {
      rpcVersion: 1, eventSubscriptions: 0,
    }), signal, 5000);
    const list = await call('GetSceneList');
    const available = new Set(Array.isArray(list?.scenes) ? list.scenes.map(scene => scene?.sceneName) : []);
    const missing = values.filter(name => !available.has(name));
    if (missing.length) throw new Error(`Missing OBS scenes: ${missing.join(', ')}`);
    if (mode === 'preview') await requireStudioMode();
    signal.throwIfAborted();
    onStatus(`OBS ${mode} ready`);
  } catch (error) {
    await stop(error);
    throw error;
  }

  async function send(job) {
    active = job;
    try {
      if (mode === 'preview') await requireStudioMode();
      if (job.cancelled) return;
      const method = mode === 'program' ? 'SetCurrentProgramScene' : 'SetCurrentPreviewScene';
      const sceneName = scenes.get(job.id);
      job.sent = true;
      await call(method, { sceneName });
      signal.throwIfAborted();
      onStatus(`OBS accepted ${mode}: ${sceneName}`);
      job.resolve();
    } catch (error) {
      job.reject(error);
      void stop(error);
    } finally {
      active = undefined;
      if (pending) {
        const next = pending;
        pending = undefined;
        void send(next);
      }
    }
  }

  // End a take without disconnecting. An OBS write already sent cannot be
  // recalled. A preview still waiting for its Studio Mode check can be dropped.
  function cancelPending() {
    const error = new DOMException('OBS selection cancelled', 'AbortError');
    pending?.reject(error);
    pending = undefined;
    if (active && !active.sent) {
      active.cancelled = true;
      active.reject(error);
    }
  }

  // Coalesce duplicates and hold only the latest unsent selection. A dropped
  // selection must never look like an acknowledged switch to the caller.
  function select(id) {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (!scenes.has(id)) return Promise.reject(new Error('Unknown OBS target'));
    if (pending?.id === id) return pending.promise;
    if (pending) {
      pending.reject(new DOMException('OBS selection superseded', 'AbortError'));
      pending = undefined;
    }
    if (active?.id === id && !active.cancelled) return active.promise;
    const job = { id, ...Promise.withResolvers() };
    if (active) pending = job;
    else void send(job);
    return job.promise;
  }

  return { select, cancelPending, close: () => stop(new Error('OBS closed')) };
}
