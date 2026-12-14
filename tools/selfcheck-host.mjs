// 宿主半自检：假 ctx + 假 webServer + 假 fetch 驱动 apply()，校验路由与聚合结构。
// 用法：
//   ELECTRON_RUN_AS_NODE=1 "D:/DSH/DeepSeek Harness.exe" tools/selfcheck-host.mjs         # 离线夹具
//   ... tools/selfcheck-host.mjs --live                                                   # 真实网络（需要本机密钥）
//   ... tools/selfcheck-host.mjs --live --summary                                         # 只打印聚合结果
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIVE = process.argv.includes('--live');
const ONLY_SUMMARY = process.argv.includes('--summary');

const FIXTURES = {
  'modelscope.cn/openapi/v1/magicubes/balance': () => json({ success: true, data: { available_balance: 204, total_income: 1200 } }),
  'tokenhub.tencentcloudapi.com/': () => json({
    Response: {
      TotalCount: 3,
      RequestId: 'test',
      FreeTrialPackageSet: [
        { ModelName: 'Hy3', ModelId: 'hy3', DisplayName: 'Hy3', CapacitySize: 1000000, Unit: 'token', Status: 'Active', UsedQuota: 12000, ExpireTime: '2027-12-13 22:10:58' },
        { ModelName: 'DeepSeek-V4.1', ModelId: 'deepseek-v4.1-flash-1017', DisplayName: 'DeepSeek-V4.1-Flash', CapacitySize: 1000000, Unit: 'token', Status: 'Active', UsedQuota: 500000, ExpireTime: '2027-12-13 22:10:58' },
        { ModelName: 'YT-Video', ModelId: 'yt-video-humanactor', DisplayName: 'YT-Video-HumanActor', CapacitySize: 50, Unit: '积分', Status: 'Unclaimed', ExpireTime: '2027-12-14T11:49:32+08:00' },
      ],
    },
  }),
  'api.deepseek.com/user/balance': () => json({ is_available: true, balance_infos: [{ total_balance: '12.50', currency: 'CNY', is_active: 1 }] }),
  'openrouter.ai/api/v1/auth/key': () => json({ data: { label: 'k', usage: 1.2, limit: 5, limit_remaining: 3.8, is_free_tier: false } }),
};

function json(obj) {
  const body = JSON.stringify(obj);
  return {
    ok: true, status: 200,
    async text() { return body; },
    async json() { return obj; },
  };
}

