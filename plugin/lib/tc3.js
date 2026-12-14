// 腾讯云 CAM TC3-HMAC-SHA256 签名（只读接口用）。自研实现，无第三方 SDK 依赖。
// 文档：https://cloud.tencent.com/document/api/598/141641 系列；TokenHub 免费体验包见
// https://cloud.tencent.com/document/product/598/141641
import crypto from 'node:crypto';

const sha = (b) => crypto.createHash('sha256').update(b, 'utf8').digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d, 'utf8').digest();

export function tc3Request(opts, payload, fetchImpl) {
  const { service, host, version, region, action, secretId, secretKey, timeoutMs } = opts;
  const t = Math.floor(Date.now() / 1000);
  const date = new Date(t * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';
  const body = JSON.stringify(payload || {});
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = [
    'POST', '/', '',
    `content-type:${contentType}`,
    `host:${host}`,
    `x-tc-action:${String(action).toLowerCase()}`,
    '', signedHeaders, sha(body),
  ].join('\n');
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = ['TC3-HMAC-SHA256', String(t), credentialScope, sha(canonicalRequest)].join('\n');
  const signature = hmac(
    hmac(hmac(hmac('TC3' + secretKey, date), service), 'tc3_request'),
    stringToSign,
  ).toString('hex');
  const headers = {
    'Content-Type': contentType,
    'X-TC-Action': action,
    'X-TC-Version': version,
    'X-TC-Timestamp': String(t),
    'X-TC-Region': region,
    Authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  const init = { method: 'POST', headers, body };
  if (timeoutMs && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(timeoutMs);
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!doFetch) return Promise.reject(new Error('no fetch in host runtime'));
  return doFetch('https://' + host + '/', init).then(async (res) => {
    const j = await res.json().catch(() => null);
    const resp = j && j.Response ? j.Response : { Error: { Code: 'HTTP_' + res.status, Message: 'HTTP ' + res.status } };
    if (resp.Error) {
      const e = new Error((resp.Error.Code || 'CamError') + (resp.Error.Message ? ': ' + resp.Error.Message : ''));
      e.code = resp.Error.Code;
      e.requestId = resp.RequestId || '';
      throw e;
    }
    return resp;
  });
}

export const TOKENHUB = {
  service: 'tokenhub',
  host: 'tokenhub.tencentcloudapi.com',
  version: '2026-03-22',
  region: 'ap-guangzhou',
};

export async function tokenhubFreeTrialPackageList(config, creds, fetchImpl) {
  const base = {
    ...TOKENHUB,
    version: (config && config.tokenhub && config.tokenhub.version) || TOKENHUB.version,
    region: (config && config.tokenhub && config.tokenhub.region) || TOKENHUB.region,
    secretId: creds.id,
    secretKey: creds.key,
    timeoutMs: (config && numOr(config.timeoutMs)) || 10000,
  };
  const collect = async (payload) => {
    const first = await tc3Request({ ...base, action: 'DescribeFreeTrialPackageList' }, payload, fetchImpl);
    if (first.Error && first.Error.Code === 'UnknownParameter') {
      const retry = await tc3Request({ ...base, action: 'DescribeFreeTrialPackageList' }, {}, fetchImpl);
      return retry.FreeTrialPackageSet || [];
    }
    const set = first.FreeTrialPackageSet || [];
    const total = first.TotalCount || set.length;
    if (set.length >= total) return set;
    const pages = Math.ceil((total - set.length) / 100);
    const rest = await Promise.all(Array.from({ length: pages }, (_, i) =>
      tc3Request({ ...base, action: 'DescribeFreeTrialPackageList' }, { Limit: 100, Offset: set.length + i * 100 }, fetchImpl)
        .then((r) => r.FreeTrialPackageSet || []).catch(() => [])));
    return set.concat(...rest);
  };
  return collect({ Limit: 100, Offset: 0 });
}

function numOr(v) {
  return typeof v === 'number' && isFinite(v) ? v : 0;
}
