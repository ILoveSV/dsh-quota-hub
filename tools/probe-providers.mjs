// 探测各家“权益额度”接口是否可用：只打印状态与字段名，不打印密钥。
// 用法: 设好环境变量后 ELECTRON_RUN_AS_NODE=1 "<DSH.exe>" tools/probe-providers.mjs
const T = 9000;

async function get(url, headers) {
  try {
    const r = await fetch(url, { headers: Object.assign({ accept: 'application/json' }, headers), signal: AbortSignal.timeout(T) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: r.status, json, raw: text.slice(0, 160) };
  } catch (e) {
    return { status: 'ERR', raw: String((e && e.message) || e) };
  }
}

async function post(url, headers, body) {
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json', accept: 'application/json' }, headers),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(T),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: r.status, json, raw: text.slice(0, 160) };
  } catch (e) {
    return { status: 'ERR', raw: String((e && e.message) || e) };
  }
}

function keys(o, depth = 2, prefix = '') {
  if (!o || typeof o !== 'object' || depth < 0) return '';
  return Object.keys(o).map((k) => {
    const v = o[k];
    const t = Array.isArray(v) ? '[]' : (v && typeof v === 'object' ? '{}' : typeof v);
    const sub = v && typeof v === 'object' ? ' ' + keys(v, depth - 1, prefix + k + '.') : '';
    return prefix + k + ':' + t + sub;
  }).join(' ');
}

function show(name, res, extractor) {
  let val = null;
  try { val = res.json ? extractor(res.json) : null; } catch { /* ignore */ }
  console.log(`[${name}] http=${res.status} val=${JSON.stringify(val)}`);
  if (val === null) console.log(`    keys: ${res.json ? keys(res.json) : res.raw}`);
}

const MS = process.env.MODELSCOPE_API_KEY || '';
const SF = process.env.SILICONFLOW_API_KEY || '';
const ZP = process.env.ZHIPU_API_KEY || '';
const HY = process.env.HUNYUAN_API_KEY || '';
const DS = process.env.DEEPSEEK_API_KEY || '';
const OR = process.env.OPENROUTER_API_KEY || '';
const bearer = (k) => ({ authorization: 'Bearer ' + k });

console.log('keys:', { MS: !!MS, SF: !!SF, ZP: !!ZP, HY: !!HY, DS: !!DS, OR: !!OR });

if (MS) show('modelscope/magicubes', await get('https://modelscope.cn/openapi/v1/magicubes/balance', bearer(MS)), (j) => j?.data?.available_balance ?? null);
if (SF) show('siliconflow/user/info', await get('https://api.siliconflow.cn/v1/user/info', bearer(SF)), (j) => j?.data?.totalBalance ?? j?.totalBalance ?? null);
if (HY) {
  for (const p of ['/v1/balance', '/v1/user/balance', '/v1/subscription/balance', '/v1/credit', '/v1/account/balance']) {
    const r = await post('https://tokenhub.tencentmaas.com' + p, bearer(HY), {});
    console.log(`[tokenhub${p}] http=${r.status} ${r.json ? keys(r.json) : r.raw}`);
  }
}
if (ZP) {
  const cands = [
    ['get', 'https://open.bigmodel.cn/api/paas/v4/account'],
    ['get', 'https://open.bigmodel.cn/api/biz/v1/user/detail'],
    ['get', 'https://open.bigmodel.cn/api/biz/v1/account'],
    ['get', 'https://open.bigmodel.cn/api/paas/v4/user/balance'],
    ['post', 'https://open.bigmodel.cn/api/paas/v4/balance'],
  ];
  for (const [m, u] of cands) {
    const r = m === 'get' ? await get(u, bearer(ZP)) : await post(u, bearer(ZP), {});
    console.log(`[zhipu ${m} ${u.replace('https://open.bigmodel.cn', '')}] http=${r.status} ${r.json ? keys(r.json) : r.raw}`);
  }
}
if (DS) show('deepseek/balance', await get('https://api.deepseek.com/user/balance', bearer(DS)), (j) => j?.balance_infos?.[0]?.total_balance ?? null);
if (OR) show('openrouter/key', await get('https://openrouter.ai/api/v1/auth/key', bearer(OR)), (j) => j?.data?.limit_remaining ?? null);
