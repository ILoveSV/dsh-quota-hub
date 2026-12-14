// 细看智谱两个 200 端点与硅基流动替代端点：打印响应结构（余额数字非密钥，可打印）
const T = 9000;
const bearer = (k) => ({ authorization: 'Bearer ' + k, accept: 'application/json' });

async function hit(url, key) {
  try {
    const r = await fetch(url, { headers: bearer(key), signal: AbortSignal.timeout(T) });
    const t = await r.text();
    console.log('=== ' + r.status + ' ' + url);
    console.log(t.slice(0, 700));
    console.log('');
  } catch (e) {
    console.log('=== ERR ' + url + ' ' + String((e && e.message) || e));
  }
}

const ZP = process.env.ZHIPU_API_KEY || '';
const SF = process.env.SILICONFLOW_API_KEY || '';

if (ZP) {
  await hit('https://open.bigmodel.cn/api/biz/v1/user/detail', ZP);
  await hit('https://open.bigmodel.cn/api/biz/v1/account', ZP);
}
if (SF) {
  for (const u of [
    'https://api.siliconflow.cn/v1/user/info',
    'https://api.siliconflow.cn/v1/account/balance',
    'https://api.siliconflow.cn/v1/billing/balance',
    'https://api.siliconflow.cn/api/user/info',
    'https://api.siliconflow.cn/v1/user_info',
  ]) await hit(u, SF);
}
