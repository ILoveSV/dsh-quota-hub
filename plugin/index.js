// 宿主半（Node，跑在 DSH 进程内）：并发拉取各家权益额度 → 归一化 → 快照落盘 → 同源路由。
// 为什么走宿主半：GUI 同源页面 CSP 为 connect-src 'self'，渲染层直连外域必被拦；密钥也不该进浏览器。
// 插件不写 profile 的 cordis.patch.yml / package.json；只写自己的快照文件。
import { listDefinitions, queryProvider } from './lib/providers.js';
import { readPairKeys, readSnapshot, redact, resolveKey, snapshotPath, writeSnapshot } from './lib/util.js';

export const name = '@local/quota-hub';
export const inject = [];

const ROUTE = '/quota';
const LEGACY_ROUTE = '/magicube';
const DEFAULT_TTL_MS = 120000;
const DEFAULT_REFRESH_MS = 300000;
const DEFAULT_TIMEOUT_MS = 10000;
const MIN_SPACING_MS = 8000;

function num(v, fallback) {
  return typeof v === 'number' && isFinite(v) && v > 0 ? v : fallback;
}

function counts(providers) {
  const out = { total: providers.length, ok: 0, nokey: 0, noapi: 0, error: 0, unknown: 0 };
  for (const p of providers) out[p.status] = (out[p.status] || 0) + 1;
  return out;
}

function mergeStale(prev, next) {
  if (next.status === 'ok' || !prev || prev.status !== 'ok') return next;
  return Object.assign({}, next, {
    stale: true,
    prevText: prev.text,
    prevValue: prev.value,
    prevSub: prev.sub || '',
    prevAt: prev.at || '',
  });
}