function fakeFetch(url, init) {
  const key = String(url).replace(/^https:\/\//, '').split('?')[0];
  const hit = FIXTURES[key];
  if (!hit) return Promise.resolve({ ok: false, status: 404, async text() { return '{"error":"no fixture ' + key + '"}'; } });
  return Promise.resolve(hit(init));
}

async function main() {
  const mod = await import(pathToFileURL(path.join(ROOT, 'plugin', 'index.js')).href);
  if (typeof mod.apply !== 'function') throw new Error('plugin/index.js 未导出 apply');

  const snapshotFile = path.join(os.tmpdir(), 'quota-hub-selfcheck-' + Date.now() + '.json');
  const config = LIVE
    ? { refreshMs: 60000, ttlMs: 1000 }
    : {
      refreshMs: 60000, ttlMs: 1000, fetch: fakeFetch, snapshotFile,
      keys: { modelscope: 'ms-fake-key-123456789', deepseek: 'sk-fake-key-123456789', openrouter: 'or-fake-key-123456789', tencentcloud_secret_id: 'AKIDfake123456789', tencentcloud_secret_key: 'fakeSecretKey123' },
    };

  const routes = {};
  let cleanups = [];
  const host = {
    webServer: {
      register(spec) {
        if (!spec || spec.kind !== 'prefix' || typeof spec.handler !== 'function') throw new Error('bad register spec');
        routes[spec.path] = spec.handler;
        return function () { delete routes[spec.path]; };
      },
    },
    effect(fn) {
      const off = fn();
      if (typeof off === 'function') cleanups.push(off);
      return { dispose() { if (typeof off === 'function') off(); } };
    },
  };
  const ctx = {
    inject(deps, cb) { cb(host); return { dispose() {} }; },
    get() { return undefined; },
    logger: console,
  };

  mod.apply(ctx, config);

  if (!routes['/quota'] || !routes['/magicube']) throw new Error('路由未挂载：' + Object.keys(routes).join(','));
  console.log('[ok] 路由挂载：' + Object.keys(routes).join(' , '));

  const call = async (url, method) => new Promise((resolve) => {
    const pathname = String(url).split('?')[0];
    const prefix = Object.keys(routes).find((k) => pathname === k || pathname.startsWith(k + '/'));
    if (!prefix) { resolve({ status: 404, json: { error: 'no route for ' + pathname }, raw: '' }); return; }
    const res = {
      statusCode: 0, headers: null, body: '',
      writeHead(status, headers) { this.statusCode = status; this.headers = headers || {}; },
      end(chunk) { this.body = String(chunk || ''); resolve({ status: res.statusCode, json: safeJson(res.body), raw: res.body }); },
    };
    Promise.resolve(routes[prefix]({ url, method: method || 'GET' }, res)).catch((e) => resolve({ status: 500, json: { error: String(e && e.message || e) }, raw: '' }));
  });

  let out = await call('/quota/summary?fresh=1');
  if (out.status !== 200) throw new Error('/quota/summary 状态 ' + out.status + ' ' + out.raw.slice(0, 200));
  const body = out.json;
  if (!body || !Array.isArray(body.providers) || !body.providers.length) throw new Error('summary 结构不合法');
  if (LIVE && ONLY_SUMMARY) { print(body); cleanup(); return; }

  const byId = {};
  for (const p of body.providers) byId[p.id] = p;
  const checks = [];
  const want = (id, status) => checks.push([id, status, (byId[id] || {}).status]);

  if (!LIVE) {
    want('modelscope', 'ok'); want('tokenhub', 'ok'); want('deepseek', 'ok'); want('openrouter', 'ok');
    want('siliconflow', 'noapi'); want('zhipu', 'noapi'); want('qianfan', 'noapi');
    if (byId.modelscope && byId.modelscope.value !== 204) throw new Error('modelscope 数值错误: ' + byId.modelscope.value);
    if (byId.tokenhub && !(byId.tokenhub.items.length === 3)) throw new Error('tokenhub items 数量错误: ' + (byId.tokenhub.items || []).length);
    if (byId.tokenhub && byId.tokenhub.value !== 1488000) throw new Error('tokenhub 剩余 token 计算错误: ' + byId.tokenhub.value);
  }

  let bad = 0;
  for (const [id, expected, actual] of checks) {
    const flag = expected === actual ? 'ok  ' : 'FAIL';
    if (expected !== actual) bad++;
    console.log('  [' + flag + '] ' + id + ' -> ' + actual + ' (期望 ' + expected + ')');
  }
  for (const c of checks) if (c[1] !== c[2]) bad++;

  const health = await call('/quota/health');
  const legacy = await call('/magicube/balance?fresh=1');
  const notFound = await call('/quota/nope');
  const method405 = await call('/quota/summary', 'POST');
  console.log('[ok] /quota/health -> ' + health.status + ' ' + JSON.stringify(health.json));
  console.log('[ok] /magicube/balance -> ' + legacy.status + ' ' + JSON.stringify(legacy.json).slice(0, 160));
  console.log((notFound.status === 404 ? '[ok] ' : '[FAIL] ') + '未知路径 -> ' + notFound.status);
  console.log((method405.status === 405 ? '[ok] ' : '[FAIL] ') + 'POST -> ' + method405.status);

  const leak = JSON.stringify(body).match(/ms-fake-key|sk-fake-key|or-fake-key|fakeSecretKey|AKIDfake/g);
  console.log((leak ? '[FAIL] 响应泄漏密钥: ' + leak.join(',') : '[ok] 响应体无密钥'));
  if (fs.existsSync(snapshotFile)) {
    const raw = fs.readFileSync(snapshotFile, 'utf8');
    const snapLeak = raw.match(/ms-fake-key|sk-fake-key|or-fake-key|fakeSecretKey|AKIDfake/g);
    console.log((snapLeak ? '[FAIL] 快照泄漏密钥' : '[ok] 快照文件无密钥 (' + raw.length + ' bytes) -> ' + snapshotFile));
  } else if (!LIVE) {
    console.log('[FAIL] 快照未落盘');
  }

  print(body);
  cleanup();
  const fail = bad || leak || notFound.status !== 404 || method405.status !== 405 || health.status !== 200;
  console.log(fail ? '\n结果：存在失败项 ' + fail : '\n结果：全部通过');
  process.exitCode = fail ? 1 : 0;

  function cleanup() { for (const fn of cleanups) { try { fn(); } catch { /* ignore */ } } cleanups = []; }
}

function safeJson(text) { try { return JSON.parse(text); } catch { return null; } }

function print(body) {
  console.log('\n聚合结果  at=' + body.at + '  counts=' + JSON.stringify(body.counts));
  for (const p of body.providers) {
    console.log('  ' + pad(p.label, 18) + pad(p.status, 8) + pad(p.text, 30) + (p.items && p.items.length ? ' 明细 ' + p.items.length + ' 条' : '') + (p.error ? ' err=' + p.error : ''));
    if (p.items && p.items.length) {
      for (const it of p.items.slice(0, 5)) {
        console.log('      - ' + pad(it.name, 26) + pad(String(it.left), 10) + pad(String(it.unit), 6) + (it.percent != null ? it.percent + '%' : '') + '  ' + (it.status || ''));
      }
    }
  }
}

function pad(s, n) {
  const v = String(s == null ? '' : s);
  return v.length >= n ? v.slice(0, n) : v + ' '.repeat(n - v.length);
}

main().catch((e) => { console.error('[error]', e && e.stack || e); process.exitCode = 1; });
