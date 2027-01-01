# 可行性验证：上下文压缩选项

> 验证对象：本机运行的 DeepSeek Harness Desktop，`Runtime.getVersion` 返回 **0.3.0-rc.2**（桌面壳 `dsh-desktop-next` 2.0.28-next 只是分发壳，不作为 DSH 契约版本）。
> 验证日期：2026-12-25。以下“源码证据”均来自当前安装的 `resources/app.asar/node_modules/@deepseek-ai/*/src`，不是其他仓库或记忆。
> 范围注记：下文是首次公开版 `v1.0.0` 的可行性实测保留原文，其中“44 项”是当时的基线；它不表示当前版本仍只有这些测试。`v1.3.1` 当时的 70 项回归、纯黑蒙版和正式 Release 热更新实机验收见 [运行验证记录](evidence/v1.3.1-runtime-verification.json)；当前 `v1.3.2` 的 72 项离线回归以及未重做真机验收的边界见 [README](../README.md)、[CHANGELOG](../CHANGELOG.md) 和 [更新文档](UPDATE.md)。

## 结论：接管层实测 GO；回退层为带边界/降级 PARTIAL，总体如实标为“带边界/降级的 PARTIAL”

隔离的真实 DSH 0.3.0-rc.2 Web 运行时已完成：安装本 bundle → 根 `ctx.compaction` 为本插件实例 → 从真实 `/compact` 命令替换 surface → 本地仿真 provider 实际收到 `/v1/messages`，其第一条 user 消息就是优先级重建卡，紧随其后是未改写的近期原生 assistant 尾窗。因而“替代原生压缩并真实影响下一次模型请求”不是推演。

降级只针对回退：同一 Session 的“回退”调用官方压缩/替换契约追加恢复型 checkpoint，把插件冻结的原文以角色标注转录到一张恢复卡中，恢复到**插件冻结并重建的状态**；它不能把旧 assistant/tool 节点重新变成多条活跃 surface，也不声称逐消息无损还原原生压缩前上下文。原始追加日志仍保留这些记录。故不能把整体表述成完全无损的原生原地回退。

| 能力 | 判定 | 证据与边界 |
|---|---|---|
| 替换原生压缩后端 | **GO，隔离实测通过** | `ctx.compaction` 是实际服务；默认 web/desktop 的 preset 隔离是额外一层，已通过生成式同名 preset 覆盖移除五个随附 preset 的隔离 compaction 组，让全部随附 preset 解析根优先级后端。详见“实测补记”。 |
| 真正影响下一请求的消息 | **可行** | `Session.deriveMessages()` 由追加日志的 surface fold 计算；surface `replace` 会把当前活跃节点替换为一个新 checkpoint。`agent-loop` 的请求 `messages` 直接来自 `session.deriveMessages()`。因此后端提交的替换卡就是模型下一请求实际收到的内容，不是旁路展示。 |
| 调整单条消息、保留多角色原貌 | **不可行（公开、持久化契约内）** | 一次 replace 只插入一个新事件；旧节点被 shadow 后不能重新成为 surface 节点。插件不会篡改原始 JSONL，也不会调用私有字段。回退/重建只能生成一个 `user` 角色的恢复卡，不能复活成原来的 assistant/tool 多条消息。 |
| 在 `llm/stream` 临时改请求 | **不作为产品路径** | `agent-loop` 用 `Object.freeze` 冻结请求及 boundary messages 后调用 `llm.stream`；`llm/stream` waterfall 的 `next()` 不接收替换请求，只适合包流。因此本项目通过官方压缩替换契约影响消息，而非在模型边界偷偷改写。 |
| 同会话回退 | **PARTIAL：只能恢复到插件冻结并重建的语义状态** | 同一 Session 追加恢复型 compaction 事务，以完整恢复卡替换当前活跃范围；session id、标题、cwd 不变，不 fork、不改原始日志。实际下一次 provider 请求收到了恢复卡和新输入，且被移出的后续输入不再出现。它不是逐消息无损还原原生上下文。 |
| 读取全部用户输入（含归档） | **可行** | 持久日志为追加式 JSONL（v4 默认 Zstandard 多帧）。`sessionPersistence.open(id,'read')` 可只读读取归档，无需改动归档；活跃历史可由 `sessions.get(id).snapshotEvents()` 读取。只取 `user/message` 且 `source.kind === 'user'`，候选排队输入取 `agent/inbox/spliced.inserted` 中未入正式 `user/message` 的可信用户消息。 |
| 会话主标签栏新增页签 | **可行** | 运行时 Client `Slots.listSubTree` 的 `conversation.view` 是 `scope:session` 的 list slot，当前 occupants 为 `chat`、`trajectory`、`agent-bridge`；注册新 `id` 是与原生页签并列的正式 UI 扩展点。 |
| 插件设置 UI | **可行** | `plugins.bundle.config` 是 keyed slot（按包名），已在当前运行的 DSH 0.3 插件中使用；客户端以同源、需要 DSH 认证的 `ctx.connection.fetch.register` 路由调用 Host。 |
| 定位到准确用户消息 | **可行但有可见性边界** | 用稳定 `message.id` 找到 Chat 节点；`session.loadThrough(seq)` 加载所需历史页。被压缩/回退移出活跃 surface 的旧输入可能不再渲染于 Chat，仍应明确提示“在原始日志中，不在活跃视图”，不能假装高亮成功。 |

