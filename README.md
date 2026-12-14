# dsh-quota-hub

DeepSeek Harness（DSH）额度聚合插件：**一个插件**聚合各家模型平台的免费额度 / 余额，宿主侧统一走 HTTP 路由，GUI 侧在输入框旁显示徽章 + 内联明细，并在模型下拉里追加聚合行。

- 插件包名：`@local/quota-hub`（宿主 + 客户端双端）
- 快照文件：`~/.dsh/state/quota-snapshot.json`（插件唯一写入路径）
- 密钥：**永不入库、永不进响应体**，只从环境变量 / `~/.dsh/secrets/` / `keysFile` 解析

## 目录

```
plugin/                 已装插件本体（link 到 profile 的 node_modules/@local/quota-hub）
  index.js              宿主半：查询编排 + 快照 + /quota /magicube 路由 + 定时刷新
  client.js             客户端半：composer.dock 徽章（内联展开明细）+ 模型下拉聚合行
  lib/providers.js      各家通道定义与归一化查询（modelscope/deepseek/openrouter/tokenhub/siliconflow/zhipu/qianfan）
  lib/tc3.js            腾讯云 CAM TC3-HMAC-SHA256 签名（TokenHub 只此一条路）
  lib/util.js           密钥解析 / 快照读写 / 脱敏 / 数字格式化
  cordis.patch.yml      插件自带的 patch 片段（安装工具用；插件自身不写 profile）
  locale/{zh,en}.json   市场条目文案（detail 指向 docs/DETAIL.md）
  docs/DETAIL.md        端点实测明细、路由、config 键、已知边界
tools/                  外部工具（只有这些脚本可以改 profile 文件）
  selfcheck-host.mjs    离线/真实自检：假 ctx + 假 webServer 驱动 apply()
  route-check.mjs       确认宿主半是否挂载（404=未装，401/200=已挂载）；端口自适应
  sync-model-names.mjs  把快照里的真实额度写进 profile 的模型名（默认 dry-run）
  modelscope-daily.mjs  每日魔粒：开首页触发登录奖励 + 复查余额（需浏览器登录态）
  probe-*.mjs           端点考古脚本（复现各家结论用）
  legacy/               成型前的历史脚本，仅存档（见 legacy/README.md）
```

## 安装（本机实测方式）

本机 DSH 安装的 `install_bundle` 不可用：它内部调 `D:\DSH\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs`，而 `D:\DSH\resources\runtime` 为空目录（`load_workspace_dependencies` 同时报 `primary runtime: runtime.json is missing`），且系统里没有 node / pnpm / npm / corepack。因此采用与旧插件一致的 **link checkout 手工接入**，效果等同（改文件即改已装插件，免重装）：

1. 建 Junction：`%USERPROFILE%\.dsh\profiles\desktop\node_modules\@local\quota-hub` → `<repo>\plugin`
2. profile `package.json`：`dependencies` 加 `"@local/quota-hub": "link:C:/Users/17584/Documents/dsh-quota-hub/plugin"`，`dsh.profile.bundles[]` 加 `"@local/quota-hub"`
3. profile `cordis.patch.yml` 末尾追加：
   ```yaml
   - id: quota-hub
     name: "@local/quota-hub"
     config:
       refreshMs: 300000
       ttlMs: 120000
       timeoutMs: 10000
   ```
4. 把旧的同类插件置 `disabled: true`（`free-quota-view` 与本插件占同一个 slot，必须互斥）
5. 改前先备份：`package.json.bak-quota-hub-<ts>`、`cordis.patch.yml.bak-quota-hub-<ts>`

DSH 会热读 patch：实测写入后 `list_plugins` 立刻出现 `include:quota-hub`（`fiberPhase: active`），无需重启；若你的版本不热读，`plugin_manager set_plugin {target:"quota-hub", enabled:true}` 触发 recompose，仍不行再重启 DSH。

日后修好运行时（补齐 `primary-runtime`），改用官方通道接管：`plugin_manager install_bundle target="<repo>\plugin"`（可能需要用户批准安装脚本），然后把上面手工改动回滚到备份文件。

## 宿主路由

GUI 同源页 CSP 为 `connect-src 'self'`，客户端只能打本机宿主，所以实时数字必须由宿主半代理。

| 路径 | 返回 |
|---|---|
| `GET /quota`、`GET /quota/summary` | `{ok,plugin,at,stale,snapshot,snapshotFile,counts,providers[]}`（快照优先） |
| `GET /quota?fresh=1`、`GET /quota/refresh` | 强制实时查询后返回（in-flight 去重，`ttlMs` 120s，路间最小间隔 8s） |
| `GET /quota/health` | `{ok:true,plugin,at,counts}` |
| `GET /magicube/balance[?fresh=1]` | 旧插件兼容口径 `{ok,status,balance,error,http,cached,at}` |
| 其他 | 404（带 routes 列表）；非 GET → 405，OPTIONS → 204 |

