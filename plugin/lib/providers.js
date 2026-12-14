// Provider 注册表：每一路只做“取数 + 归一化”，失败互相隔离，由 index.js 并发调度。
// 归一化结构：{ id, label, unit, kind, status, text, value, sub, items[], error, http, note, at }
// status: ok | nokey | noapi | error | unknown —— 查不到就返回 noapi/nokey，绝不用估算值填。
import { pickPath, num, firstNumber, fmtTokens, redact } from './util.js';
import { tokenhubFreeTrialPackageList } from './tc3.js';

async function httpJson(url, init, fetchImpl) {
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!doFetch) throw new Error('no fetch in host runtime');
  const res = await doFetch(url, init);
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { res, json, text };
}

function withTimeout(init, timeoutMs) {
  const out = Object.assign({}, init);
  if (timeoutMs && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) out.signal = AbortSignal.timeout(timeoutMs);
  return out;
}

function base(def) {
  return {
    id: def.id,
    label: def.label,
    unit: def.unit || '',
    kind: def.kind || 'balance',
    note: def.note || '',
    items: [],
  };
}

function noKey(def) {
  return Object.assign(base(def), { status: 'nokey', text: '—', sub: '未配置密钥：' + (def.env || def.id) });
}

function failure(def, err, http) {
  return Object.assign(base(def), { status: 'error', text: '—', error: redact((err && err.message) || err || 'unknown'), http: http || 0 });
}

const DEFINITIONS = [
  {
    id: 'modelscope',
    label: '魔搭 ModelScope',
    unit: '魔粒',
    env: 'MODELSCOPE_API_KEY',
    url: 'https://modelscope.cn/openapi/v1/magicubes/balance',
    paths: ['data.available_balance', 'data.availableBalance', 'data.balance', 'available_balance', 'balance'],
    note: '登录 +200 · 绑定阿里云 +50/日 · 收藏点赞 +2(≤10/日) · 发布 AIGC +10',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek 官方',
    unit: 'currency',
    env: 'DEEPSEEK_API_KEY',
    url: 'https://api.deepseek.com/user/balance',
    paths: ['balance_infos.0.total_balance'],
    note: '按量付费余额',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    unit: 'USD',
    env: 'OPENROUTER_API_KEY',
    url: 'https://openrouter.ai/api/v1/auth/key',
    paths: ['data.limit_remaining'],
    note: 'Key 级额度（limit / usage）',
  },
  {
    id: 'tokenhub',
    label: '腾讯云 TokenHub',
    unit: 'token',
    kind: 'packages',
    env: 'TENCENTCLOUD_SECRET_ID/TENCENTCLOUD_SECRET_KEY',
    note: '免费体验包：每模型 100 万 token，有效期 365 天（CAM 只读接口 DescribeFreeTrialPackageList）',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    unit: 'CNY',
    kind: 'noapi',
    env: 'SILICONFLOW_API_KEY',
    note: '官方 GET /v1/user/info 已于 2026-08-14 下线，暂无替代 API；余额只在 cloud.siliconflow.cn 控制台可见',
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    unit: 'CNY',
    kind: 'noapi',
    env: 'ZHIPU_API_KEY',
    note: '无公开的 API-Key 额度接口（实测 /api/biz/v1/* 返回接口不存在，/api/monitor/usage/quota/limit 需 Coding Plan）',
  },
  {
    id: 'qianfan',
    label: '百度千帆',
    unit: 'CNY',
    kind: 'noapi',
    env: 'QIANFAN_API_KEY',
    note: '余额属控制台 AK/SK OpenAPI，未内置签名；可在配置 custom 里自行接入',
  },
];

function customDefinitions(config) {
  const list = config && Array.isArray(config.custom) ? config.custom : [];
  return list.filter((c) => c && c.id && c.url).map((c) => Object.assign({}, c, {
    custom: true,
    kind: c.kind || 'balance',
    label: c.label || c.id,
    paths: Array.isArray(c.paths) ? c.paths : ['data.value', 'data.balance', 'balance', 'quota'],
    note: c.note || '自定义通道',
  }));
}

export function providerIds(config) {
  return DEFINITIONS.concat(customDefinitions(config)).map((d) => d.id);
}

export function listDefinitions(config) {
  const disabled = new Set((config && Array.isArray(config.disabled) ? config.disabled : []).map(String));
  const only = config && Array.isArray(config.enabled) && config.enabled.length
    ? new Set(config.enabled.map(String)) : null;
  return DEFINITIONS.concat(customDefinitions(config)).filter((d) => {
    if (disabled.has(d.id)) return false;
    if (only && !only.has(d.id) && d.kind !== 'noapi') return false;
    return true;
  });
}

function resolveValue(def, json) {
  if (def.id === 'openrouter') {
    const usage = num(pickPath(json, 'data.usage'));
    const limit = num(pickPath(json, 'data.limit'));
    const remaining = num(pickPath(json, 'data.limit_remaining'));
    if (limit && limit > 0) {
      const left = remaining !== null ? remaining : Math.max(0, limit - (usage || 0));
      return { value: left, text: '$' + round(left, 2) + ' 余 · ' + pct(left / limit), sub: '上限 $' + round(limit, 2) };
    }
    if (usage !== null) return { value: null, text: '已用 $' + round(usage, 2), sub: '未设上限' };
    return null;
  }
  if (def.id === 'deepseek') {
    const infos = pickPath(json, 'balance_infos');
    if (Array.isArray(infos) && infos.length) {
      const total = num(infos[0].total_balance);
      const currency = infos[0].currency || 'CNY';
      if (total !== null) return { value: total, text: round(total, 4) + ' ' + currency, sub: infos[0].is_available ? '可用' : '账号不可用' };
    }
    const v = firstNumber(json, def.paths);
    return v === null ? null : { value: v, text: String(v), sub: '' };
  }
  const v = firstNumber(json, def.paths);
  if (v === null) return null;
  if (def.unit === 'token' || def.unit === '万') return { value: v, text: fmtTokens(v) + ' ' + (def.unitLabel || 'token'), sub: '' };
  if (def.unit === 'percent') return { value: v, text: round(v, 1) + '%', sub: '' };
  if (def.unit === 'USD') return { value: v, text: '$' + round(v, 2), sub: '' };
  return { value: v, text: round(v, 4) + (def.unit && def.unit !== 'currency' ? ' ' + def.unit : ''), sub: '' };
}

