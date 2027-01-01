# 上下文压缩选项

> 给 DeepSeek Harness（DSH）一张可检查、可纠正、可存档的**上下文保留优先级榜**。
> 适用并实测于 DSH **0.4.0-rc.2** · 当前版本 **1.5.0**（[GitHub Release v1.5.0](https://github.com/JY129279/dsh-context-compression-options/releases/tag/v1.5.0)） · MIT · [更新日志](CHANGELOG.md) · [更新与发布文档](docs/UPDATE.md) · [接口文档](docs/API.md)

> **1.4.0 适配 DSH 0.4.0-rc.2：** 溢出恢复从已移除的 `agent/request-error` 迁到 `agent/request-finish`；五份预设接管补丁按新版本官方预设重新生成，并保留同组的 `tool-result-pruner`。详见 [CHANGELOG](CHANGELOG.md)。

对话变长后，DSH 会压缩旧上下文。这个插件让你在压缩前决定**什么绝不能丢、什么只需留结论和归档位置、什么可以丢掉**：它接管压缩后端，把按优先级重建的卡片真正送入下一次模型请求，并在替换前把原文存成独立的校验快照。

它适合希望长期使用同一个会话、又不想让“必须保留的要求/权限边界/当前待办”在自动摘要里悄悄消失的人。

![上下文压缩选项：重要等级榜](screenshots/01-priority-board.png)

## 能做什么

| 能力 | 实际行为 |
|---|---|
| **会话内优先级榜** | 在会话顶部新增「上下文压缩选项」页签。只列可信用户的输入（要求、追问、纠正、排队消息、附件引用），一行一条、正文最多两行；右侧常驻等级选择、定位、展开。 |
| **S / A / B / C / D** | S 硬约束原文逐字保留；A 保留当前行动的原文摘录和用户手写备注，不自动推断状态/触发/下一步/负责人；B 留一句结论与归档位置，模型不能直接读取；C 背景只留短线索；D 不进重建上下文。自动初判纯本地、无需额外模型；手定等级和备注优先，可随时恢复自动。 |
| **等级悬停预览** | 鼠标移到（或用键盘聚焦）榜头任一 `S/A/B/C/D` 计数，即弹出该级的保留程度档位、规则和脱敏预估内容：S 原文、A 原文摘录与备注、B 的结论、C 的线索、D 的零写入；同时标出预算不足而省略、已回退不参与和保留预览被预算阻止。内容来自与真实重建卡相同的渲染器，界面预览始终脱敏，是对当时榜单/预算的预估而非对模型所见内容的保证。预览卡顶部有「黑色蒙版不透明度」滑杆（20%–100%，默认 100%）：只调卡片纯黑背景的不透明度，100% 为纯黑、完全不透明，降低数值只让背景变透，文字与描边保持不透明；五级实时同步，偏好保存在本机，「恢复默认」回到 100%。 |
| **新旧决定** | 能识别明确的新值或取消，把被取代的旧决定降为历史 B，避免过期端口、路径、版本继续冒充当前状态。 |
| **精确定位** | 点「定位」切回对话，分页加载后按稳定消息键找到原输入，向 DSH 对话滚动容器发送阅读意图并直接定位；**只有实际矩形进入可视区才报告成功**并高亮。 |
| **压缩前存档** | 真正替换前先冻结当前活跃原文、用户条目、标注与恢复状态，写独立 JSON。带版本、序号、时间、SHA-256、大小与到期时间；密钥形态值脱敏，含脱敏副本只读不可回退。 |
| **到期提醒与延期** | 默认保存 7 天、提前 24 小时提醒；到期不静默删除。可自定义延期、稍后提醒、清理到期副本，查看/回退不自动续期。提醒弹窗可一键关闭，只收起当前这一组提醒，不修改快照；新增通知或进入已到期状态后会再次提示。 |
| **一键删除全部过往备份** | 压缩前存档页与到期提醒弹窗都提供入口；点击后先打开二次确认弹窗。确认后删除本插件的外置快照文件与索引项（存档页仅当前对话，提醒弹窗为全部对话），包括未到期、可回退的副本；不改原始 DSH 会话日志、当前上下文或标注。 |
| **快照目录设置** | 在「插件 → 上下文压缩选项」查看真实可写路径；改目录可选保留旧引用（keep）或逐份校验复制迁移（migrate），旧副本保留，失败回滚设置。 |
| **同会话回退** | 空闲且工具配对平衡时可恢复到选定快照；先警告影响与外部副作用，再冻结当前状态为安全副本，在同一会话追加恢复卡。 |
| **官方源热更新** | 1.1.0 新增。从本项目官方 GitHub Release 检查稳定版，核对 SHA-256、包身份与归档安全，再原子替换已安装文件并由 DSH HMR 在运行中加载新 Host/Client；详见 [热更新](#热更新)。 |

## 安装

要求 **DSH 0.4.0-rc.2**（其他版本未实测；随附 preset 覆盖由该版本生成）。

- **推荐安装方式**：在 DSH「插件」中搜索或添加本插件；也可从 [Releases](https://github.com/JY129279/dsh-context-compression-options/releases) 下载版本化 tgz / `latest.tgz`，在「插件 → 添加插件」选本地包。
- **命令行**：
  ```powershell
  dsh plugin --profile <profile> add <tgz 或 GitHub Release URL>
  ```
  安装或升级后重启/重载该 profile；之后的小版本可由插件自身热更新。
- **本地开发**：`dsh plugin --profile <测试profile> add E:\Work\dsh-context-compression-options`。Host 代码由 DSH HMR 重新加载；只改浏览器端 `client.js` 时重新打开页面即可。
- 安装后打开任意会话，顶部应出现「上下文压缩选项」。首次启用会回填全部既有用户输入，无需重发旧消息，也不改原会话日志来生成榜单。

## 热更新

启用后榜头显示当前版本、更新状态与「检查更新 / 立即热更新」按钮。`cordis.patch.yml` 默认关闭后台检查与自动安装，要使用需显式开启：

```yaml
hotUpdate: true
autoInstallUpdate: false
updateCheckIntervalHours: 6
```

| 环节 | 实现 |
|---|---|
| 检查 | 仅访问官方仓库 `JY129279/dsh-context-compression-options` 的 GitHub `releases/latest`；只接受 `vX.Y.Z` 稳定版，只升级到比当前更高的版本，不降级、不安装预发布。启动约数秒后检查一次，此后按间隔；手动按钮强制重查。 |
| 校验 | 必须同时取得 GitHub API 的资产摘要（若提供）与 `SHA256SUMS.txt`，两者须一致且匹配下载字节。gzip/tar 在内存中检查校验和、大小上限、路径与条目类型；拒绝越界路径、链接、重复/截断条目、错误包名/版本或缺少 Host/Client 的包。校验失败不触碰当前插件。 |
| 暂存 | 只写入 `DSH_HOME/dsh-context-compression-options/updates/`，不写系统目录，不修改会话、标注、快照或快照目录设置。 |
| 热替换 | 仅当当前插件位于已安装的 `node_modules/<包名>` 时：把校验后的文件解压到同目录兄弟暂存目录，原子改名旧安装为备份，再将新版换入；把 profile 的依赖引用更新为对应官方版本 URL，最后调用 DSH `hmr.runExclusive(() => hmr.reconcileProfile([]))`。DSH HMR 检测安装文件变化，停止旧 fiber、逐出模块并导入新文件，浏览器同页热替换。**不在运行中卸载并重装同名包**，因为那样会复用旧 Loader 命名空间。 |
| 结果确认 | **旧实例不能自己宣布成功**：替换前把目标版本、attemptId、进程号写入更新状态；新版本构造时核对“当前版本 == 目标版本且同进程”才原子标记为「已热更新，无需重启」，并清理备份。旧闭包只轮询这个确认或回滚。 |
| 降级与恢复 | 只有新版构造确认才保留新文件；若 HMR 报错或迟迟未确认，原子恢复旧安装目录与 profile 依赖引用，再请求 HMR 载回旧版并显示失败。宿主未启用 HMR 时交给官方 Plugin Manager 安装，并明确显示「重启后生效」，不谎称已热生效。 |

**边界**：真正的进程内热更新需要 DSH HMR；源码 checkout 目录不会被就地覆盖，无 HMR 时只能装好待重启。它更新的是已安装的本插件包，不升级 DSH 本体，也不会替其它插件做热更新。GitHub 请求失败、限流、摘要冲突、包激活失败均保留或恢复可用旧版，并在榜头显示原因。Node 24+ 会把系统受信根并入默认 CA 集以兼容受管机器的 TLS 检查，不会关闭证书验证。

热更新只访问官方 GitHub Release；不发送会话、标注或快照。默认 `hotUpdate: false`、`autoInstallUpdate: false`：不后台检查也不安装。建议先只开 `hotUpdate: true`，由用户确认后再点「立即热更新」。该校验只能核对发布渠道与字节完整性，不能替代对维护者发布账号的信任判断。

完整的状态机、各校验环节、失败恢复和发布新版本清单见 [docs/UPDATE.md](docs/UPDATE.md)。

真实隔离验收：同一 DSH 进程内先由启动检查把已安装的 `v1.1.0` 自动切到测试构建 `v1.1.1`，随后在浏览器点击「检查更新 → 立即热更新」把 `v1.1.1` 切成 `v1.1.2`。HMR 接管后 Host health 与页面榜头均显示新版本、仍为同一标签页且注入的 `window` 标记未丢失（没有整页刷新）；原进程 PID 不变，7 个既有插件状态文件哈希不变，暂存/备份目录无残留。测试构建仅改版本字段，更新源为本机回环 Release 形状，未用假 HMR。原始摘要与实测轨迹见 [hot-update-acceptance-report.json](docs/evidence/hot-update-acceptance-report.json)。定位修复的三个真实滚动时间线见 [locate-regression-report.json](docs/evidence/locate-regression-report.json)。

正式发布渠道实机验收：已安装的 `v1.3.0` 从本项目官方 GitHub Release 更新到 `v1.3.1`，在 `2026-12-25T11:22:58.605Z` 由同一 DSH 进程（PID 13168）确认接管。回执为 `updated`、`hmr-file-swap`、备份已清理；profile 引用指向官方 `v1.3.1` tgz，包摘要与 GitHub 资产一致，已安装 `client.js` 与带标签源码的 SHA-256 同为 `c98a28e6…49644b`。在安装后的桌面界面复查：鼠标悬停在 S 等级上打开预览卡，默认 100% 为纯黑不透明；调到 63% 只让背景蒙版变透，文字与描边保持不透明；点「恢复默认」回到纯黑不透明的 100%。回执、哈希与观察范围见 [v1.3.1-runtime-verification.json](docs/evidence/v1.3.1-runtime-verification.json)；五级计算样式、刷新后保留与恢复默认见 [mask-opacity-report.json](docs/evidence/mask-opacity-report.json)。

## 一次压缩如何发生

1. 自动压力/溢出监听或手动 `/compact` 进入本插件 `PriorityCompactionEngine`。
2. 选择可替换的旧范围，保留受保护 head 与尽量原样的近期尾窗，不切开工具调用/结果配对。
3. 从完整追加日志读取可信用户输入，应用自动分级、手定覆盖、备注与新旧决定，组装重建卡。
4. 预算门校验：S 或 S+A 必需内容超预算时报告冲突且不改上下文；S 原文不逐字出现时完整性门拒绝提交。
5. 真正替换前冻结独立快照；随后通过普通压缩事务追加重建卡。DSH 的 `deriveMessages()` 把结果放入下一次实际模型请求。

真实隔离 DSH + 本机回环仿真 provider 捕获的 `/v1/messages` 摘要见 [actual-provider-request-summary.json](docs/evidence/actual-provider-request-summary.json)：压缩后第一条 `user` 是优先级重建卡，其后是未改写的原生 `assistant` 尾窗；脱敏值与 D 内容不在卡内。

### 接管范围

DSH 0.4.0-rc.2 的 Web 组合把压缩后端放在随附 presets 中。本包用声明式 bundle patch：

- 根 `cordis.patch.yml` 禁用原生 `compaction-basic`、启用根 `/compact` 并插入本插件；
- `presets/takeover-*.patch.yml` 由 `scripts/sync-presets.mjs` 从已安装的官方 `standard / chat / ptc / minimal / cordis` 定义生成，仅移除隔离组里的 `compaction-basic` / `command-compact` 行（同组的 `tool-result-pruner` 等行保留），让它们解析到根优先级服务。

不修改 DSH 安装目录或手改 profile。若你在自己的 profile 后层重新挂载原生后端或覆盖回原生，那些 Agent 仍走原生；升级 DSH 后应重新同步 preset 并复测。

## 回退的准确含义

「原地回退」恢复的是**插件冻结并重建的语义状态**，不是逐消息无损还原原生上下文：

- 同一 `sessionId`、不 fork、不重写原始追加日志；恢复以一个恢复型 checkpoint（单条 `user` 恢复卡）进入活跃 surface，旧 assistant/tool 节点不会重新变成多个原生角色节点。
- 外部副作用（写文件、执行命令、发消息、Git 提交、发布等）不会撤销，也不自动重跑任务或重发被移出的输入。
- 只有空闲、工具配对平衡、没有活跃 compaction 锁且快照校验通过、未脱敏的会话可回退；动作前先冻结当前状态为 `safety-rollback` 安全副本，失败保留原状态。
- 被移出的用户输入仍留在榜单历史中并标为「已回退 · 不再进入模型」，未来重建不会把它复活。

## 配置与本地数据

`cordis.patch.yml` 默认值：

| 字段 | 默认 | 含义 |
|---|---:|---|
| `snapshotDirectory` | `''` → `DSH_HOME/dsh-context-compression-options/snapshots` | 快照目录，推荐在设置页迁移 |
| `defaultRetentionDays` | `7` | 新快照保存天数，1–3650 |
| `reminderLeadHours` | `24` | 提前提醒小时数，1–720 |
| `autoCompaction` | `true` | 自动压力/溢出监听 |
| `autoThresholdTokens` | `120000` | 自动 `pressure` 的估算总 token 阈值 |
| `rebuildBudgetTokens` | `12000` | 重建卡预算；S/A 必需内容超预算报冲突，不截断 S |
| `recentTailTokens` | `6000` | 保留近期原文的预算；0 仅保留最后一个平衡尾节点 |
| `hotUpdate` | `false` | 显式 `true` 才启用官方源检查和热更新；默认不访问更新源 |
| `autoInstallUpdate` | `false` | 显式 `true` 才在后台检查发现并校验新包后自动排队安装；默认由用户确认安装 |
| `updateCheckIntervalHours` | `6` | 后台检查间隔（1–168 小时） |

插件自有状态位于 `DSH_HOME/dsh-context-compression-options/`：`settings.json`、`index.json`、`annotations/<sessionId>.json`、`updates/state.json` 与暂存的更新 tgz。升级/热更新不迁移或删除这些数据。配置字段通过 bundle patch 修改；榜头按钮和设置页负责日常操作。

## 隐私与安全

- 榜单、标注、快照、回退与设置都在本机；**没有遥测、没有外部模型调用**。只有开启热更新时，Host 会访问官方 GitHub Release API 与附件；实际模型请求仍由 DSH 按其 provider 设置发出，插件不代理。
- 插件榜单/快照/备注会把常见密钥形态值替换为 `[REDACTED:…]`；含脱敏副本只读不可回退。S 原文进入模型上下文时保持逐字直通（这是保留硬约束的目的），但不会把未脱敏值写入插件外置快照。
- 快照、标注、会话 ID 均校验格式与路径边界；查看快照只读、不执行其中内容；下载用附件响应 + `nosniff`。
- 更新包须同时通过发布摘要、GitHub 资产摘要、gzip/tar 校验和与包身份检查；只有官方仓库的稳定版本链接可通过，不安装任意镜像或降级包。

## 验证

```powershell
npm ci
npm test
```

当前版本 **77 项自动化测试全部通过**（`npm test`，Node v26.15.0）：包括 S/A/B/C/D 分级、极性与新旧决定、手定/备注/脱敏、真实 DSH 内存服务上的压缩与自动压力入口、`agent/request-finish` 溢出恢复只对上下文超窗重试一次、预算/完整性门、注入估算器贯穿可选条目与页脚、A 不再输出推断字段、脱敏预览弱化承诺、快照原子写入与篡改拒绝、到期/延期/关闭/清理边界、一键删除全部过往备份、目录迁移回滚、同会话回退/安全副本、定位几何确认、等级悬停的逐条脱敏投影/预算省略/凭据隔离/静态渲染、纯黑蒙版只调背景且文字保持不透明、蒙版偏好的实时同步/持久化/越界夹紧及存储异常回退，以及热更新的版本比较、摘要双源校验、恶意归档、错误包身份、HMR 成功、无 HMR 重启降级、失败自动恢复、重启状态区分及更新默认不自动。1.5.0 为本轮功能更新，新增归档与提醒弹窗的一键删除过往备份，以及提醒弹窗的一键关闭。

隔离真实 DSH Web UI 验收材料见 [docs/evidence](docs/evidence) 与 [docs/FEASIBILITY.md](docs/FEASIBILITY.md)：实际 provider 请求、压缩/回退、设置迁移、到期提醒和定位回归均由浏览器自动化驱动，截图位于 `screenshots/`。仓库内的界面截图是 1.0.x 的历史基线，画面不含后来的版本/热更新控件与悬停蒙版滑杆，未冒充 1.3.1 截图；1.3.1 的界面验收见 [v1.3.1 实机记录](docs/evidence/v1.3.1-runtime-verification.json) 和 [蒙版自动化报告](docs/evidence/mask-opacity-report.json)。1.3.2 是逻辑、预算与默认边界修复，未重做桌面验收。

## 已知边界

1. 回退是恢复卡语义恢复，不是原生上下文逐消息无损还原；若必须恢复多个原生角色节点，本插件不满足该更强目标。
2. 自动压力路径在真实 DSH 服务栈上集成测试，隔离 GUI 端到端实测走真实 `/compact`；未声称在真实云端模型上跨过自动阈值。
3. 自动分级是本地确定性启发式，不调用 LLM；复杂语义可能误判，请用逐条手定额纠正。重建卡不保留原模型对旧工具的长篇推理，B/C 细节需回原日志或快照查。
4. 没有可替换的平衡范围时返回空操作/报错，不改上下文；原生压缩快照不读取、不冒充可回退。
5. 热替换依赖 DSH 0.4.0-rc.2 的 HMR 模块替换机制；无 HMR 时调用官方 `pluginManager` 装好待重启，二者都不可用时只保留校验下载与发布页提示。旧版恢复失败的最终兜底是从官方 Release 手动重装。
6. 仅对 DSH 0.4.0-rc.2 实测；其他 DSH 版本、用户后层覆盖回原生后端、自定义 preset 不在已验证范围。

## 许可与发布

MIT，见 [LICENSE](LICENSE)。产品定位见 [PRODUCT.md](PRODUCT.md)，详细变更见 [CHANGELOG.md](CHANGELOG.md)，更新/排错与发布清单见 [docs/UPDATE.md](docs/UPDATE.md)，HTTP、配置、状态及内部模块接口见 [docs/API.md](docs/API.md)，源码依据与边界见 [docs/FEASIBILITY.md](docs/FEASIBILITY.md)。

- GitHub Releases 提供版本化 tgz、稳定别名 `dsh-context-compression-options-latest.tgz`、`SHA256SUMS.txt` 与 `release-manifest.json`，也是热更新的唯一官方来源。
- dshmarket 收录通过 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/26360) 的目录 PR 完成。上游对新仓库有创建满 1 天的硬门槛。截至 `2026-12-27T00:02:01Z`：PR check 与 Submission gate 均已通过，PR 已于 `2026-12-26T19:46:25Z` 合并，上游 `main` 生成的中英文 README 已包含本插件；但市场读取的 npm 目录包 `dsh-plugin-catalog@2026.1226.41232` 仍不含本条目，官网部署运行尚在观察中，因此当前状态是**提交已合并、待目录发布，仍不能称作市场已上架**。实际状态与证据见 [docs/evidence/dshmarket-submission-status.json](docs/evidence/dshmarket-submission-status.json) 与 PR 页面。