所有响应带 `cache-control: no-store`。匿名打 `http://127.0.0.1:<GUI_PORT>/quota/summary` 返回 **401 `unauthorized`**（宿主鉴权），这就是「已挂载」的判据；GUI 内 fetch 自带会话，能拿到 200。

> GUI 端口每次启动可能不同（实测遇到过 9004、10135）。`tools/route-check.mjs` 会按 `DSH_GUI_URL` → 9004 → 10135 → 8080 → 3000 顺序探测，也可直接传 base 或 `--cookie "<会话cookie>"` 复验 200 业务 JSON。

## 配置键（profile patch 的 `config`）

| 键 | 作用 |
|---|---|
| `refreshMs` | 宿主后台周期刷新间隔（默认 300000） |
| `ttlMs` | 快照新鲜期，过期才实时查（默认 120000） |
| `timeoutMs` | 单路查询超时（默认 10000） |
| `prefix` | 路由前缀（默认 `/quota`，`/magicube` 固定兼容） |
| `keys.{id}` | 各家 API Key（如 `keys.modelscope`） |
| `keysFile` / `secretsDir` | env 风格密钥文件 / 密钥目录 |
| `tencentCsv` | 腾讯云 `SecretKey.csv` 路径 |
| `disabled[]` / `enabled[]` | 关掉 / 只留指定通道 |
| `custom[]` | 自定义中转站：`{id,label,url,headers?,valuePath?,unit?,note?}`（自动 `custom:true`） |

密钥解析顺序：`config.keys[id]` → 环境变量（`MODELSCOPE_API_KEY` 等，再试 `QUOTA_<ID>_KEY`）→ `secretsDir/<id>.key|.txt` → `keysFile` / `secretsDir/api-keys.env` / `~/Downloads/dsh-free-models/api-keys.env`。腾讯云 AK/SK 走 `TENCENTCLOUD_SECRET_ID/KEY` → `config` → `secretsDir/SecretKey.csv` → `~/Downloads/SecretKey.csv`。

## 各家通道实测结论（细节与引用见 [DETAIL.md](plugin/docs/DETAIL.md)）

| 通道 | 结论 |
|---|---|
| 魔搭 ModelScope | ✅ `GET https://modelscope.cn/openapi/v1/magicubes/balance` + `Bearer ms-…` → `data.available_balance`（主口径） |
| 腾讯云 TokenHub | ✅ 只能 CAM 签名 `DescribeFreeTrialPackageList`（TC3）；OpenAI 兼容域 `/v1/balance` 全 404；`DescribeAccountOverview` = `InvalidAction` |
| DeepSeek / OpenRouter | ✅ 代码可用（`/user/balance`、`/api/v1/auth/key`），本机未配 key → `nokey` |
| 硅基流动 SiliconFlow | ⚠️ 官方 2026-08-14 下线用户余额接口：`/v1/user/info` 410（code 20092），国内外站一致 → `noapi` |
| 智谱 GLM | ⚠️ `/api/biz/v1/user/detail`、`/api/biz/v1/account` 返回 200 但 body `code:404 接口不存在`；`/api/monitor/usage/quota/limit` 需 Coding Plan → `noapi` |
| 百度千帆 | ⚠️ 余额属控制台 AK/SK OpenAPI，未内置签名 → `noapi`（可用 `custom[]` 自行接入） |

## 自检

```powershell
$env:ELECTRON_RUN_AS_NODE=1
$e="D:/DSH/DeepSeek Harness.exe"        # 本机无 node，用 DSH 自带 Electron 当 node
& $e tools/selfcheck-host.mjs           # 离线假 fetch 全链路（含快照、404/405/health、密钥泄漏检查）
& $e tools/selfcheck-host.mjs --live --summary
& $e tools/route-check.mjs              # 401/200 = 宿主半已挂载；404 = 未装
& $e tools/sync-model-names.mjs         # 模型名同步 dry-run；加 --write 落盘（自动备份）
```

## 已知边界

- 渲染层无法自证：本机没有浏览器控制工具，GUI 里徽章 / 明细 / 聚合行的实际显示需刷新页面人工确认。
- 每日「领魔粒」需要浏览器登录态，插件只做只读余额查询；领取由 `tools/modelscope-daily.mjs` + 定时任务完成。
- 模型下拉 slot 是 list 注册，只能追加聚合行，无法逐模型显示各自余额（逐模型数字走 `tools/sync-model-names.mjs` 写进模型名）。
- **模型名里的数字要重启 DSH 才在模型列表生效**：模型列表是 LLM 插件启动时读的静态配置，patch 改名当天不热更。数字也只在该脚本运行时刷新，所以本机挂了每日定时任务跑 `--live --write`，最坏滞后一天 + 一次重启。
- 数字换个新鲜口径要等宿主快照刷新（`ttlMs` 120s / 后台 `refreshMs` 300s）；`sync-model-names.mjs --live` 会强制刷新后再读，避免拿到旧值。
- `conversation.composer.dock` 里 fixed overlay 会被裁切，明细采用内联展开（maxWidth 560 / maxHeight 260）。
