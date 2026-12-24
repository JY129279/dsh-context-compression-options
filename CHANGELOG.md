# 更新日志

本项目遵循语义化版本；发布日期按 Asia/Shanghai。

## [1.0.1] — 2026-12-25

### 变更

- 按 dshmarket 贡献规范将官方 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-compaction`、`@deepseek-ai/dsh-llm` 与 `@deepseek-ai/dsh-session` 声明为 `peerDependencies`，开发/测试包同时留在 `devDependencies`；不再在 `dependencies` 中重复携带官方运行包。
- 仓库新增 `screenshots.json`，向市场详情页声明 7 张真实隔离运行截图。
- 行为、数据格式与已验证能力与 1.0.0 相同；最终发行资产与清单以 1.0.1 为准。

## [1.0.0] — 2026-12-25

首个公开发行。

### 接管压缩

- 新增 `PriorityCompactionEngine`（继承 DSH 0.3.0-rc.2 `CompactionEngine`），实现 `compactIfNeeded / compactNow / compactRegion`，作为根 `ctx.compaction`。
- Bundle patch 禁用根原生 `compaction-basic`、启用根 `/compact`，并以五个由官方定义生成的同 id preset 覆盖移除 DSH 0.3.0-rc.2 随附 `standard/chat/ptc/minimal/cordis` 的隔离 compaction 组，使默认 Agent 真正使用本后端。
- 按 S 原文 / A 行动状态 / B 结论+锚点 / C 检索线索 / D 排除重建上下文；保留近期原生尾窗、系统头与工具配对。
- S、S+A 超预算报 `BUDGET_CONFLICT` 并保留原上下文；后置完整性门校验 S 逐字、A 锚点、D 排除、预算。
- 自动 `agent/pre-step` pressure、`agent/request-error` overflow 恢复监听与手动 `/compact` 同一引擎。

### 重要等级榜

- 会话主标签栏 `conversation.view` 正式页签，含 `重要等级榜 / 压缩前存档` 两个子页。
- 仅可信来源 `source.kind=user` 的正式消息与仍在排队的可信用户输入；完整历史回填、实时追加、稳定 id 去重；附件仅引用。
- 确定性本地五级自动初判与原子细分理由；未知保守 B；新决定/取消使旧决定降为历史 B。
- 手动等级/备注优先、即时保存、修改时间与历史；恢复自动；只影响下一次重建。
- 正文强制两行折叠、右列常驻；展开看原文/理由/备注。
- 切回对话、分页加载、以 `13:input-message<id>` 稳定键滚动高亮；不可见时明确提示；返回入口保留榜单子页/展开/滚动。

### 存档、回退、到期与设置

- 真正替换前独立冻结可读 JSON 快照（版本、序号、时间、消息数、大小、SHA-256、到期），原子写入。
- 密钥形态值在榜单、只读查看器和外置快照中脱敏；含脱敏快照标为只读不可回退。
- 同会话安全回退：实时空闲/配对门禁、确认警告与影响计数、先冻结安全副本、追加 rollback-restore checkpoint、原始日志保留、被移出输入不参与未来重建，安全副本可再恢复。
- 默认 7 天/提前 24h 的合并到期提醒；无静默删除；自定义延期、稍后提醒、仅清理指定到期副本。
- 插件详情设置页显示生效绝对路径与真实可写性；修改目录须选 keep 或校验复制 migrate，失败保持旧设置；旧副本保留；重启后生效。

### 验证与已知边界

- 44 项自动化测试通过。
- 隔离真实 DSH Web 实例实测捕获实际 provider `/v1/messages`：接管为重建卡 + 原生近期尾窗；回退后为恢复卡 + 新输入且被移出输入缺席。
- **回退不是逐消息无损还原原生上下文**：恢复卡为单条 user，角色以文本转录；不复活旧 assistant/tool surface 节点。整体发布判定为带边界/降级的 PARTIAL。
- 随附 preset 覆盖与 DSH 0.3.0-rc.2 配置绑定；用户后层重写 preset 挂载原生后端则不在接管范围。
