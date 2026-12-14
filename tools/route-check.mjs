// 路由存活检查：确认 quota-hub 宿主半已在 127.0.0.1:9004 上挂载。
// 404 = 未挂载；401/200 = 已挂载（401 表示需要 GUI 会话鉴权，属正常）。
// 用法：... tools/route-check.mjs [base] ；可选 --cookie "..." 带上会话 cookie
const base = process.argv.find((a) => a.startsWith('http')) || 'http://127.0.0.1:9004';
const ci = process.argv.indexOf('--cookie');
const cookie = ci > -1 ? process.argv[ci + 1] : (process.env.DSH_COOKIE || '');
const paths = ['/quota/health', '/quota/summary', '/quota/summary?fresh=1', '/magicube/balance', '/magicube/balance?fresh=1'];

for (const p of paths) {
  try {
    const res = await fetch(base + p, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
    const text = await res.text();
    console.log(String(res.status).padEnd(4), p, '->', text.slice(0, 220).replace(/\s+/g, ' '));
  } catch (e) {
    console.log('ERR ', p, '->', (e && e.message) || e);
  }
}
