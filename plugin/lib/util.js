// 通用工具：密钥解析、快照读写、错误脱敏、JSON 路径取值。
// 插件只写自己的快照文件（~/.dsh/state/quota-snapshot.json），绝不写 profile 的 cordis.patch.yml。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function homeDir() {
  return process.env.DSH_HOME_DIR || os.homedir() || process.env.USERPROFILE || process.env.HOME || '';
}

export function secretsDir(config) {
  const p = config && typeof config.secretsDir === 'string' && config.secretsDir.trim();
  if (p) return path.resolve(p);
  const home = homeDir();
  return home ? path.join(home, '.dsh', 'secrets') : '';
}

export function snapshotPath(config) {
  const p = config && typeof config.snapshotFile === 'string' && config.snapshotFile.trim();
  if (p) return path.resolve(p);
  const home = homeDir();
  return home ? path.join(home, '.dsh', 'state', 'quota-snapshot.json') : '';
}

let envFileCache = { at: 0, file: '', map: null };

function readEnvFile(file) {
  const now = Date.now();
  if (envFileCache.file === file && envFileCache.map && now - envFileCache.at < 60000) return envFileCache.map;
  const map = {};
  try {
    const txt = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    for (const line of txt.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!m || line.trim().startsWith('#')) continue;
      map[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  } catch { /* file optional */ }
  envFileCache = { at: now, file, map };
  return map;
}

/**
 * 密钥解析顺序（值永不入仓、永不进响应体）：
 *   config.keys[id] -> process.env[envName] -> <secretsDir>/<id>.key -> config.keysFile / <secretsDir>/api-keys.env
 */
export function resolveKey(id, envName, config) {
  const fromConfig = config && config.keys && typeof config.keys[id] === 'string' ? config.keys[id].trim() : '';
  if (fromConfig) return fromConfig;
  const names = [envName, id ? 'QUOTA_' + String(id).toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_KEY' : '']
    .filter(Boolean);
  for (const n of names) {
    const v = String(process.env[n] || '').trim();
    if (v) return v;
  }
  const dir = secretsDir(config);
  if (dir && id) {
    for (const f of [path.join(dir, id + '.key'), path.join(dir, id + '.txt')]) {
      try {
        const raw = fs.readFileSync(f, 'utf8').trim();
        if (raw) return raw;
      } catch { /* next */ }
    }
  }
  const home = homeDir();
  const files = [
    config && config.keysFile ? path.resolve(config.keysFile) : '',
    dir ? path.join(dir, 'api-keys.env') : '',
    home ? path.join(home, 'Downloads', 'dsh-free-models', 'api-keys.env') : '',
  ].filter(Boolean);
  for (const f of files) {
    for (const n of names) {
      const v = readEnvFile(f)[n];
      if (v) return v;
    }
  }
  return '';
}

export function readPairKeys(config) {
  const id = resolveKey('tencentcloud_secret_id', 'TENCENTCLOUD_SECRET_ID', config);
  const key = resolveKey('tencentcloud_secret_key', 'TENCENTCLOUD_SECRET_KEY', config);
  if (id && key) return { id, key, from: 'env/config' };
  const candidates = [
    config && config.tencentCsv ? path.resolve(config.tencentCsv) : '',
    secretsDir(config) ? path.join(secretsDir(config), 'SecretKey.csv') : '',
    homeDir() ? path.join(homeDir(), 'Downloads', 'SecretKey.csv') : '',
  ].filter(Boolean);
  for (const f of candidates) {
    try {
      const line = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)[1] || '';
      const clean = (s) => String(s || '').replace(/[^\x20-\x7e]/g, '').trim();
      const parts = line.split(',');
      if (clean(parts[0]) && clean(parts[1])) return { id: clean(parts[0]), key: clean(parts[1]), from: f };
    } catch { /* next */ }
  }
  return { id: '', key: '', from: '' };
}

const SECRET_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._\-]{8,}/gi,
  /\b(?:sk|pk|ms|key|token|secret)[-_][A-Za-z0-9]{8,}/gi,
  /\bAKID[A-Za-z0-9]{8,}/g,
  /TC3-HMAC-SHA256\s+Credential=[^,\s]+/gi,
];

export function redact(text) {
  let out = String(text == null ? '' : text);
  for (const re of SECRET_PATTERNS) out = out.replace(re, '‹redacted›');
  return out.slice(0, 240);
}

export function pickPath(obj, dotted) {
  if (!obj || !dotted) return undefined;
  let cur = obj;
  for (const seg of String(dotted).split('.')) {
    if (cur == null) return undefined;
    cur = cur[seg];
  }
  return cur;
}

export function num(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
  return null;
}

export function firstNumber(obj, paths) {
  for (const p of paths || []) {
    const v = num(pickPath(obj, p));
    if (v !== null) return v;
  }
  return null;
}

export function readSnapshot(file) {
  if (!file) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || !Array.isArray(raw.providers)) return null;
    return raw;
  } catch {
    return null;
  }
}

export function writeSnapshot(file, payload) {
  if (!file) return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

export function fmtTokens(v) {
  const n = num(v);
  if (n === null) return '—';
  if (Math.abs(n) >= 1e8) return (Math.round((n / 1e8) * 100) / 100) + '亿';
  if (Math.abs(n) >= 1e4) return (Math.round((n / 1e4) * 100) / 100) + '万';
  return String(Math.round(n));
}