## 关键源码证据

| 事实 | 位置（安装包内相对路径） | 说明 |
|---|---|---|
| 压缩是可替换服务 | `@deepseek-ai/dsh-compaction/src/index.ts:88-194` | `Context.compaction: CompactionEngine`；三个抽象方法 `compactIfNeeded`、`compactNow`、`compactRegion`。 |
| 持久替换协议 | `@deepseek-ai/dsh-compaction/src/types.ts:17-120`；`checkpoint.ts:18-50` | `compaction/start → summary → 替换 user/message → end`；替换消息 source 为 `compact-checkpoint` 并携带 `compactionId`。 |
| 原生后端是普通可禁用行 | `@deepseek-ai/dsh-base/cordis.patch.yml:376-382` | `compaction-basic` 行名为 `@deepseek-ai/dsh-compaction-basic`；`command-compact` 与后端解耦。 |
| 原生后端如何注册、如何替换 surface | `@deepseek-ai/dsh-compaction-basic/src/index.ts:137-168,191-284,322-503`；`src/region.ts:174-277,477-527` | 构造时注册 `agent/pre-step`、`agent/request-error`；最终调用 `session.append('user/message', checkpointMessage, {surfaceOp:{op:'replace',...}})`。 |
| surface 只能替换当前节点 | `@deepseek-ai/dsh-session-store/src/surface.ts:91-112,184-256` | `state.nodes.splice(startIdx, count, plan.seq)`；被替换节点无法由后续 replace 直接恢复成多个节点；初始 `system/message` 受保护。 |
| 模型看到的来源 | `@deepseek-ai/dsh-agent-loop/src/agent.ts:423-473,708-722` | `boundaryMessages = session.deriveMessages()`，传给 `llm.stream` 的 `messages` 是同一批冻结消息。 |
| 工具配对检查 | `@deepseek-ai/dsh-compaction/src/tool-pairing.ts:104-126` | `toolPairingBalancedBefore/After` 校验切点，不切开 assistant tool-call 与 tool/result。 |
| 会话持久服务 | `@deepseek-ai/dsh-session-persistence-jsonl/README.md:51-83` | `open(id,'read')` 支持在写者存在时只读打开归档；压缩为 Zstandard 帧，外部消费者应经 backend。 |
| 用户输入与运行时上下文共用 role=user | 真实归档 `session-c08eb57c-c75d-4d45-8a6e-0175a12338a6` 只读解析 | `user/message` 同时包含 `source.kind=user`（31 条）和 runtime-context / time-context / cua-activity 等；只按 role 会误把系统注入当用户。 |
| 主标签栏正式扩展点 | `cordis_inspect` Client `Slots.listSubTree(root:"conversation.view")`；`dsh-client-ui-conversation/src/client/contract/views.ts` | `conversation.view` 注册字段 `id/order/label`；渲染 props 提供 `sessionId` 等标准 session hooks。 |
| Chat 稳定锚点 | `dsh-client-ui-conversation/src/client/contract/conversation.ts` `conversationContextKey`；`dsh-client-ui-chat/src/client/chat/ChatNodeSeat.tsx:162-175` | 节点 key = `${kind.length}:${kind}${id}`，DOM `data-chat-node-key`；用户消息 kind 为 `user` 或 `steering`，id 为 `user/message.data.id`。 |

## 接管与回退的准确语义

1. **接管**：bundle patch 禁用 `compaction-basic` 行，挂载本项目的 `PriorityCompactionEngine` 为唯一 `ctx.compaction`。构造器注册与原生相同位置的自动监听（`agent/pre-step`、`agent/request-error`），并实现 `compactNow` 供 `/compact` 使用。`command-compact` 不需要改动。
2. **重建**：选旧前缀范围 → 按优先级解析用户事项 → 校验 S/A 预算与 S 原句完整性 → 写入恢复卡替换该范围；近期原文尾窗、系统头与工具配对由 range 边界保留。模型下一次请求从 `deriveMessages()` 确实只看到恢复卡 + 尾窗。
3. **安全回退**：冻结失败、预算冲突、完整性失败、追加失败都在无 surface 变更或原子 batch 拒绝时结束，原上下文保持。即使本引擎不可用，用户禁用本 bundle 后原生 `compaction-basic` 行恢复；日志未改写，原生可继续处理当前 surface。
4. **回退不是一个“还原原生快照”的承诺**：插件快照是本插件在真正替换前独立冻结的外置副本；回退是在同一 Session 追加一次恢复卡替换，原始追加记录仍可见。原生压缩产生的任何快照都不由本插件创建，本插件不会将其标成可回退。

## 实测补记（关键发现与原始证据）

