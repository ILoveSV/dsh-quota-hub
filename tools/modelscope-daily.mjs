// 每日魔粒领取检查（非交互，可被定时任务直接调用）
// 用法:
//   node modelscope-daily.mjs            打开魔搭首页触发每日登录奖励，等 12s 后复查余额并打印增量
//   node modelscope-daily.mjs --check    只查余额，不开浏览器（写快照）
//   node modelscope-daily.mjs --open     只开浏览器，不等待
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exec } from "node:child_process";

const BALANCE_URL = "https://modelscope.cn/openapi/v1/magicubes/balance";
const LOGIN_URL = "https://modelscope.cn/my";
const STATE_DIR = path.join(os.homedir() || process.env.USERPROFILE || ".", ".dsh", "state");
const STATE_FILE = path.join(STATE_DIR, "magicube-snapshot.json");
const WAIT_MS = 12000;

function readKey() {
  const home = os.homedir() || process.env.USERPROFILE || "";
  const files = [
    home && path.join(home, ".dsh", "secrets", "modelscope.key"),
    home && path.join(home, "Downloads", "dsh-free-models", "api-keys.env"),
  ].filter(Boolean);
  const env = String(process.env.MODELSCOPE_API_KEY || "").trim();
  if (env) return { key: env, from: "env" };
  for (const f of files) {
    try {
      const txt = fs.readFileSync(f, "utf8");
      const line = txt.split(/\r?\n/).find((l) => /^\s*(?:export\s+)?MODELSCOPE_API_KEY\s*=/.test(l));
      const raw = line ? line.split("=").slice(1).join("=").replace(/^\uFEFF/, "").trim() : txt.trim();
      if (raw && raw.startsWith("ms-")) return { key: raw, from: f };
    } catch { /* next */ }
  }
  return { key: "", from: "" };
}

async function balance(key) {
  const res = await fetch(BALANCE_URL, {
    headers: { authorization: "Bearer " + key, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const j = await res.json();
  const d = j && j.data ? j.data : j;
  const v = d && (d.available_balance ?? d.availableBalance ?? d.balance ?? d.available);
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error("no balance field: " + JSON.stringify(j).slice(0, 160));
  return { available: n, total: Number(d?.total_balance ?? d?.totalBalance ?? NaN) };
}

function loadSnapshot() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return null; }
}
function saveSnapshot(s) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
  } catch (e) { console.log("快照写入失败:", e.message); }
}
function openBrowser(url) {
  return new Promise((resolve) => {
    exec('cmd /c start "" "' + url + '"', (err) => resolve(!err));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const flags = process.argv.slice(2);
const onlyCheck = flags.includes("--check");
const onlyOpen = flags.includes("--open");

const { key, from } = readKey();
if (!key) {
  console.log("[daily] 未找到 MODELSCOPE_API_KEY（~/.dsh/secrets/modelscope.key 或 api-keys.env）");
  process.exit(2);
}
console.log("[daily] key 来源:", from || "env");

const before = loadSnapshot();
let b0 = null;
try { b0 = await balance(key); console.log("[daily] 当前魔粒:", b0.available, "总额:", Number.isFinite(b0.total) ? b0.total : "-"); }
catch (e) { console.log("[daily] 余额查询失败:", e.message); }

if (!onlyCheck) {
  const ok = await openBrowser(LOGIN_URL);
  console.log("[daily] 打开魔搭:", ok ? "已触发（浏览器已有登录态即完成每日登录）" : "失败，请手动访问 " + LOGIN_URL);
}

if (!onlyOpen && !onlyCheck) {
  console.log("[daily] 等待", WAIT_MS / 1000, "s 后复查…");
  await sleep(WAIT_MS);
  try {
    const b1 = await balance(key);
    const delta = b0 && Number.isFinite(b0.available) ? b1.available - b0.available : NaN;
    console.log("[daily] 复查魔粒:", b1.available, Number.isFinite(delta) ? "（增量 " + (delta >= 0 ? "+" : "") + delta + "）" : "");
    console.log("[daily] 上次快照:", before ? before.available + " @ " + before.at : "无");
    saveSnapshot({ available: b1.available, total: b1.total, at: new Date().toISOString() });
    if (Number.isFinite(delta) && delta > 0) console.log("[daily] ✅ 今日已领取 " + delta + " 魔粒");
    else console.log("[daily] ℹ️ 本次无增量（今日已领或浏览器登录态失效）");
  } catch (e) {
    console.log("[daily] 复查失败:", e.message);
  }
} else if (b0) {
  saveSnapshot({ available: b0.available, total: b0.total, at: new Date().toISOString() });
}