export function apply(ctx, config) {
  const cfg = config || {};
  const ttlMs = num(cfg.ttlMs, DEFAULT_TTL_MS);
  const refreshMs = num(cfg.refreshMs, DEFAULT_REFRESH_MS);
  const timeoutMs = num(cfg.timeoutMs, DEFAULT_TIMEOUT_MS);
  const file = snapshotPath(cfg);

  const boot = readSnapshot(file);
  const state = {
    providers: Array.isArray(boot && boot.providers) ? boot.providers : [],
    at: boot && boot.at ? Date.parse(boot.at) || 0 : 0,
    lastRunAt: 0,
    running: null,
    error: '',
  };

  let pairCache = null;
  const env = {
    config: cfg,
    timeoutMs,
    fetchImpl: typeof cfg.fetch === 'function' ? cfg.fetch : undefined,
    keyCache: new Map(),
    keyFor(id) {
      const defs = env.defs || [];
      const def = defs.find((d) => d.id === id) || {};
      if (env.keyCache.has(id)) return env.keyCache.get(id);
      const value = resolveKey(id, def.env && def.env.indexOf('/') === -1 ? def.env : (def.envName || (String(id).toUpperCase() + '_API_KEY')), cfg);
      env.keyCache.set(id, value);
      return value;
    },
    pair() {
      if (!pairCache) pairCache = readPairKeys(cfg);
      return pairCache;
    },
    defs: [],
  };

  async function runRefresh() {
    const defs = listDefinitions(cfg);
    env.defs = defs;
    env.keyCache = new Map();
    const results = await Promise.all(defs.map(async (def) => {
      const out = await queryProvider(def, env);
      const prev = state.providers.find((p) => p && p.id === def.id);
      return mergeStale(prev, out);
    }));
    state.providers = results;
    state.at = Date.now();
    state.error = '';
    writeSnapshot(file, { version: 1, at: new Date(state.at).toISOString(), providers: results, counts: counts(results) });
    return results;
  }

  function refresh(force) {
    if (state.running) return state.running;
    const now = Date.now();
    const freshData = state.at && now - state.at < ttlMs;
    if (!force && freshData) return Promise.resolve(state.providers);
    if (!force && state.lastRunAt && now - state.lastRunAt < MIN_SPACING_MS) return Promise.resolve(state.providers);
    state.lastRunAt = now;
    state.running = runRefresh()
      .catch((e) => {
        state.error = redact((e && e.message) || e);
        return state.providers;
      })
      .then((r) => {
        state.running = null;
        return r;
      });
    return state.running;
  }

  function summary() {
    return {
      ok: true,
      plugin: '@local/quota-hub',
      at: new Date(state.at || Date.now()).toISOString(),
      stale: !state.at || Date.now() - state.at > ttlMs,
      snapshot: Boolean(boot && boot.providers),
      snapshotFile: file,
      counts: counts(state.providers),
      error: state.error,
      providers: state.providers,
    };
  }

  function sendJson(res, status, payload) {
    try {
      res.writeHead(status, {
        'cache-control': 'no-store',
        'content-type': 'application/json; charset=utf-8',
      });
      res.end(JSON.stringify(payload));
    } catch { /* socket gone */ }
  }

  function makeHandler() {
    return async function handle(request, response) {
      const rawUrl = String((request && request.url) || '');
      const pathname = rawUrl.split('?')[0].replace(/\/+$/, '') || '/';
      const method = String((request && request.method) || 'GET').toUpperCase();

      if (method === 'OPTIONS') {
        response.writeHead(204, { 'cache-control': 'no-store' });
        return response.end();
      }
      if (method !== 'GET' && method !== 'HEAD') {
        response.writeHead(405, { allow: 'GET, HEAD', 'cache-control': 'no-store' });
        return response.end();
      }

      const params = new URL(rawUrl || '/', 'http://127.0.0.1').searchParams;
      const force = params.get('fresh') === '1' || pathname === ROUTE + '/refresh';

      if (pathname === ROUTE + '/summary' || pathname === ROUTE + '/refresh' || pathname === ROUTE) {
        if (!state.providers.length) await refresh(true);
        else if (force) void refresh(true);
        else if (Date.now() - state.at > ttlMs) void refresh(true);
        return sendJson(response, 200, summary());
      }

      if (pathname === ROUTE + '/health') {
        return sendJson(response, 200, { ok: true, plugin: '@local/quota-hub', providers: state.providers.length, at: summary().at });
      }

      // 兼容旧路由：/magicube/balance -> modelscope
      if (pathname === LEGACY_ROUTE + '/balance') {
        if (!state.providers.length) await refresh(true);
        else if (force || Date.now() - state.at > ttlMs) void refresh(true);
        const ms = state.providers.find((p) => p.id === 'modelscope') || {};
        const legacy = {
          ok: ms.status === 'ok',
          status: ms.status || 'unknown',
          balance: typeof ms.value === 'number' ? ms.value : null,
          error: ms.error || (ms.status === 'nokey' ? 'no ModelScope api key' : ''),
          http: ms.http || 0,
          cached: !force,
          at: ms.at || summary().at,
        };
        return sendJson(response, legacy.ok ? 200 : 502, legacy);
      }

      return sendJson(response, 404, { ok: false, error: 'not found', routes: [ROUTE + '/summary', ROUTE + '/refresh', ROUTE + '/health', LEGACY_ROUTE + '/balance'] });
    };
  }

  ctx.inject(['webServer'], (host) => host.effect(() => {
    const webServer = host.webServer;
    if (!webServer || typeof webServer.register !== 'function') {
      console.warn('[quota-hub] webServer 服务不可用，额度路由未挂载');
      return;
    }
    const offs = [];
    const handler = makeHandler();
    for (const prefix of [ROUTE, LEGACY_ROUTE]) {
      try {
        offs.push(webServer.register({ kind: 'prefix', path: prefix, handler }));
      } catch (e) {
        console.warn('[quota-hub] 路由挂载失败 ' + prefix + ':', redact((e && e.message) || e));
      }
    }

    let interval = null;
    const kick = setTimeout(() => { void refresh(true); }, 2500);
    interval = setInterval(() => { void refresh(true); }, refreshMs);
    if (typeof interval.unref === 'function') interval.unref();

    return () => {
      clearTimeout(kick);
      if (interval) clearInterval(interval);
      for (const off of offs) {
        try { if (typeof off === 'function') off(); } catch { /* ignore */ }
      }
    };
  }, 'quota-hub.host'));
}
