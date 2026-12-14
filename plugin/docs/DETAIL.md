# 额度聚合（@local/quota-hub）

把多家模型服务的**免费额度 / 余额**聚合成一个入口，显示在 DSH 输入框下方的停靠区和模型下拉菜单里。

## 组成

- **宿主半 `index.js`**：按注册表并发查询各家权益接口，密钥只留在 Node 侧；结果归一化后写入 `~/.dsh/state/quota-snapshot.json`，并在同源 `webServer` 上挂载路由。
- **界面半 `client.js`**：只请求同源 `/quota/summary`（GUI 页面 CSP 为 `connect-src 'self'`，直连外域必被拦），停靠区徽章点击后内联展开逐路明细。

## 通道状态（2026-12-14 本机实测）

| 通道 | 口径 | 状态 | 依据 |
| --- | --- | --- | --- |
| 魔搭 ModelScope | 魔粒余额 | ✅ 可用 `GET /openapi/v1/magicubes/balance` → `data.available_balance` | 实测 200 |
| 腾讯云 TokenHub | 免费体验包（每模型 100 万 token / 365 天） | ✅ 可用 CAM `DescribeFreeTrialPackageList`（TC3 签名） | [官方文档](https://cloud.tencent.com/document/product/598/141641) |
| DeepSeek 官方 | 按量余额 | ⚪ 代码就绪，需 `DEEPSEEK_API_KEY` | `GET /user/balance` |
| OpenRouter | Key 级 limit/usage | ⚪ 代码就绪，需 `OPENROUTER_API_KEY` | `GET /api/v1/auth/key` |
| 硅基流动 | 现金余额 | ❌ 无可用接口 | 官方 `GET /v1/user/info` 已于 2026-08-14 下线且暂无替代 API（[CodexBar 记录](https://github.com/steipete/codexbar/blob/a26ca57b518667a659d69524c473af2735069612/docs/siliconflow.md)、[同类插件说明](https://www.npmjs.com/package/dsh-whale-widget?activeTab=versions)）；实测国内站/国际站均返回 410 `code 20092` |
| 智谱 GLM | 现金余额 / Coding Plan 配额 | ❌ 无公开 API-Key 接口 | 实测 `api/biz/v1/*` 返回 `code 404 接口不存在`，`api/monitor/usage/quota/limit` 需 Coding Plan（返回“当前用户不存在coding plan”），`api/biz/account/query-customer-account-report` 需浏览器会话 cookie（返回 `code 500 系统异常`，[来源](https://github.com/yetone/magpie/commit/b967b162084b48dd95daac463713961164c6a6e0)） |
| 百度千帆 / 阿里云百炼 / 火山方舟 | 云平台 AK/SK OpenAPI | ❌ 未内置签名 | 同 [dsh-whale-widget 说明](https://www.npmjs.com/package/@tuweizhi/dsh-whale-widget)；可通过 `config.custom` 自行接入 |

查询不到的通道显示 `—` 并给出原因，**不用估算值填充**。

## 路由

- `GET /quota/summary` — 聚合结果（`?fresh=1` 绕过 TTL 缓存）
- `GET /quota/refresh` — 强制刷新后返回同一结构
- `GET /quota/health` — 存活检查
- `GET /magicube/balance` — 旧版兼容（映射到 modelscope 通道）

## 配置（写在插件行的 `config` 里）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `refreshMs` | 300000 | 后台自动刷新间隔 |
| `ttlMs` | 120000 | 快照视为新鲜的时长；过期时请求会触发后台刷新 |
| `timeoutMs` | 10000 | 单次上游请求超时 |
| `enabled` / `disabled` | — | 通道白名单 / 黑名单（按 id） |
| `secretsDir` | `~/.dsh/secrets` | 逐通道密钥文件目录（`<id>.key`） |
| `keysFile` | `<secretsDir>/api-keys.env` | `KEY=value` 形式的密钥表 |
| `keys` | — | 直接写在配置里的密钥（不推荐，会进 profile 文件） |
| `snapshotFile` | `~/.dsh/state/quota-snapshot.json` | 快照落盘路径 |
| `tencentCsv` | `~/.dsh/secrets/SecretKey.csv` → `~/Downloads/SecretKey.csv` | CAM 密钥 CSV 兜底 |
| `tokenhub` | `{version:"2026-03-22",region:"ap-guangzhou"}` | CAM 接口版本/地域 |
| `custom` | `[]` | 自定义通道：`{id,label,url,paths:[…],unit,env,authScheme,note}` |

密钥解析顺序：`config.keys[id]` → 环境变量 → `secretsDir/<id>.key` → `keysFile`。任何密钥都不会出现在路由响应、快照文件或日志里（错误文本经脱敏）。

## 已知边界

- 每日自动领魔粒需要浏览器登录态，不在插件内做；见仓库 `tools/modelscope-daily.mjs` 与定时任务。
- 模型下拉是「列表型」槽位，只能追加条目，无法给每个模型行单独挂余额；逐模型额度请走模型名文案通道（`tools/sync-model-names.mjs`，需用户手动执行，因为它改写 profile 的补丁文件）。
- 本插件不写 profile 的 `package.json` / `cordis.patch.yml`。
