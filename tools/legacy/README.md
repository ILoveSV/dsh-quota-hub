# legacy/ — 历史考古脚本（已被取代，仅存档）

这些脚本属于 quota-hub 成型之前的探索阶段，保留用于复现结论与对照，**不再是主链路**：

| 文件 | 状态 | 说明 |
|---|---|---|
| `all-quota-sync.mjs` | ⛔ 被 `../sync-model-names.mjs` 取代 | 早期一次性同步脚本（写死通道映射，无 `--live`/dry-run） |
| `tokenhub-quota.mjs` / `tokenhub-quota.ps1` 思路 | 📚 保留 | TokenHub CAM `DescribeFreeTrialPackageList` 的独立查询器，输出人类可读报表；插件内实现见 `plugin/lib/providers.js` + `plugin/lib/tc3.js` |
| `tokenhub-quota.md` | 📚 保留 | 2026-12-13 的体验包全量快照（69 条目 / 35 已领 / 34 未领），佐证 DETAIL.md 的 TokenHub 结论 |
| `check-quota-view.mjs` | ⛔ 老插件专用 | 检查旧 `free-quota-view`（已被 quota-hub 取代并停用），路径写死旧 workspace，仅存档 |
| `magicube-route-check.mjs` | ⛔ 被 `../route-check.mjs` 取代 | 只打 `/magicube/balance` 单路径的最小探针 |

注意：`tokenhub-quota.mjs` 与 `check-quota-view.mjs` 内含本机绝对路径（CSV / 旧 workspace），在别的机器上需改 `TOKENHUB_CSV` 环境变量或路径参数。
