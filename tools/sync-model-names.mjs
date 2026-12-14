// 额度写进模型名：读插件快照 → 重写 profile cordis.patch.yml 里 llm-pi-ai 的 model.name
// 这是「外部工具」，不属于插件代码（插件绝不写 profile 文件）。
// 用法（本机无 node，用 DSH 自带 Electron 当 node）：
//   $env:ELECTRON_RUN_AS_NODE=1; & "D:/DSH/DeepSeek Harness.exe" tools/sync-model-names.mjs            # dry-run
//   ... sync-model-names.mjs --write                                                                  # 落盘（自动备份）
//   ... sync-model-names.mjs --live [--write]                                                         # 先真实查询刷新快照再同步
//   可选：--snapshot <path> --config <path>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i > -1 && argv[i + 1] ? argv[i + 1] : d; };

const CFG = opt('--config', path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml'));
const SNAP = opt('--snapshot', path.join(os.homedir(), '.dsh', 'state', 'quota-snapshot.json'));

const YAML = (() => {
  try { return createRequire('D:/DSH/resources/app.asar/dsh/')('yaml'); }
  catch { try { return createRequire(path.join(ROOT, 'plugin', 'index.js'))('yaml'); } catch { return null; } }
})();
if (!YAML) { console.error('需要 yaml 模块（DSH asar 内置）。当前 DSH 安装路径是否变更？'); process.exit(1); }

// profile provider id -> 快照通道 id
const CHANNEL = { hunyuan: 'tokenhub', modelscope: 'modelscope', 'deepseek-api': 'deepseek', openrouter: 'openrouter', siliconflow: 'siliconflow', bigmodel: 'zhipu', qianfan: 'qianfan' };
// 无法用 API 测出的 provider：静态说明
const STATIC = {
  siliconflow: 'API下线', bigmodel: '∞', dashscope: '待配置', ark: '待配置',
  groq: '30RPM/1000日', cerebras: '免费层', nvidia: '免费层', mistral: '免费层',
  githubmodels: 'GitHub额度', 'qwen-free': '本地', 'glm-free': '本地', 'kimi-free': '本地', 'deepseek-free': '本地',
};
const PREFIX = {
  hunyuan: '赠额', modelscope: '赠额', 'deepseek-api': '按量', openrouter: '境外', siliconflow: '赠额',
  bigmodel: '免费', qianfan: '赠额', dashscope: '赠额', ark: '赠额', githubmodels: '境外',
  groq: '境外', cerebras: '境外', nvidia: '境外', mistral: '境外',
  'qwen-free': '免费', 'glm-free': '免费', 'kimi-free': '免费', 'deepseek-free': '免费',
};

function pct(v) {
  const p = Math.round(v * 1000) / 10;
  if (p >= 99.95) return '100%';
  return (p >= 50 ? '' : '⚠') + String(p).replace(/\.0$/, '') + '%';
}
function wan(n) { return n >= 10000 ? (Math.round((n / 10000) * 100) / 100) + '万' : String(n); }

function buildMaps(snapshot) {
  const byId = {};
  for (const p of (snapshot.providers || [])) byId[p.id] = p;
  const maps = {};

  const th = byId.tokenhub;
  if (th && th.status === 'ok') {
    const m = new Map();
    for (const it of th.items || []) {
      if (it.unit !== 'token') continue;
      const cap = Number(it.cap || 0); const left = Number(it.left || 0);
      m.set(String(it.id), cap > 0 ? pct(left / cap) : '0%');
      if (it.name) m.set(String(it.name), cap > 0 ? pct(left / cap) : '0%');
    }
    maps.tokenhub = m;
  }
  const ms = byId.modelscope;
  if (ms && ms.status === 'ok') maps.modelscope = (ms.value != null ? wan(Math.round(ms.value)) + '魔粒' : null);
  const ds = byId.deepseek;
  if (ds && ds.status === 'ok') maps.deepseek = ds.text;
  const or = byId.openrouter;
  if (or && or.status === 'ok') maps.openrouter = or.text;
  maps.__status = byId;
  return maps;
}

function quotaFor(pid, model, maps) {
  const ch = CHANNEL[pid];
  if (ch === 'tokenhub') {
    if (maps.tokenhub) { const v = maps.tokenhub.get(model.id) || maps.tokenhub.get(model.name) || maps.tokenhub.get((model.name || '').split(' ').pop()); if (v) return v; }
    const s = maps.__status.tokenhub;
    if (s && s.status !== 'ok') return '未领';
    return null;
  }
  if (ch && maps[ch]) return maps[ch];
  const s = ch && maps.__status[ch];
  if (s && (s.status === 'nokey' || s.status === 'noapi')) return s.status === 'nokey' ? '待配置' : (STATIC[pid] || '无API');
  return STATIC[pid] || null;
}

async function refreshLive() {
  const { listDefinitions, queryProvider } = await import(pathToFileURL(path.join(ROOT, 'plugin', 'lib', 'providers.js')).href);
  const util = await import(pathToFileURL(path.join(ROOT, 'plugin', 'lib', 'util.js')).href);
  const config = {};
  try { config.keys = {}; } catch { /* ignore */ }
  const env = {
    config, timeoutMs: 15000, keyFor: (id) => util.resolveKey(id, '', config), pair: () => util.readPairKeys(config),
  };
  const defs = listDefinitions(config);
  const providers = [];
  for (const def of defs) {
    providers.push(await queryProvider(def, env).catch((e) => ({ id: def.id, label: def.label, status: 'error', text: '—', error: String((e && e.message) || e).slice(0, 120), items: [] })));
  }
  const snap = { version: 1, at: new Date().toISOString(), providers };
  util.writeSnapshot(SNAP, snap);
  return snap;
}

function main() {
  let snapshot = null;
  if (flag('--live')) {
    return refreshLive().then((s) => { snapshot = s; apply(s); });
  }
  if (!fs.existsSync(SNAP)) { console.error('快照不存在：' + SNAP + '（先跑 --live，或等插件后台刷新）'); process.exit(1); }
  snapshot = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
  if (Date.now() - Date.parse(snapshot.at || 0) > 30 * 60 * 1000) console.warn('! 快照已过期（' + snapshot.at + '），建议加 --live');
  apply(snapshot);
  return undefined;
}

function apply(snapshot) {
  const maps = buildMaps(snapshot);
  console.log('快照 ' + snapshot.at + '  ' + Object.keys(maps.__status).map((k) => k + ':' + maps.__status[k].status).join(' '));
  if (!fs.existsSync(CFG)) { console.error('profile 补丁文件不存在：' + CFG); process.exit(1); }
  const arr = YAML.parse(fs.readFileSync(CFG, 'utf8'));
  const row = arr.find((x) => x && x.id === 'llm-pi-ai');
  const providers = (row && row.config && row.config.providers) || {};
  let changed = 0; let total = 0;
  for (const [pid, pv] of Object.entries(providers)) {
    for (const m of pv.models || []) {
      total++;
      const q = quotaFor(pid, m, maps);
      if (!q) continue;
      const base = String(m.id || '').replace(/^deepseek\//, '');
      const next = (PREFIX[pid] || '额度') + ' · ' + base + ' ' + q;
      if (next !== m.name) { m.name = next; changed++; console.log('  ' + pid + '  ' + m.id + '  ->  ' + next); }
    }
  }
  const out = YAML.stringify(arr, { lineWidth: 0, quotingType: '"', forceQuotes: false });
  if (!flag('--write')) { console.log('\ndry-run：' + changed + '/' + total + ' 个名称会变化。加 --write 落盘。'); return; }
  const bak = CFG + '.bak-names-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '');
  fs.copyFileSync(CFG, bak);
  fs.writeFileSync(CFG, out, 'utf8');
  console.log('\n已写入 ' + CFG + '\n备份 ' + bak + '\n改动 ' + changed + '/' + total + '，重启 DSH 后模型列表生效。');
}

main();
