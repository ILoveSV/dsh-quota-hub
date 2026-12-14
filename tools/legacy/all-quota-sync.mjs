// 统一额度同步：并发拉取，空值显 0
// 用法: node all-quota-sync.mjs [--write]
import fs from "node:fs";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
const req = createRequire("D:/DSH/resources/app.asar/dsh/");
const YAML = req("yaml");

const CFG = "C:/Users/17584/.dsh/profiles/desktop/cordis.patch.yml";
const ENV_PATH = "C:/Users/17584/Downloads/dsh-free-models/api-keys.env";

function getEnv(n) {
  try { return execSync(`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('${n}', 'User')"`, { encoding: "utf8" }).replace(/^\uFEFF/, "").trim(); } catch { return ""; }
}
function getKey(envName) {
  const e = getEnv(envName);
  if (e) return e;
  try {
    const txt = fs.readFileSync(ENV_PATH, "utf8");
    const line = txt.split(/\r?\n/).find((l) => new RegExp(`^\\s*(export\\s+)?${envName}\\s*=`).test(l));
    if (!line) return "";
    return line.split("=").slice(1).join("=").replace(/^\uFEFF/, "").trim();
  } catch { return ""; }
}

// ── TokenHub 签名 ──
const HOST = "tokenhub.tencentcloudapi.com", SERVICE = "tokenhub", VERSION = "2026-03-22";
const REGION = "ap-guangzhou";
function cred() {
  let id = getEnv("TENCENTCLOUD_SECRET_ID"), key = getEnv("TENCENTCLOUD_SECRET_KEY");
  if (id && key) return { id, key };
  const csv = "C:/Users/17584/Downloads/SecretKey.csv";
  const line = (fs.readFileSync(csv, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/)[1] || "");
  const c = (s) => (s || "").replace(/[^\x20-\x7e]/g, "").trim();
  const p = line.split(",");
  return { id: c(p[0]), key: c(p[1]) };
}
const sha = (b) => crypto.createHash("sha256").update(b, "utf8").digest("hex");
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d, "utf8").digest();
async function tc3(action, payload = {}) {
  const { id: SID, key: SKEY } = cred();
  const t = Math.floor(Date.now() / 1000);
  const date = new Date(t * 1000).toISOString().slice(0, 10);
  const ct = "application/json; charset=utf-8";
  const body = JSON.stringify(payload);
  const sh = "content-type;host;x-tc-action";
  const cr = `POST\n/\n\ncontent-type:${ct}\nhost:${HOST}\nx-tc-action:${action.toLowerCase()}\n\n${sh}\n${sha(body)}`;
  const cc = `${date}/${SERVICE}/tc3_request`;
  const sts = `TC3-HMAC-SHA256\n${t}\n${cc}\n${sha(cr)}`;
  const sig = hmac(hmac(hmac(hmac("TC3" + SKEY, date), SERVICE), "tc3_request"), sts).toString("hex");
  const res = await fetch("https://" + HOST + "/", {
    method: "POST",
    headers: {
      "Content-Type": ct, "X-TC-Action": action, "X-TC-Version": VERSION,
      "X-TC-Timestamp": String(t), "X-TC-Region": REGION,
      Authorization: `TC3-HMAC-SHA256 Credential=${SID}/${cc}, SignedHeaders=${sh}, Signature=${sig}`,
    },
    body,
  });
  const j = await res.json().catch(() => ({}));
  return j.Response ?? { Error: { Code: "HTTP_" + res.status, Message: String(res.status) } };
}

// 一次性拉完（并发分页）
async function fetchAll(action, field) {
  const first = await tc3(action, { Limit: 100, Offset: 0 });
  if (first.Error?.Code === "UnknownParameter") {
    const r = await tc3(action, {});
    return r[field] ?? [];
  }
  if (first.Error) throw new Error(`${action}: ${first.Error.Code}`);
  const total = first.TotalCount ?? 0;
  const set = first[field] ?? [];
  if (set.length >= total) return set;
  const pages = Math.ceil((total - set.length) / 100);
  const rest = await Promise.all(Array.from({ length: pages }, (_, i) =>
    tc3(action, { Limit: 100, Offset: set.length + i * 100 }).then((r) => r[field] ?? [])
  ));
  return set.concat(...rest);
}

// ── 各 provider 真实额度（并行） ──
async function hunyuanMap() {
  const rows = (await fetchAll("DescribeFreeTrialPackageList", "FreeTrialPackageSet")).map((x) => ({
    id: x.ModelId, total: Number(x.CapacitySize || 0), used: Number(x.UsedQuota || 0),
    left: Math.max(0, Number(x.CapacitySize || 0) - Number(x.UsedQuota || 0)),
    status: x.Status, unit: x.Unit,
  })).filter((r) => r.status === "Active" && r.unit === "token");
  return new Map(rows.map((r) => [r.id, r.total ? r.left / r.total : 0]));
}

async function modelscopeBal() {
  const key = getKey("MODELSCOPE_API_KEY");
  if (!key) return null;
  const r = await fetch("https://modelscope.cn/openapi/v1/magicubes/balance", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success) return null;
  return j.data?.available_balance ?? 0;
}

