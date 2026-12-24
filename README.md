# 上下文压缩选项

> **DSH 插件 · [dsh-context-compression-options](https://github.com/JY129279/dsh-context-compression-options)**  
> 适用并实测于 DeepSeek Harness **0.3.0-rc.2** · 本地优先 · 无遥测 · 不发送任何密钥或会话内容

把“压缩上下文”从一次不可见的模型摘要，变成一张用户可检查、可纠正、可回退的**上下文保留优先级榜**。它不是换一段总结提示词：插件以 DSH 官方 `CompactionEngine` 服务的形式替代原生压缩后端，提交的重建卡与近期尾窗是**模型下一次请求实际收到的消息**。

## 结论先行：带边界/降级的 PARTIAL

| 层面 | 判定 | 实际证据 |
|---|---|---|
| 替代原生压缩后端，影响真实模型请求 | **GO，实测通过** | 在隔离真实 DSH 0.3.0-rc.2 Web 实例中安装本 bundle，通过真实 UI `/compact` 执行替换；本机回环 Messages 仿真 provider 捕获到实际 `POST /v1/messages`，其第一条 `user` 消息就是优先级重建卡，第二条是未改写的近期原生 `assistant` 尾窗。 |
| 压缩前冻结、校验、到期、延期、清理、目录迁移 | **实测通过** | 独立带版本/SHA-256 的外置快照；真实设置页拒绝无效路径并保留旧设置，校验复制迁移 3 份快照且保留旧副本，隔离实例重启后设置仍生效；合并提醒、显式延期与只删指定副本均实测。 |
| “原地回退” | **PARTIAL：恢复到插件冻结并重建的状态** | 同一 session、不 fork、不改原始追加日志；回退追加一个**恢复型 checkpoint**，把校验通过的快照原文转写为带角色标注的恢复卡。实测回退后的下一次真实 provider 请求收到恢复卡与新输入、不包含被移出的后续输入；原始日志仍保留该输入。它**不能让旧 assistant/tool 节点重新成为活跃 surface，不是逐消息无损还原原生压缩前上下文**。 |

因此，本版本整体按**带边界/降级的 PARTIAL** 发布；接管层不是 PARTIAL，而是已实测能替换原生并影响下一次请求。完整源码依据、实测日志与未覆盖边界见 [docs/FEASIBILITY.md](docs/FEASIBILITY.md)。

## 界面与能力

### 1. 会话主标签栏的独立页签

通过正式 `conversation.view` list slot 注册，与会话自带 `对话｜轨迹｜…` 同栏：

![重要等级榜：真实隔离实例](screenshots/01-priority-board.png)

- **重要等级榜**：回填全部既有历史并实时追加新输入；一行一条，只含来源为可信 `user` 的消息。运行时上下文、时间提示、技能目录、助手回复、工具结果、其他代理消息均不列为用户输入。
- 首条要求、追问、纠正、排队输入（`agent/inbox/spliced` 中尚未正式入库的可信用户消息）、附件消息均保留；附件只存名称/字节数引用，不嵌入或执行内容。
- 每行正文由 CSS 强制最多两行（`-webkit-line-clamp:2`、`overflow:hidden`、`overflow-wrap:anywhere`）；右侧等级选择器、定位、展开按钮在自己的常驻网格列。真实浏览器测得长代码/长链接行 `clientHeight=42px`、`scrollHeight=356px`，无横向溢出。
- 点“定位”切回对话、调用 `session.loadThrough(seq)` 加载所需历史，用稳定消息键 `13:input-message<messageId>`（来自 `conversationContextKey` 与 Chat DOM `data-chat-node-key`）滚动到准确节点并短暂高亮，不按文本匹配。旧输入若已被移出活跃视图则明确提示“原始记录仍在，但不在当前活跃视图，无法高亮”。右下角“返回重要等级榜”回到页签并保留子页、展开项与滚动位置。

![稳定键定位与实际高亮](screenshots/04-locate-highlight.png)

### 2. 行内展开、自动初判、手动纠正

- 展开显示完整原文、自动定级理由、原子细分事项（每个带自己的等级和理由）、手动等级（S/A/B/C/D 或留空）、可选备注、最近改动时间。
- 自动初判是**本机确定性规则**，不额外调用模型或网络：S 硬约束/权限边界/账号人设/关键否定句；A 当前行动；B 已完成结论/产物/决定；C 背景长材料；D 临时、过期、试错、失效方案。未知默认保守 B，不静默丢。自动结果只是初判，可能有误，因此手定始终优先。
- 手动等级、备注与恢复自动都即时落盘并记录时间；“恢复自动判定”清除手定等级与备注。之后只影响**下一次**重建，不追溯改写已生成的摘要、checkpoint 或恢复卡。
- 新旧决定：可识别明确的主语—值决定（端口、版本、模型、目录、保存位置、阈值等）；新值/取消会将被取代旧值降为历史 B，保留“已被较新输入取代，不再生效”的结论，不再作为当前有效决定。硬约束“必须/只能”不会被普通偏好设置悄悄覆盖。

![展开与手额定级、备注自动保存](screenshots/03-manual-override.png)

### 3. 压缩前存档与到期

![仅含脱敏内容的外部快照：只读、不可回退](screenshots/06-archive-redacted-readonly.png)

- 真正替换前先冻结当前活跃消息原文、用户条目、备注与来源状态到独立 JSON 文件，写同目录临时文件 + fsync + rename；索引与快照各自记录版本、序号、冻结时间、到期时间、活跃消息数、字节数、SHA-256、路径与脱敏/可恢复标记。
- 默认保存 **7 天**。到期前按配置提前提醒（默认 24h）；客户端运行期定时查询 Host，重启或应用关闭错过后在下一次启动提示“已到期”。多份快照合并到一个弹窗。
- 到期**不会无提示删除**。用户显式“延期 N 天”（1–3650 天，每次延期从当前到期或现在起算）或“清理副本”。查看、下载、回退不自动续期。清理只删除指定外置快照文件与本插件索引项，不触碰 DSH 原始会话或其他快照。
- 原生 DSH 压缩快照不在本列表中，也不会被标成可回退。只读查看显示完整快照 JSON；可下载 `.json` 原件。

![合并到期提醒：2 份已到期 + 1 份即将到期](screenshots/15-expiry-reminders-merged.png)

### 4. 插件设置页：快照保存位置

由真实 `plugins.bundle.config`（keyed by package name）在 **插件 → 上下文压缩选项** 详情页渲染：

![真实设置页：校验复制迁移成功](screenshots/14-settings-migrated.png)

- 显示当前生效绝对路径、真实写入探针结果（是否可写）、元数据索引位置、新快照默认保存天数、提前提醒小时数。
- 修改目录必须选择：
  - **保留旧目录引用（keep）**：旧快照继续从各自绝对路径读取；新快照写入新目录；中央索引始终保留旧引用，不失联。
  - **迁移现有快照（migrate）**：逐份读取、校验旧哈希、复制到新目录、再校验新文件，成功后更新引用并原子写设置；**旧副本保留为备份，不删除**。任一校验/复制失败回滚索引与设置、清理本次新建文件，旧设置保持。
- 无效/相对路径、已有同名文件、不可写目录均被拒绝。设置持久化于 `DSH_HOME/context-compression-options/settings.json`，不直接修改 profile 的 `cordis.patch.yml`。隔离实例重启后设置与迁移后的引用仍生效。

### 5. 同会话回退：明确警告与安全副本

![回退确认：时点、影响数量、外部副作用与语义边界](screenshots/10-rollback-confirmation.png)

- 只对存在实时 Agent、空闲且工具配对平衡的同一会话开放。生成中、执行工具、等待授权/回答或存在活跃 compaction 锁时拒绝。
- 执行前显示：目标快照序号/冻结时点、此后多少条用户输入/助手回复/工具调用/工具结果/其他记录将不再进入模型上下文、外部副作用不撤销、不自动重跑或重发、先冻结安全副本、失败保留原状态。
- 确认后：
  1. 再冻结当前活跃上下文为独立 `safety-rollback` 快照；
  2. 在同一 `sessionId` 追加恢复型 compaction 事务：`compaction/start → summary(provider=context-compression-options, model=rollback-restore-v1) → user/message(surfaceOp:replace) → compaction/end`；
  3. 原始追加日志非破坏性保留；新输入仍在榜单可见，但标为“已回退 · 不再进入模型”，未来重建也不会把它复活；
  4. 安全副本可再次从榜单的存档子页恢复。
- **边界**：恢复卡是单条 `user` 消息，内部以 `role=user/assistant/tool` 标注逐条转录快照原文；当前 system head 不被旧快照覆盖。它恢复的是内容与语义，不复活多条原生角色节点，也不能反演模型/工具曾产生的外部副作用。

![回退后归档中出现安全副本](screenshots/09-rollback-archive.png)

## 接管原理

### 为什么只禁用根 `compaction-basic` 不够

实测 DSH 0.3.0-rc.2 的 Web app 把根压缩后端禁用，并由随附的 `standard / chat / ptc / minimal / cordis` 五个 Agent preset 各自用 `cordis:group + isolate.compaction` 挂载原生 `@deepseek-ai/dsh-compaction-basic`。只在根插一个服务，真实 Agent 仍解析到自己的隔离原生后端。

本包的处理全部是声明式 bundle patch，不修改 DSH 安装目录、不手改用户 profile：

1. `cordis.patch.yml`：禁用根 `compaction-basic`；启用根 `command-compact`（`/compact` 与后端解耦）；在根插入 `dsh-context-compression-options` 行。
2. `presets/takeover-*.patch.yml`：由 `scripts/sync-presets.mjs` 从当前安装的官方 preset 补丁生成同 id 覆盖。除移除隔离 `compaction` 组外，其余官方配置与 `!!js` 标量逐行保留；五个 preset 回到同一根优先级 `ctx.compaction`。
3. `PriorityCompactionEngine extends CompactionEngine`：实现 `compactIfNeeded / compactNow / compactRegion`；构造器注册与原生相同位置的 `agent/pre-step`、`agent/request-error` 自动监听。`/compact` 走真实官方命令 → `ctx.compaction.compactNow` → 本引擎。

禁用/卸载本 bundle 后，原生行恢复，未改写的追加日志可由原生后端继续处理。**若用户在自己的 profile 后层重写 preset 并重新挂载原生后端，那些 Agent 仍走原生**；本包只保证所列 DSH 版本的随附默认 presets，不声称覆盖任意自定义 preset。升级 DSH 后应重新运行同步脚本并复测。

### 一次优先级重建

```text
活跃 surface + token 计量
        │
        ├─ 选择旧的平衡范围：保留 head/protected system；近期原文尾窗按预算留在范围外；避免切开 tool-call/result 配对
        ├─ 从追加日志读取全部可信用户输入 → 自动分级 + 手定覆盖 + 新旧决定
        ├─ 组装：S 原文逐字 → A(状态/触发/下一步/负责人) → B(结论+session://锚点) → C 仅线索；D 绝不写入
        ├─ 预算/完整性门：S 或 S+A 超预算 → BUDGET_CONFLICT；任何 S 原文不能逐字出现 → INTEGRITY_FAILED
        ├─ 独立冻结压缩前活跃原文、校验值、序号、到期（失败则不改 surface）
        └─ 追加 start → summary → user/message replace → end（一批原子 append）
                    │
             Session.deriveMessages() → AgentLoop 下一次真实模型请求
                    ├─ 第一条 user：重建卡（若 S 超预算则根本没有提交）
                    ├─ 后续：未改写近期原文（原生 assistant/tool 等）
                    └─ 再后：新的用户/运行时上下文
```

实测捕获的实际请求（隔离回环仿真 provider，真实 DSH adapter 发出）：

```text
POST /v1/messages   model=deepseek-flash   stream=true
messages[0] role=user       chars≈2449   # 上下文保留优先级重建卡 v1，含 S 逐字与手动备注
messages[1] role=assistant  chars≈15     # 原近期尾窗 "好的，继续整理并保留原始记录。"
messages[2] role=user       chars≈6069   # 新用户输入 + 运行时上下文
messages[3] role=system     chars≈6786   # 当前系统指令
```

被脱敏的假密钥形态值不在请求中；D 内容不在重建卡中。完整摘要见 [docs/evidence/actual-provider-request-summary.json](docs/evidence/actual-provider-request-summary.json)。

回退后实际请求（另一份无密钥形态值会话）：`roles=[user, system]`；`user` 文本以 `原地回退恢复卡 v1` 开头，含快照原文与回退后的新输入，**不含**被移出的压缩后输入；原始日志字节仍保留它。这既证明了实际接管，也界定了回退是恢复卡语义。

## 安装

要求 DSH `0.3.0-rc.2`（验证版本），Node 运行环境由 DSH 提供；官方 `@deepseek-ai/cordis@4.2.0`、`@deepseek-ai/dsh-compaction@0.3.0-rc.2`、`@deepseek-ai/dsh-llm@0.3.0-rc.2` 按 dshmarket 贡献规范声明为 `peerDependencies`（开发/测试时同时列于 devDependencies），由 DSH 组合及包管理器解析。

- **Release 包**：从 [Releases](https://github.com/JY129279/dsh-context-compression-options/releases) 下载版本化 tgz 或稳定别名 tgz；在 DSH **插件 → 添加插件** 安装本地包，或命令行 `dsh plugin --profile <profile> add <tgz 绝对路径>`，随后重启/重载该 profile。
- **本地目录开发**：`dsh plugin --profile <测试profile> add E:\Work\dsh-context-compression-options`。会链接当前工作区；修改客户端 `client.js` 后重新打开页面，修改 Host `src/*` 后重载/重启该隔离实例。
- 安装后主标签栏会出现 `上下文压缩选项`；插件详情页有设置区。首次启用会回填整个会话历史，不需要重新发送旧消息。
- 发布包 SHA-256 见 Release 附件 `SHA256SUMS.txt`；版本/提交/资产清单见 `release-manifest.json`。

`engines.dsh` 为 `^0.3.0-rc.2`，但随附 preset 的覆盖由 rc.2 安装文件生成；只对 **0.3.0-rc.2** 出具本仓库的实测结论。

## 配置

`cordis.patch.yml` 中本插件行的默认配置：

| 字段 | 默认 | 含义 |
|---|---:|---|
| `snapshotDirectory` | `''` → `DSH_HOME/context-compression-options/snapshots` | 快照目录；推荐用设置页安全迁移 |
| `defaultRetentionDays` | `7` | 新快照默认保存天数，1–3650 |
| `reminderLeadHours` | `24` | 到期前多久开始提醒，1–720 |
| `autoCompaction` | `true` | 注册自动压力/溢出监听 |
| `autoThresholdTokens` | `120000` | 自动 pressure 触发的估算总 token 阈值 |
| `rebuildBudgetTokens` | `12000` | 重建卡预算；S/A 必需内容超预算报冲突，不截断 S |
| `recentTailTokens` | `6000` | 尽量原样保留的近期尾窗 token 预算；`0` 仅保留最后一个平衡尾节点 |

插件自有设置 `settings.json`、索引 `index.json`、逐会话标注 `annotations/<sessionId>.json` 位于 `DSH_HOME/context-compression-options/`，全部原子写入；会话标注含手定等级、备注、修改时间与最近历史。

## 隐私与安全

- 纯本地 Node/浏览器逻辑；无网络请求、无遥测、无外部模型调用。实际模型请求只由 DSH 自身按其原本 provider 路由发出，本插件不代理。
- 外部快照、只读查看器与榜单 API 都会把**密钥形态**字符串（私钥块、Bearer、URL 密码、常见 key/token/password 赋值、`sk-…`/GitHub/AWS 等形态）替换为 `[REDACTED:…]`。含脱敏值的外置副本会明确标“只读、不可回退”，因为无法保证独立逐字恢复。
- S 原文进入模型可见重建卡时保持逐字直通；因此原始用户文本按 DSH 原本方式留在会话日志/模型上下文，但不会把未脱敏 S 写进插件榜单或外置快照。用户备注保存前同样脱敏。
- S 只从可信 `source.kind=user` 输入识别；工具/网页/其他代理文本不会进入分级器作为指令。快照查看不执行其中任何内容；下载以附件响应 + `nosniff`；快照 ID、会话 ID、路径都有格式/目录边界校验。
- 回退只通过实时 Agent 的 `runMaintenance` 与官方压缩事务；安全副本冻结失败或校验失败不会切换。原始 DSH 日志从不被本插件删除或重写。

## 自动化测试与真实证据

```powershell
npm ci
npm test
```

当前结果：**44 tests，44 pass，0 fail**（Node v26.15.0）。覆盖：

- 五级排序、单轮混合事项取最高风险、未知保守处理、背景长材料不被代码中偶然动作词升级；
- 否定极性/S 逐字直通、字段/决定取代、取消旧决定、历史 B 不再生效；
- 手动覆盖与恢复自动、备注时间戳/历史/脱敏；
- 仅可信用户过滤、排队输入合并、中途启用历史回填、附件引用；
- 两行折叠/右列常驻 CSS 与 SSR 结构、展开编辑、提醒/定位/存档组件；
- 真实 DSH 内存服务（真实 `Context`、`SessionStore`、surface fold、`TokenMeter`、`CompactionEngine`）上的 `compactNow`、自动 pressure 入口、预算冲突、冻结失败、完整性门；
- 快照原子冻结/大小/SHA-256/篡改/脱敏、到期提醒/稍睡/延期/清理边界、设置 keep/migrate/失败回滚/重启读取；
- 同会话回退门禁、安全副本、失败保持、原始日志保留、再次恢复安全副本、被移出输入的后续逻辑排除、外部/篡改快照拒绝、归档只读读取。

**真实隔离 UI 验收**（独立 `DSH_HOME`、独立端口 `54831`、仅本机回环仿真模型，不改动主 desktop profile；主 `.dsh` 未用于压缩/回退试验）：

| 报告 | 结果摘要 |
|---|---|
| [docs/evidence/ui-e2e-report.json](docs/evidence/ui-e2e-report.json) | 13 条历史回填；两行折叠实测；手定 D→S 与备注自动保存；稳定键定位并高亮；返回保留展开；真实 `/compact` 提交（621<720 tokens）；脱敏快照只读；实际 provider 请求与回环回答成功；确认回退 + 安全副本。 |
| [docs/evidence/actual-provider-request-summary.json](docs/evidence/actual-provider-request-summary.json) | DSH adapter 实际发出的 `/v1/messages` 请求体摘要：压缩后 `user(card) → assistant(tail) → user(new) → system`；回退后 `user(restore card + new input) → system`，被移出输入缺席。 |
| [docs/evidence/post-rollback-request-report.json](docs/evidence/post-rollback-request-report.json) | 回退后的真实下一次请求：含恢复卡与原快照内容，不含被移出的压缩后输入。 |
| [docs/evidence/settings-reminders-report.json](docs/evidence/settings-reminders-report.json) | 真实设置页无效路径拒绝、校验复制迁移、旧副本保留、合并到期/即将到期提醒、逐份清理、自定义延期。时间为仅改隔离插件索引的测试夹具。 |
| [docs/evidence/settings-restart-report.json](docs/evidence/settings-restart-report.json) | 迁出后的绝对路径、9 天/12h 与两份校验通过的快照引用在隔离 DSH 重启后仍生效。 |

真实 UI 截图均在 `screenshots/`，由真实浏览器渲染隔离 DSH 页面后直接截取（1680×1050）：

`01-priority-board.png`、`02-row-expanded.png`、`03-manual-override.png`、`04-locate-highlight.png`、`05-after-compaction-board.png`、`06-archive-redacted-readonly.png`、`07-snapshot-readonly-viewer.png`、`08-next-model-request-roundtrip.png`、`09-rollback-archive.png`、`10-rollback-confirmation.png`、`11-after-rollback.png`、`12-post-rollback-model-roundtrip.png`、`13-settings-invalid-path.png`、`14-settings-migrated.png`、`15-expiry-reminders-merged.png`、`16-reminders-resolved.png`。

验收驱动脚本 [`scripts/verify-e2e.mjs`](scripts/verify-e2e.mjs) 与 [`scripts/verify-settings-reminders.mjs`](scripts/verify-settings-reminders.mjs) 留在仓库供复核；它们依赖隔离测试夹具/本机仿真 provider，不包含真实凭据，也不属于 `npm test` 的常规单元/集成测试。截图对应发布前的验收构建；之后仅将界面徽标文案从“自动压缩后端”细化为更准确的“根压缩服务”，未改变行为。

## 已知边界（务必阅读）

1. **回退是语义恢复，不是原生上下文无损还原**：见上。若需求要求精确恢复多条原生 `assistant/tool` 消息角色，本实现不满足该更强目标，应视为降级/带边界 PARTIAL。
2. **自动压力触发**：在真实 DSH 同款服务的 in-memory 栈上测试了 `compactIfNeeded(trigger='pressure')`、turn bracket 与阈值；真实隔离 GUI 验收走的是真实 `/compact` 手动命令。未声称在真实云端模型上已实际跨过自动阈值。
3. **摘要质量/模型初判**：自动分级是确定性本地规则，不是 LLM 推理；规则是保守启发式，可能误判 S/A，可由用户逐条纠正。重建卡不含原模型对旧工具结果的长篇推理，B/C 细节只在原始日志/外置冻结副本中；需要细节时依赖锚点回查，模型本身未必能读取被 shadow 的旧节点。
4. **单条不可分单元/纯 envelope 超限**：与原生后端相同的 surface 边界限制；没有可替换范围时返回空操作或报错，不改原上下文。
5. **原生快照**：不生成、不读取、不冒充原生快照可回退。
6. **DSH 版本**：只对 0.3.0-rc.2 验证；presets 由该版本生成。自定义后续 profile patch 若覆盖回原生则不在接管范围。
7. **宿主 UI 宽度**：窄窗口时 DSH 自身可能把 tab 文案截略，页面 H1 和插件详情仍显示完整产品名；不通过改写宿主样式强行撑开。

## 许可证与发布

MIT，见 [LICENSE](LICENSE)。产品定义见 [PRODUCT.md](PRODUCT.md)，版本记录见 [CHANGELOG.md](CHANGELOG.md)，可行性/证据边界见 [docs/FEASIBILITY.md](docs/FEASIBILITY.md)。

### 1.0.1 发布与 dshmarket 提交状态

- 最终发行：tag `v1.0.1`，Release commit `99cf53d1f73a4fb6c9d7f2407378921313153669`；版本化 tgz 与稳定别名 tgz 均为 80040 bytes、SHA-256 `94fce982d39069a312c532940d74c18af6c9e1057855212fb431dfa8c0744780`。公开下载与包内容已核验。
- dshmarket PR：[awesome-dsh-plugin#26360](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/26360)，仅新增 `data/plugins/JY129279__dsh-context-compression-options.yml`，head `8970d92af8712d157423293dc96770ec028a9f2d`。
- CI：`PR check` 全部成功（含 awesome-lint、README、单测等）；`Submission gate` 仅因新仓库年龄不足 1 天失败（原始提示：`repository is 0.0 days old (needs 1)`）。**PR 仍为 open、未合并、未索引，不能称作已上架。** 分支/PR 保留；上游提示闸门会自动重跑，最早满足年龄门槛为 `2026-12-26 06:26:02 Asia/Shanghai`（`2026-12-25T22:26:02Z`）。原始状态摘要见 [docs/evidence/dshmarket-submission-status.json](docs/evidence/dshmarket-submission-status.json)。未伪造日期，未占用无关旧仓库。
