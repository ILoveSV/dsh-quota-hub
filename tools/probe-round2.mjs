// 第二轮探测：智谱控制台额度端点 / 硅基流动国际站 / TokenHub CAM 接口
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';

const T = 12000;
const bearer = (k) => ({ authorization: 'Bearer ' + k, accept: 'application/json' });

async function call(label, url, opts) {
  try {
    const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(T) }, opts));
    const t = await r.text();
    console.log('=== ' + label + ' http=' + r.status);
    console.log(t.slice(0, 900));
    console.log('');
  } catch (e) {
    console.log('=== ' + label + ' ERR ' + String((e && e.message) || e) + '\n');
  }
}

const ZP = process.env.ZHIPU_API_KEY || '';
const SF = process.env.SILICONFLOW_API_KEY || '';

if (ZP) {
  await call('zhipu query-customer-account-report', 'https://open.bigmodel.cn/api/biz/account/query-customer-account-report', {
    method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, bearer(ZP)), body: '{}',
  });
  await call('zhipu monitor usage quota limit', 'https://open.bigmodel.cn/api/monitor/usage/quota/limit', { headers: bearer(ZP) });
  await call('zhipu biz/v1/subscription/info', 'https://open.bigmodel.cn/api/biz/v1/subscription/info', { headers: bearer(ZP) });
}
if (SF) {
  await call('siliconflow INTL user/info', 'https://api.siliconflow.com/v1/user/info', { headers: bearer(SF) });
}

// ── TokenHub CAM TC3 ──
const HOST = 'tokenhub.tencentcloudapi.com', SERVICE = 'tokenhub', VERSION = '2026-03-22', REGION = 'ap-guangzhou';
function cred() {
  let id = process.env.TENCENTCLOUD_SECRET_ID, key = process.env.TENCENTCLOUD_SECRET_KEY;
  if (id && key) return { id, key };
  const p = process.env.TOKENHUB_CSV || (os.homedir() ? os.homedir() + '/Downloads/SecretKey.csv' : '');
  if (!p || !fs.existsSync(p)) return { id: '', key: '' };
  const line = (fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)[1] || '');
  const c = (s) => (s || '').replace(/[^\x20-\x7e]/g, '').trim();
  const q = line.split(',');
  return { id: c(q[0]), key: c(q[1]) };
}
const sha = (b) => crypto.createHash('sha256').update(b, 'utf8').digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d, 'utf8').digest();
async function tc3(action, payload = {}) {
  const { id: SID, key: SKEY } = cred();
  const t = Math.floor(Date.now() / 1000);
  const date = new Date(t * 1000).toISOString().slice(0, 10);
  const ct = 'application/json; charset=utf-8';
  const body = JSON.stringify(payload);
  const sh = 'content-type;host;x-tc-action';
  const cr = `POST\n/\n\ncontent-type:${ct}\nhost:${HOST}\nx-tc-action:${action.toLowerCase()}\n\n${sh}\n${sha(body)}`;
  const cc = `${date}/${SERVICE}/tc3_request`;
  const sts = `TC3-HMAC-SHA256\n${t}\n${cc}\n${sha(cr)}`;
  const sig = hmac(hmac(hmac(hmac('TC3' + SKEY, date), SERVICE), 'tc3_request'), sts).toString('hex');
  const res = await fetch('https://' + HOST + '/', {
    method: 'POST',
    headers: {
      'Content-Type': ct, 'X-TC-Action': action, 'X-TC-Version': VERSION,
      'X-TC-Timestamp': String(t), 'X-TC-Region': REGION,
      Authorization: `TC3-HMAC-SHA256 Credential=${SID}/${cc}, SignedHeaders=${sh}, Signature=${sig}`,
    },
    body,
  });
  const j = await res.json().catch(() => ({}));
  return j.Response ?? { Error: { Code: 'HTTP_' + res.status } };
}
for (const [action, payload] of [['DescribeFreeTrialPackageList', {}], ['DescribeModelList', { Limit: 20, Offset: 0 }], ['DescribeAccountOverview', {}]]) {
  try {
    const r = await tc3(action, payload);
    console.log('=== tokenhub ' + action);
    console.log(JSON.stringify(r).slice(0, 1200));
    console.log('');
  } catch (e) {
    console.log('=== tokenhub ' + action + ' ERR ' + String((e && e.message) || e) + '\n');
  }
}
