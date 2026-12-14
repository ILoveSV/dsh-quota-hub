// 路由存活检查：确认 quota-hub 宿主半已挂载在本地 DSH GUI 端口上。
// 404 = 未挂载；401/200 = 已挂载（401 表示需要 GUI 会话鉴权，属正常）。
// 用法：... tools/route-check.mjs [base] ；可选 --cookie "..." 带上会话 cookie
//
// 端口自适应：DSH 每次启动 GUI 端口可能变化（实测遇到过 9004 / 10135），
// 所以默认按候选列表探测——也可用环境变量 DSH_GUI_URL 或首参直接指定。
const CANDIDATES = [
  process.env.DSH_GUI_URL,
  'http://127.0.0.1:9004',
  'http://127.0.0.1:10135',
  'http://127.0.0.1:8080',
  'http://127.0.0.1:3000',
].filter(Boolean);

const paths = ['/quota/health', '/quota/summary', '/quota/summary?fresh=1', '/magicube/balance', '/magicube/balance?fresh=1'];
const ci = process.argv.indexOf('--cookie');
const cookie = ci > -1 ? process.argv[ci + 1] : (process.env.DSH_COOKIE || '');
const explicit = process.argv.find((a) => a.startsWith('http'));

// 只要 HTTP 有响应就认为端口命中（404 也算：服务在、只是插件没挂载，主线会提示）
async function ping(base) {
  try {
    const res = await fetch(base + '/quota/health', { redirect: 'manual', signal: AbortSignal.timeout(4000) });
    return { base, status: res.status };
  } catch {
    return null;
  }
}

let hit = explicit ? (await ping(explicit)) || { base: explicit, status: 0 } : null;
if (!hit) {
  for (const c of CANDIDATES) {
    hit = await ping(c);
    if (hit) break;
  }
}
if (!hit) {
  console.log('未找到存活的 DSH GUI 端口，试过:', CANDIDATES.join(', '));
  console.log('请用 DSH_GUI_URL=http://127.0.0.1:<port> 或首参指定。');
  process.exit(1);
}
const base = hit.base;
if (hit.status === 404) {
  console.log('注意:', base, '上 /quota/health 返回 404 —— 服务在跑，但 quota-hub 未挂载。');
}
console.log('base =', base, cookie ? '(带 cookie)' : '(匿名)');

for (const p of paths) {
  try {
    const res = await fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    console.log(String(res.status).padEnd(4), p, '->', text.slice(0, 220).replace(/\s+/g, ' '));
  } catch (e) {
    console.log('ERR ', p, '->', (e && e.message) || e);
  }
}