1. **只禁用根 `compaction-basic` 不够。** Web app 把根 provider 禁用，并在 `preset-standard/chat/ptc/minimal/cordis` 中各自用 `cordis:group + isolate.compaction` 挂载原生 `@deepseek-ai/dsh-compaction-basic`。若只改根行，真实 Agent 仍会用自己隔离域里的原生后端。本包 `cordis.patch.yml` 先接管根并启用根 `/compact`；`presets/takeover-*.patch.yml` 是由 `scripts/sync-presets.mjs` 从当前安装的 DSH 0.3.0-rc.2 官方定义生成的同 id 覆盖，只移除每个 preset 的 compaction 隔离组，其余官方配置逐行保留。隔离 `--dump-config` 确认没有第二个 `dsh-compaction-basic` 挂载点，插件进程实际为根后端。
2. **真实 `/compact` 与实际模型调用。** 在临时 `DSH_HOME` 的普通 web profile 中，通过真实 UI 输入 `/compact`，后端记录 `committed`、估计重建卡 621 tokens、被替换范围 720 tokens（为该受控合成会话把测试 profile 的 `rebuildBudgetTokens` 设为 800；产品默认 12000）。随后在 UI 发送新输入，本机回环 Anthropic-Messages 仿真 provider 捕获到实际 `POST /v1/messages`：`messages` 4 条，角色依次 `user, assistant, user, system`。第一条 user 是完整优先级卡，包含 S 逐字原文、手动备注与手动升为 S 的原文；紧随其后是未改写的原生 assistant 尾窗；被脱敏的假密钥形态值不在请求中。并非只检查 `deriveMessages()`：这是 DSH adapter 实际发出的 HTTP 请求体。证据：`docs/evidence/actual-provider-request-summary.json`。
3. **同会话回退。** 另一份无密钥形态值的受控会话真实执行 `/compact`，冻结可恢复快照；再从 UI 发出一条压缩后的新输入并收到仿真回答。确认警告后回退：同一 session id、标题/cwd 不变，日志追加而非改写；插件先冻结安全副本。再从 UI 发新输入，抓到下一次实际 `/v1/messages`：角色 `user, system`，唯一 user 内容含 `原地回退恢复卡 v1` 与原快照原文、包含回退后的新输入，**不包含**被移出的压缩后输入；同时原始压缩日志中该被移出输入仍存在，日志共有两个 `compaction/start`（`priority-rebuild-v1` → `rollback-restore-v1`）。这证明实际影响下一请求，也证明回退是恢复卡语义、不是原生多角色逐消息还原。
4. **真实 UI 与设置。** Chromium/Edge 无头驱动真实 DSH 页面：主标签栏三个 tab 为 `对话｜轨迹｜上下文压缩选项`；13 条可信用户输入回填，助手回复/运行时上下文未列；长代码/链接行 `-webkit-line-clamp:2` 且控制列始终可见；展开、手定等级、备注自动保存、稳定 `data-chat-node-key`（`13:input-message<id>`）定位与黑框高亮、返回入口保留展开状态；插件设置页由真实 `plugins.bundle.config` slot 渲染，实测无效路径拒绝并保留原设置，有效路径校验复制迁移 3 份快照、旧副本保留；重启隔离 DSH 后路径/默认保存期/提前提醒小时数仍生效。到期提醒把 2 份已到期 + 1 份即将到期合并显示，逐份清理只删指定快照副本、对其他快照及原始会话目录无影响；到期项由用户显式延期，不静默删除。
5. **自动化（首次公开版基线）。** 当次 `npm test`：44 项全部通过，覆盖分级/否定极性/新旧决定/手额覆盖与恢复/仅可信用户回填/预算冲突/完整性门/真实 DSH 内存服务上的 compactNow、自动压力入口、回退、安全副本恢复/篡改拒绝/快照校验、脱敏/提醒/延期/清理/目录迁移/失败回滚等。此后版本新增的回归与当前 72 项结果不由这段历史记录代替。

## 仍然存在的边界

- 官方五个随附 preset 的覆盖与 DSH 0.3.0-rc.2 配置绑定。若用户 profile 的后层又重写 preset 并挂载原生后端，那些 Agent 不走本插件；版本升级后需重新运行 `scripts/sync-presets.mjs` 并实测。`engines.dsh` 下限按运行时 rc.2 声明，但只对 rc.2 出具上述验证。
- 自动压力/溢出监听在与真实 DSH 相同的 in-memory `SessionStore + TokenMeter + CompactionEngine` 服务上测试；隔离 GUI 实测走的是真实根 `/compact` 手动入口，未声称已让真实模型自动跨过压力阈值。
- 快照外部副本遇到密钥形态字符串会脱敏并关闭回退（只读保存），避免把凭据写入外置副本；S 原文进入模型上下文时保持逐字（不脱敏），这是“S 直通”的必要条件，但不会把未脱敏 S 写进插件榜单或外置快照。
- 本插件的设置保存于 `DSH_HOME/dsh-context-compression-options/settings.json`（原子读写，路径来自配置行/插件自有状态），不直接改写主 profile 的 `cordis.patch.yml`。