function round(v, digits) {
  if (!isFinite(v)) return v;
  const p = Math.pow(10, digits);
  return Math.round(v * p) / p;
}

function pct(ratio) {
  const p = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  return p + '%';
}

async function fetchBalance(def, env) {
  const key = env.keyFor(def.id);
  if (!key) return noKey(def);
  const headers = { authorization: 'Bearer ' + key, accept: 'application/json' };
  if (def.id === 'deepseek') headers['Content-Type'] = 'application/json';
  const { res, json, text } = await httpJson(def.url, withTimeout({
    method: def.method || 'GET',
    headers,
    cache: 'no-store',
  }, env.timeoutMs), env.fetchImpl);
  if (!res.ok) return failure(def, new Error('HTTP ' + res.status + (json && json.message ? ': ' + json.message : (text ? ' ' + text.slice(0, 60) : ''))), res.status);
  if (def.id === 'modelscope' && json && json.success === false) return failure(def, new Error((json.code || 'ApiError') + ': ' + (json.message || 'request failed')), res.status);
  const parsed = resolveValue(def, json);
  if (!parsed) return Object.assign(base(def), { status: 'unknown', text: '—', error: '额度字段未找到，可在 config 里补 paths' });
  return Object.assign(base(def), {
    status: 'ok',
    text: parsed.text,
    value: parsed.value,
    sub: parsed.sub || '',
    http: res.status,
  });
}

async function fetchPackages(def, env) {
  const creds = env.pair();
  if (!creds.id || !creds.key) return noKey(def);
  let rows;
  try {
    rows = await tokenhubFreeTrialPackageList(env.config, creds, env.fetchImpl);
  } catch (e) {
    return failure(def, e);
  }
  const items = (rows || []).map((r) => {
    const cap = num(r.CapacitySize) || 0;
    const used = num(r.UsedQuota) || 0;
    const left = Math.max(0, cap - used);
    return {
      name: r.DisplayName || r.ModelName || r.ModelId,
      id: r.ModelId,
      unit: r.Unit || 'token',
      cap,
      used,
      left,
      percent: cap ? round((left / cap) * 100, 1) : null,
      status: r.Status,
      expire: r.ExpireTime || '',
    };
  });
  const tokenItems = items.filter((i) => i.unit === 'token');
  const active = tokenItems.filter((i) => i.status === 'Active');
  const pending = tokenItems.filter((i) => i.status === 'Unclaimed');
  const left = active.reduce((a, i) => a + i.left, 0);
  const other = items.filter((i) => i.unit !== 'token');
  const parts = [];
  if (active.length) parts.push(active.length + ' 包已领 · 余 ' + fmtTokens(left));
  if (pending.length) parts.push(pending.length + ' 包待领');
  if (other.length) parts.push(other.length + ' 个积分包');
  return Object.assign(base(def), {
    status: active.length || pending.length || other.length ? 'ok' : 'unknown',
    kind: 'packages',
    text: parts.length ? parts.join(' · ') : '无体验包',
    value: left,
    sub: pending.length ? '有 ' + pending.length + ' 个包未领取' : '',
    items: tokenItems.concat(other).sort((a, b) => (b.left || 0) - (a.left || 0)),
  });
}

async function fetchNoApi(def) {
  return Object.assign(base(def), { status: 'noapi', text: '—', sub: def.note });
}

async function fetchCustom(def, env) {
  const headers = { accept: 'application/json' };
  const key = env.keyFor(def.id);
  if (def.auth !== 'none') {
    if (!key) return noKey(def);
    headers.authorization = (def.authScheme || 'Bearer') + ' ' + key;
  }
  for (const [k, v] of Object.entries(def.headers || {})) {
    headers[k] = String(v).startsWith('env:') ? (process.env[v.slice(4)] || '') : v;
  }
  const { res, json } = await httpJson(def.url, withTimeout({ method: def.method || 'GET', headers, cache: 'no-store' }, env.timeoutMs), env.fetchImpl);
  if (!res.ok) return failure(def, new Error('HTTP ' + res.status), res.status);
  const parsed = resolveValue(def, json);
  if (!parsed) return Object.assign(base(def), { status: 'unknown', text: '—', error: 'paths 未命中' });
  return Object.assign(base(def), { status: 'ok', text: parsed.text, value: parsed.value, sub: parsed.sub || '', http: res.status });
}

export async function queryProvider(def, env) {
  const at = new Date().toISOString();
  try {
    const out = def.kind === 'noapi'
      ? await fetchNoApi(def)
      : def.kind === 'packages'
        ? await fetchPackages(def, env)
        : def.custom
          ? await fetchCustom(def, env)
          : await fetchBalance(def, env);
    return Object.assign({ at }, out);
  } catch (e) {
    return Object.assign(base(def), { status: 'error', text: '—', error: redact((e && e.message) || e), at });
  }
}

export { DEFINITIONS };
