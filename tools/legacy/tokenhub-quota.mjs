// TokenHub 免费体验包额度自查
// 用法:
//   pwsh -File tokenhub-quota.ps1            → 全量表格
//   pwsh -File tokenhub-quota.ps1 usage      → 附加用量排行 (DescribeUsageRankList)
//   pwsh -File tokenhub-quota.ps1 raw ACTION → 打印某接口原始 JSON
// 凭据: 环境变量 TENCENTCLOUD_SECRET_ID / _KEY，或 C:\Users\17584\Downloads\SecretKey.csv
import crypto from "node:crypto";
import fs from "node:fs";

const HOST = "tokenhub.tencentcloudapi.com", SERVICE = "tokenhub", VERSION = "2026-03-22";
const REGION = process.env.TC_REGION || "ap-guangzhou";
const OUT = "C:/Users/17584/Documents/deepseek-harness/default-workspace/tools/tokenhub-quota.md";

function cred() {
  let id = process.env.TENCENTCLOUD_SECRET_ID, key = process.env.TENCENTCLOUD_SECRET_KEY;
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

const tok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n));
const norm = (x, kind) => {
  const total = x.CapacitySize ?? 0;
  const used = x.UsedQuota ?? 0;
  return {
    id: x.ModelId ?? "-", name: x.DisplayName ?? x.ModelName ?? "", kind,
    unit: x.Unit ?? "token", total, used, left: Math.max(0, total - used),
    pct: total ? Math.round((used / total) * 10000) / 100 : 0,
    status: x.Status ?? "", model: x.ModelStatus ?? "", expire: String(x.ExpireTime ?? "").slice(0, 10),
    provider: x.Provider ?? "", tags: (x.Tags ?? []).join("/"),
  };
};

const mode = process.argv[2] || "list";
if (/^Describe[A-Za-z]+$/.test(mode)) {
  console.log(JSON.stringify(await tc3(mode, {}), null, 1).slice(0, 4000));
  process.exit(0);
}
if (mode === "claim") {
  // 领取免费体验包：tokenhub-quota.mjs claim <ModelId>   （视觉/3D 用 claimV）
  const id = process.argv[3];
  if (!id) { console.log("用法: claim <ModelId>"); process.exit(1); }
  console.log(JSON.stringify(await tc3("CreateFreeTrialPackage", { ModelId: id }), null, 1));
  process.exit(0);
}
if (mode === "claimV") {
  const id = process.argv[3];
  console.log(JSON.stringify(await tc3("CreateVisionFreeTrialPackage", { ModelId: id }), null, 1));
  process.exit(0);
}

// 分页拉取
async function paged(action, field) {
  const out = [];
  for (let off = 0; ; off += 100) {
    let r = await tc3(action, { Limit: 100, Offset: off });
    if (r.Error?.Code === "UnknownParameter") r = await tc3(action, {}); // 视觉接口不收分页参数
    if (r.Error) { console.log(`⚠️ ${action}: ${r.Error.Code} ${r.Error.Message}`); break; }
    const set = r[field] ?? [];
    out.push(...set);
    if (out.length >= (r.TotalCount ?? 0) || !set.length) break;
  }
  return out;
}

const text = (await paged("DescribeFreeTrialPackageList", "FreeTrialPackageSet")).map((x) => norm(x, "语言"));
const vision = (await paged("DescribeVisionFreeTrialPackageList", "VisionFreeTrialPackageSet")).map((x) => norm(x, "视觉"));
const rows = [...text, ...vision];
const open = await tc3("DescribeOpenStatus", {});

const claimed = rows.filter((r) => r.status !== "Unclaimed");
const used = claimed.filter((r) => r.used > 0);
const idle = claimed.filter((r) => r.used === 0 && r.status === "Active");
const unclaimed = rows.filter((r) => r.status === "Unclaimed");
const dead = claimed.filter((r) => r.status !== "Active" && r.used > 0);

const line = (r) => `${String(r.pct).padStart(6)}%  ${tok(r.left).padEnd(9)} ${tok(r.total).padEnd(9)} ${r.status.padEnd(10)} ${String(r.expire).padEnd(11)} ${r.unit.padEnd(4)} ${r.id}`;
const head = "  已用%  剩余      总量     状态       到期        单位  模型";

const buf = [];
buf.push(`# TokenHub 免费体验包额度（${new Date().toISOString().slice(0, 16).replace("T", " ")}）\n`);
buf.push(`开通状态: \`${open.Status ?? "??"}\` · 体验包条目 **${rows.length}**（语言 ${text.length} / 视觉 ${vision.length}）· 已领取 **${claimed.length}** · 已产生用量 **${used.length}** · 未领取 ${unclaimed.length}\n`);

buf.push(`\n## 🟡 有用量（${used.length}）— 这些正在被消耗\n`);
buf.push("```"); buf.push(head);
[...used].sort((a, b) => b.pct - a.pct).forEach((r) => buf.push(line(r)));
buf.push("```");

buf.push(`\n## 🟢 已领取未动用（${idle.length}）— 满额度可用\n`);
buf.push("```"); buf.push(head);
idle.forEach((r) => buf.push(line(r)));
buf.push("```");

if (dead.length) {
  buf.push(`\n## 🔴 状态异常（${dead.length}）\n`);
  buf.push("```"); buf.push(head);
  dead.forEach((r) => buf.push(line(r)));
  buf.push("```");
}

if (unclaimed.length) {
  buf.push(`\n## ⚪ 未领取（${unclaimed.length}）— 调用了也不吃免费额度，直接计费或报错\n`);
  buf.push("```");
  buf.push("模型".padEnd(30) + " 额度    单位  到期");
  unclaimed.forEach((r) => buf.push(`${(r.id + " " + r.name).padEnd(30)} ${tok(r.total).padEnd(7)} ${r.unit.padEnd(4)} ${r.expire}`));
  buf.push("```");
}

if (mode === "usage") {
  const iso = (d) => d.toISOString().replace(/\.\d+Z$/, "Z");
  const ur = await tc3("DescribeUsageRankList", {
    Dimension: "model", StartTime: iso(new Date(Date.now() - 30 * 864e5)), EndTime: iso(new Date()), Period: 86400,
  });
  const top = ur.TopList ?? [];
  buf.push(`\n## 📊 账单侧用量排行（近 30 天，${top.length} 条；与体验包 UsedQuota 分属两套口径）\n\`\`\`json`);
  buf.push(JSON.stringify(top.length ? top : { Total: ur.Total, PageStats: ur.PageStats }, null, 1).slice(0, 2500));
  buf.push("```");
}

const md = buf.join("\n");
fs.writeFileSync(OUT, md, "utf8");
console.log(md);
