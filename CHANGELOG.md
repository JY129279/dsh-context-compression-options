# 更新日志

本项目遵循语义化版本；发布日期按 Asia/Shanghai。

## [1.1.0] — 2026-12-25

### 新增：校验热更新

- 榜头新增版本号、更新状态、检查更新与立即热更新按钮；启动后与每 6 小时检查官方 GitHub `releases/latest`，仅升级到更高稳定版，可配置关闭或改为只提示。
- 从官方 Release 读取版本化 tgz、`SHA256SUMS.txt` 与 GitHub 产出的资产摘要并交叉核对；包字节 SHA-256 不匹配、摘要冲突、错误包名/版本、缺少 Host/Client、路径越界、链接/重复/截断条目均在内存校验阶段拒绝。
- 校验包暂存到插件自有 `DSH_HOME/context-compression-options/updates/`。HMR 路径在已安装副本的 `node_modules` 下将新版写成兄弟暂存目录，旧版改名为备份、新版原子换入，更新 profile 依赖引用为官方版本 URL，再触发 `hmr.runExclusive(() => hmr.reconcileProfile([]))`。由 DSH 的正常陈旧模块替换启动新 Host 与 Client，不重启进程、不改会话/标注/快照/设置。
- 实测发现运行中 `removeBundle` 再安装同名 tgz 会复用旧 Loader 命名空间，因此热路径不采用该方式；无 HMR 时才由官方 `pluginManager.installBundle` 安装并提示重启。备份仅在新版确认接管后删除；失败则恢复旧安装、profile 引用并请求 HMR 载回旧版。
- 新版本构造时以进程身份与 attemptId 确认真正接管并写回 `updated`，旧实例不会把文件已换入误报成热生效。
- Node 24+ 将系统 CA 并入默认信任集，兼容受管机器的 TLS 检查而不关闭证书验证。

### 修复：定位跳转

- 不再用 `scrollIntoView({behavior:'smooth'})` 后立即宣布成功。现在切回对话后向 DSH 原生对话滚动容器发送阅读意图，暂停自动跟随尾部，直接定位原生滚动位置，并在每轮绘制后读取真实矩形。
- 只有目标输入确实进入可见区域才高亮并报告成功；仍找不到目标分别提示排队未入库、已被移出活跃视图或不可见失败，原始记录不受影响。

### 文档与验证

- 重写 README 与插件简介：先说明使用价值、操作方式与准确边界，移除把整体能力描述为首要“降级 PARTIAL”的旧开场；明确回退是恢复卡语义，不是逐消息无损还原，市场未合并不称已上架。
- 自动化测试增至 58 项；新增更新器、恶意包、自动恢复、定位几何和更新控件测试，并在隔离真实 DSH HMR 运行时验收。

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