async function deepseekBal() {
  const key = getKey("DEEPSEEK_API_KEY");
  if (!key) return null;
  const r = await fetch("https://api.deepseek.com/user/balance", { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return null;
  const info = j.balance_infos?.[0];
  if (!info) return "0";
  return `${info.total_balance}${info.currency || "CNY"}`;
}

async function openrouterPct() {
  const key = getKey("OPENROUTER_API_KEY");
  if (!key) return null;
  const r = await fetch("https://openrouter.ai/api/v1/auth/key", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.data) return null;
  const rem = j.data.limit_remaining; const limit = j.data.limit;
  if (rem != null && limit != null && limit > 0) return `${Math.round((rem / limit) * 100)}%`;
  return rem != null ? String(rem) : "0";
}

// ── 静态兜底 ──
const STATIC = {
  bigmodel:    { text: () => "∞", fallback: "免费" },
  siliconflow: { text: () => "14元", fallback: "赠额" },
  modelscope:  { text: () => "250魔粒/日", fallback: "赠额" },
  dashscope:   { text: () => "100万token", fallback: "赠额" },
  hunyuan:     { text: () => "100万token", fallback: "赠额" },
  ark:         { text: () => "50万token", fallback: "赠额" },
  "deepseek-api": { text: () => "按量付费", fallback: "省钱" },
  githubmodels:{ text: () => "GitHub额度", fallback: "赠额" },
  "qwen-free": { text: () => "本地", fallback: "逆向" },
  "glm-free":  { text: () => "本地", fallback: "逆向" },
  "kimi-free": { text: () => "本地", fallback: "逆向" },
  "deepseek-free": { text: () => "本地", fallback: "逆向" },
  groq:        { text: () => "30RPM/1000日", fallback: "境外" },
  cerebras:    { text: () => "免费层", fallback: "境外" },
  openrouter:  { text: () => "20RPM/50日", fallback: "境外" },
  nvidia:      { text: () => "免费层", fallback: "境外" },
  mistral:     { text: () => "免费层", fallback: "境外" },
};

function label(v) {
  if (typeof v === "number") {
    if (v === 0) return "0%";
    const pct = Math.round(v * 1000) / 10;
    return pct >= 99.95 ? "100%" : pct >= 50 ? String(pct).replace(/\.0$/, "") + "%" : "⚠" + String(pct).replace(/\.0$/, "") + "%";
  }
  if (v === null || v === undefined || v === "") return "0";
  return String(v);
}

// ── 主流程 ──
const txt = fs.readFileSync(CFG, "utf8");
const arr = YAML.parse(txt);
const llm = arr.find((x) => x.id === "llm-pi-ai");
const providers = llm?.config?.providers ?? {};

const t0 = Date.now();
const [hyMap, msBal, dsBal, orPct] = await Promise.all([
  hunyuanMap().catch((e) => { console.error("TokenHub:", e.message); return new Map(); }),
  modelscopeBal().catch((e) => { console.error("ModelScope:", e.message); return null; }),
  deepseekBal().catch((e) => { console.error("DeepSeek:", e.message); return null; }),
  openrouterPct().catch((e) => { console.error("OpenRouter:", e.message); return null; }),
]);
console.log(`并发查询耗时 ${Date.now() - t0}ms`);

for (const [pid, pv] of Object.entries(providers)) {
  const st = STATIC[pid];
  if (!st) continue;
  const envName = pv.apiKeyEnv;
  const hasKey = envName && getKey(envName).length > 0;
  for (const m of pv.models ?? []) {
    let quota = null;
    if (pid === "hunyuan") quota = hyMap.has(m.id) ? hyMap.get(m.id) : 0;
    else if (pid === "modelscope") quota = msBal != null ? `${msBal}魔粒` : null;
    else if (pid === "deepseek-api") quota = dsBal;
    else if (pid === "openrouter") quota = orPct;
    if (quota == null) quota = st.text();
    if (!hasKey && pid !== "bigmodel" && !pid.endsWith("-free")) quota = "待配置";
    const base = m.id.replace(/^deepseek\//, "");
    m.name = `${st.fallback} · ${base} ${label(quota)}`;
  }
}

const out = YAML.stringify(arr, { lineWidth: 0, quotingType: "'", forceQuotes: false });
if (process.argv.includes("--write")) {
  const bak = CFG + ".bak-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "");
  fs.copyFileSync(CFG, bak);
  fs.writeFileSync(CFG, out, "utf8");
  console.log("✅ 已写入 " + CFG + "\n   备份: " + bak);
} else {
  console.log("（dry-run，加 --write 落盘）\n");
  console.log(out.split("\n").slice(60, 95).join("\n"));
}
console.log(`\n真实额度: TokenHub ${hyMap.size} 个 · ModelScope ${msBal != null ? msBal + "魔粒" : "无"} · DeepSeek ${dsBal ?? "无"} · OpenRouter ${orPct ?? "无"}`);
console.log("统计: providers=" + Object.keys(providers).length + " models=" + Object.values(providers).reduce((a, v) => a + (v.models?.length ?? 0), 0));
