# 接口文档

适用版本：**上下文压缩选项 v1.4.0**（DSH `0.4.0-rc.2`）。本文先定义浏览器端与 Host 插件之间实际使用的 HTTP 接口，再列出配置、更新状态和仅供维护者使用的内部模块边界。

更新策略、制品校验和恢复流程另见 [更新与发布文档](UPDATE.md)。

## 1. 契约与通用约定

### 1.1 接口范围

- HTTP 基址：`/api/context-compression-options`。
- 路由由 `src/server.js` 的 `registerHttpApi(uiCtx, engine)` 通过 DSH `uiCtx.connection.fetch.register(...)` 注册；只有 Host 能取得该连接能力时才挂载。全部请求体按 `buffered` 读取。
- 这是 **DSH 同源、经宿主连接层鉴权的控制面**，不是独立监听端口的 REST 服务，也没有为本插件开放跨域访问。页面由 DSH Client 使用 `fetch(API + path, { credentials: 'same-origin', cache: 'no-store', ... })` 调用。第三方不应假设脱离 DSH 后某个端口可直接请求这些路径。
- 本文的“公开”指对插件页面可调用的稳定 HTTP 契约；`src/*` 深层模块并未通过 `package.json#exports` 导出为第三方 SDK。
- 当前不存在请求头版本字段，也没有单独的 API 大版本号。契约随插件版本发布；破坏性变更应通过插件主版本表达。

### 1.2 数据格式、限制与响应头

- JSON 使用 UTF-8；时间戳字段区分两种：`createdAt`、`now`、`time` 等是 Unix 毫秒数，带 `Iso` 后缀的是 ISO 8601 字符串。
- GET 读取参数只从查询串取；POST 读取一个 JSON 对象。允许空正文（按 `{}`），拒绝数组、`null`、标量和非 JSON。
- POST 正文在读取 `Content-Length` 时与按 UTF-8 实际计数时各检查一次，上限 **64 KiB**；超限 `REQUEST_TOO_LARGE` / HTTP 413。
- JSON 响应带 `content-type: application/json; charset=utf-8`、`cache-control: no-store`、`x-content-type-options: nosniff`、`referrer-policy: no-referrer`。
- 快照下载成功时是 `application/json; charset=utf-8` 附件字节，不是包装后的 `{ok:true}`；其失败仍返回标准 JSON 错误。

### 1.3 标识符

| 名称 | 格式 | 示例 |
|---|---|---|
| 会话 ID | `^session-[A-Za-z0-9][A-Za-z0-9._-]{0,160}$` | `session-demo-001` |
| 快照 ID | `^snap-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$` | `snap-1790000000000-ab12cd34` |
| 用户输入 ID | 非空字符串，1–200 字符 | DSH 消息的稳定 `id`；队列项可能是 `queued-<seq>` |

会话 ID 还会用于持久层读取与插件状态文件名，因此不合法时在访问磁盘前拒绝。所有写入都经插件处理，快照下载/删除也只使用索引里的受验证记录，不接受任意文件路径。

### 1.4 成功与失败包络

成功一般为 `{"ok":true,...}`；各接口的具体业务字段直接展开在顶层。异常统一为：

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_GRADE",
    "message": "等级只能是 S、A、B、C、D 或留空沿用自动判定。",
    "details": null
  }
}
```

`code` 是稳定机读错误码，`message` 是面向人的说明（最长约 1200 字符），`details` 依错误类型可能是对象或 `null`。HTTP 状态取 `CcoError.status`，未指定时多数校验错误为 400，非预期内部错误为 500。客户端同时检查 HTTP 状态与 `ok !== false`。

## 2. Host 配置接口

配置来源为 bundle patch，默认值在 `cordis.patch.yml`；不是 `/settings` 的全部内容。`snapshotDirectory`、`defaultRetentionDays`、`reminderLeadHours` 可由插件设置页持久化覆盖；其它运行参数没有 HTTP 写接口，修改配置后由 DSH 重载/reconcile 生效。

| 字段 | 默认 | 规范化与含义 |
|---|---:|---|
| `snapshotDirectory` | `''` | 空表示配置默认目录；非空作为初始默认，运行时以已持久化的设置页选择优先 |
| `defaultRetentionDays` | `7` | 新快照保存天数，整数 1–3650；配置非法回退默认 |
| `reminderLeadHours` | `24` | 到期前提醒窗口，数值截断为整数并限制 1–720；配置非法回退默认 |
| `autoCompaction` | `true` | 仅显式 `false` 关闭自动压力/溢出监听；手动压缩仍可用 |
| `autoThresholdTokens` | `120000` | 自动 `pressure` 阈值，整数 256–10,000,000 |
| `rebuildBudgetTokens` | `12000` | 重建卡预算，整数 128–2,000,000；必需内容超预算拒绝接管 |
| `recentTailTokens` | `6000` | 近期原文尾窗预算，整数 0–2,000,000；0 仅保留最后一个平衡尾节点 |
| `hotUpdate` | `false` | 只有显式 `true` 才启用后台检查与热更新；关闭时接口仍可手动检查，但不会自行访问更新源 |
| `autoInstallUpdate` | `false` | 只有显式 `true` 才在后台检查并校验后自动入队安装；默认只提示，安装由用户确认 |
| `updateCheckIntervalHours` | `6` | 后台检查间隔，数值限制 1–168，非数值回退 6 |

`store.config` 中保留规范化后的压缩/重建阈值；设置页的 `settings.json` 另存当前快照目录、默认保存天数与提前提醒小时数。修改默认保存天数/提前提醒不追溯修改既有快照的 `expiresAt`，也不重写旧状态。

## 3. HTTP 接口总览

下表路径均相对 `/api/context-compression-options`。GET 查询参数按 URL 编码传输。

| 方法与路径 | 用途 | 主要读取/影响 |
|---|---|---|
| `GET /health` | Host 存活与版本 | 内存中的 engine |
| `GET /board?sessionId=…` | 读取某会话完整优先级榜 | 只读 DSH 日志 + 插件标注状态 |
| `POST /annotation` | 手定等级、备注或恢复自动 | 只写插件标注文件 |
| `GET /snapshots?sessionId=…` | 列出快照元数据 | 校验每个外置快照的当前字节 |
| `GET /snapshot?id=…` | 查看一份快照元数据与可读 payload | 只读 |
| `GET /snapshot/download?id=…` | 下载原始快照 JSON | 只读；校验失败拒绝 |
| `POST /snapshot/extend` | 延长到期时间 | 改索引中的到期字段 |
| `POST /snapshot/snooze` | 延后提醒 | 只改 `snoozedUntil` |
| `POST /snapshot/delete` | 删除指定外置快照 | 删插件副本及索引，不碰 DSH 日志 |
| `POST /snapshots/delete` | 删除全部过往备份（可按会话限定） | 必须 `confirm:true`；删插件副本及索引，不碰 DSH 日志 |
| `POST /rollback/preview` | 计算同会话回退是否允许及影响 | 只读 |
| `POST /rollback` | 确认执行恢复卡回退 | 追加 DSH 事件并冻结安全副本 |
| `GET /notices` | 合并所有快照的到期/临期提醒 | 只读，不自动续期或删除 |
| `GET /settings` | 读取生效的快照设置与真实路径 | 只读并探测目录可写性 |
| `POST /settings` | 保存保存期限、提醒或切换目录 | 写设置；`migrate` 会复制并校验快照 |
| `GET /update/status` | 读取更新器快照 | 持久化状态 + 当前运行能力 |
| `POST /update/check` | 强制检查官方 Release | 更新状态文件；可能网络请求 |
| `POST /update/install` | 请求安装已检查候选 | 入队后台下载/校验/安装 |

## 4. 健康检查、榜单与标注

### 4.1 `GET /health`

无参数。成功：

```json
{
  "ok": true,
  "plugin": "dsh-context-compression-options",
  "title": "上下文压缩选项",
  "version": "1.3.2",
  "activeBackend": true,
  "startedAt": 1790000000000
}
```

`version` 来自当前运行模块的 `PLUGIN_VERSION`；`startedAt` 是本次 engine 构造时的毫秒时间戳。该接口不访问网络，也不证明某个会话已完成压缩。

### 4.2 `GET /board?sessionId=<会话ID>`

读取该会话的完整可信用户输入历史，不启动、修改或压缩会话。活动会话取内存 `snapshotEvents(0, seq)` 与当前 surface；未打开归档经 `sessionPersistence.open(id, 'read')` 只读并折叠 surface。没有持久服务且会话不在内存时返回 503 `SESSION_PERSISTENCE_UNAVAILABLE`；读取失败 404 `SESSION_READ_FAILED`。

响应 `board` 的字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `sessionId` | string | 请求的会话 |
| `generatedAt` / `generatedAtIso` | number / string | 生成榜单时刻 |
| `rows` | array | 按原始历史顺序的输入行 |
| `counts` | object | `total` 与 `S/A/B/C/D` 有效等级计数；手定等级优先 |
| `activeForRebuildCount` | number | 仍参与后续重建逻辑的输入数 |
| `lastEngine` | object\|null | 最近一次引擎状态（成功、阻止、错误、回退），来自插件会话状态 |
| `lastRollback` | object\|null | 最近回退的 `{id,atSeq,at}` 摘要；没有则 `null` |
| `engine` | object | `{name,version,activeBackend,autoCompaction,autoThresholdTokens,rebuildBudgetTokens,recentTailTokens}` |
| `retention` | object | 面向榜头悬停卡片的只读保留预览：按当前定级、备注、预算和回退状态实时投影下一次重建；见下文 |

`rows[]` 的字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 稳定输入 ID，标注以此为主键 |
| `seq` | number\|null | DSH 事件序号；尚在队列中的输入为 `null` |
| `splicedSeq` | number\|null | 队列输入被送入事件流的 `agent/inbox/spliced` 序号；正式入列后由相同 `id` 去重为 `user/message` 行 |
| `time` | number | 原始事件时间，毫秒 |
| `text` | string | 脱敏后的展示正文，非未脱敏的 `rawText` |
| `lines` | string[] | 本地原子分句后最多三段展示摘录；页面正文用 CSS 限制两行，展开后显示完整 `text` |
| `attachments` | string[] | 从消息 content 提取的附件引用摘要，不读取或执行附件 |
| `queued` | boolean | 是否仍只有排队记录 |
| `sensitive` | boolean | 是否检测到并替换了密钥形态字符串 |
| `contextStatus` | `active`\|`queued`\|`compacted`\|`rolled-back` | 排队；仍在活跃 surface；已不在 surface 但未被回退排除；因最近回退不再进入未来重建 |
| `activeForRebuild` | boolean | 是否仍属于逻辑活跃时间线。排队项为真；`compacted` 的原始旧输入仍可为真，因为从完整历史重建时会再纳入；回退排除项为假 |
| `auto` | object | 自动分析结果，见下表 |
| `effective` | object | 合并手定覆盖后的最终结果，见下表 |
| `hasAnnotation` | boolean | 是否存在插件标注记录 |

`auto`：

- `grade`：自动 S/A/B/C/D；`originalGrade` 为被取代前的等级或 `null`。
- `reason`、`reasons[]`：主理由及触顶理由列表。
- `counts`：该输入内部原子分句的等级计数；`subitems[]` 每项为 `{excerpt,grade,kind,reason}`，最多 40 段，每段摘录最多 180 字符。
- `historical`：是否因后续明确决定/取消而降为历史项。`supersededBy` 为 `null` 或 `{id,seq,time,value,subject,cancelled?}`。
- `decisions`：从该输入提取的明确决定列表，供判断新旧。自动规则是本地确定性启发式，不调用模型；同一条输入按最高风险等级定级，显式背景长材料有单独降级规则。

`effective`：

- `grade`：有效等级；手定合法等级优先于自动。
- `source`：`manual` 或 `auto`；`manualGrade` 为手定等级或 `null`。
- `note`：手定备注；`historical`、`supersededBy` 沿用自动历史语义，但有效手定时可覆盖历史降级。
- `updatedAt`：最后标注时间或 `null`；`history[]` 最近最多 8 条标注历史。

`retention`（保留预览投影）：

`/board` 每次读取都会用与真实压缩相同的 `buildPriorityCard` 纯计算路径试算一次，但**不冻结快照、不追加事件、不替换上下文**。它说明“如果现在按当前榜单重建，会逐条写入什么”，不是上一次已提交卡的存档。手定等级/备注、历史 B、预算省略、回退状态都会实时反映；已生成的旧重建卡不会因此被改写。`lastEngine` 仍只表示最近一次真实引擎状态。

| 字段 | 类型 | 说明 |
|---|---|---|
| `available` | boolean | 投影是否成功。`false` 时 `items` 为空并带 `code`、`message`；`BUDGET_CONFLICT` / `INTEGRITY_FAILED` 表示真实接管同样会在替换前被阻止、原上下文保持；其他预览内部错误不应推断为真实压缩失败 |
| `scope` | string | 固定为 `next-rebuild` |
| `schemaVersion` | number | 投影结构版本，当前为 `1` |
| `budgetTokens` | number | 本次投影使用的插件重建预算（归一化后的配置值） |
| `tokens` | number | 按同一 `estimate(text)` 估算出的下一张重建卡（含页脚）token 数；引擎注入 DSH `tokenMeter.estimateMessage()`，无该能力时退到保守离线估算。它是预算估算，不等于供应商实际计费；`state.lastEngine.estimatedCardTokens` 是提交时对实际 checkpoint 消息的独立观测 |
| `stats` | object | `{S,A,B,Bwritten,Bhistory,BhistoryWritten,C,Cwritten,D}`。`B` 是有效 B 数，历史 B 另计；`Bwritten`/`BhistoryWritten`/`Cwritten` 是预算内实际尝试写入的条数；S/A 必需且不在此省略 |
| `omitted` | object | `{B,Bhistory,C}`：因预算不足省略的可选条数；与 `stats` 的写入数相加等于对应候选数 |
| `items[]` | array | 与 `board.rows` 等长、同序的逐条投影 |

`retention.items[]`：

| 字段 | 类型 | 说明 |
|---|---|---|
| `rowIndex` | number | 对应的 `board.rows` 下标（从 0 起）；投影与榜单按它对齐 |
| `id` / `seq` / `queued` | string / number\|null / boolean | 与榜单行相同语义的输入身份 |
| `grade` | string | 当前生效等级 `S/A/B/C/D` |
| `bucket` | string | 实际处理桶：`S`、`A`、`B`、`B-history`、`C`、`D` 或 `excluded`（已回退不参与） |
| `included` | boolean | 预计是否写入重建卡。S/A 为真；B/B-history/C 仅在预算容纳时为真；D 与 `excluded` 恒为假 |
| `retainedText` | string | 脱敏的预估文本，不保证模型实际所见；反映重建渲染器：S 是脱敏后的完整直通原文；A 是保留内容说明、可选用户备注和最多 1200 字符的原文摘录（不推断状态/触发条件/下一步/负责人）；B 是 `结论：…` 及可选 `备注：…`；B-history 是取代说明与 `降级结论：…`；C 是 `线索：…`；D/`excluded` 为空串。A/B/C 的归档标记另见 `anchor` |
| `anchor` | string | 归档位置 `session://<sessionId>/event/<seq>` 或排队输入 `/queued/<id>`，供插件回查原始日志；模型不能直接解引用。`excluded` 项不带归档位置 |
| `originalChars` | number | `rows[].text`（已脱敏显示文本）的 Unicode 字符数，不是未脱敏原文长度 |
| `retainedOriginalChars` | number | 原文侧保留额度：S 为完整脱敏文本长度；A 为 `min(originalChars,1200)`；有效 B 为 `min(originalChars,180)`；历史 B 为 `min(originalChars,140)`；C 为 `min(originalChars,72)`；D/excluded 为 `0`。B/C 会压缩空白或折叠代码块，所以它是保留额度而非逐字符对齐的摘要长度 |
| `redacted` | boolean | 该行是否检测到并脱敏了密钥形态值；所有预览字段都只来自脱敏文本 |
| `note` | string | S/A/B 的有效手定备注（无则空串）；A/B 的备注也出现在 `retainedText`，S 的备注独立展示、不替换原文 |
| `action` | — | 1.3.2 起不再返回自动推断字段；调用方应以 `retainedText`、`note` 与用户明确写的备注为准 |
| `inactive` / `supersededBy` | boolean / object\|null | 仅 B-history：恒为 `true`；取代者 `{id,seq,cancelled,value}`。旧决定只作降级结论，不再生效 |
| `identifyText` | string | 仅 D 有：已脱敏并压成单行的短识别摘录，**只帮助定位被排除的输入，不写入重建卡** |
| `reason` | string | 仅 `excluded` 有：当前为 `rolled-back`，表示因最近回退退出逻辑时间线 |

UI 映射：`S=5/5 原文级`、`A=4/5 结构化级`、`B=3/5 结论级`、`C=2/5 线索级`、`D=0/5 不保留`。这是保留档位，不是压缩比或模型评分。悬停卡只展示 `included=true` 的 `retainedText`；可选条被预算省略时只显示“省略”状态和锚点，不把候选内容冒充实际保留。`available=false` 时仍可展示规则，但不能给出写入条数或条目。

**隐私约束**：HTTP 榜单返回的是清洗后的标题/正文/摘录/备注，不返回分析中间保存的未脱敏 `rawText` 映射。常见私钥、Bearer/Basic 凭证、URL 密码、`password=`/`token=` 等凭证形态和常见供应商 token 会被 `[REDACTED:…]` 替换；启发式不等同于完整 DLP。

示意（非真实会话，省略可变内容）：

```json
{
  "ok": true,
  "board": {
    "sessionId": "session-demo-001",
    "generatedAt": 1790000000000,
    "generatedAtIso": "2026-12-25T00:00:00.000Z",
    "rows": [
      {
        "id": "demo-input-1",
        "seq": 12,
        "splicedSeq": null,
        "time": 1789999999000,
        "text": "发布前必须先通知我确认。",
        "lines": ["发布前必须先通知我确认。"],
        "attachments": [],
        "queued": false,
        "sensitive": false,
        "contextStatus": "active",
        "activeForRebuild": true,
        "auto": {
          "grade": "S",
          "originalGrade": null,
          "reason": "命中「hard-modal」：属于硬约束/权限/人设/关键否定，必须原文保留",
          "reasons": ["命中「hard-modal」：属于硬约束/权限/人设/关键否定，必须原文保留"],
          "counts": {"S": 1},
          "subitems": [{"excerpt": "发布前必须先通知我确认。", "grade": "S", "kind": "hard-modal", "reason": "命中「hard-modal」：属于硬约束/权限/人设/关键否定，必须原文保留"}],
          "historical": false,
          "supersededBy": null,
          "decisions": []
        },
        "effective": {
          "grade": "S",
          "source": "auto",
          "manualGrade": null,
          "note": "",
          "historical": false,
          "supersededBy": null,
          "updatedAt": null,
          "history": []
        },
        "hasAnnotation": false
      }
    ],
    "counts": {"total": 1, "S": 1, "A": 0, "B": 0, "C": 0, "D": 0},
    "activeForRebuildCount": 1,
    "lastEngine": null,
    "lastRollback": null,
    "engine": {
      "name": "dsh-context-compression-options",
  "version": "1.3.2",
      "activeBackend": true,
      "autoCompaction": true,
      "autoThresholdTokens": 120000,
      "rebuildBudgetTokens": 12000,
      "recentTailTokens": 6000
    },
    "retention": {
      "available": true,
      "scope": "next-rebuild",
      "schemaVersion": 1,
      "budgetTokens": 12000,
      "tokens": 143,
      "stats": {"S": 1, "A": 0, "B": 0, "Bwritten": 0, "Bhistory": 0, "BhistoryWritten": 0, "C": 0, "Cwritten": 0, "D": 0},
      "omitted": {"B": 0, "Bhistory": 0, "C": 0},
      "items": [
        {
          "id": "demo-input-1",
          "seq": 12,
          "queued": false,
          "grade": "S",
          "originalChars": 12,
          "redacted": false,
          "anchor": "session://session-demo-001/event/12",
          "bucket": "S",
          "included": true,
          "retainedOriginalChars": 12,
          "retainedText": "发布前必须先通知我确认。",
          "note": "",
          "rowIndex": 0
        }
      ]
    }
  }
}
```

自动 `kind` 的具体取值与理由文案属于实现细节，会随规则改进；消费者应使用 `grade`、`historical`、`effective` 等稳定语义字段。榜单只影响下一次重建或回退；修改等级不会追溯改写已经进入日志的上下文卡。

### 4.3 `POST /annotation`

请求：

```json
{
  "sessionId": "session-demo-001",
  "id": "demo-input-1",
  "patch": {"grade": "A", "note": "只需继续跟进，不必逐字保留"}
}
```

`patch` 缺省为 `{}`。支持字段：

| 字段 | 取值 | 行为 |
|---|---|---|
| `grade` | `"S"`/`"A"`/`"B"`/`"C"`/`"D"`，或 `null`/`""` | 设手定等级；`null` 或空串清除手定等级，回退到自动 |
| `note` | string 或 `null` | 去除首尾空白、脱敏、截取最多 2000 字符；`null` 等同空串 |
| `resetAuto` | `true` | 一次清空手定等级与备注；为真时优先于同 patch 的 `grade`/`note` |

`grade` 非法抛 `INVALID_GRADE`；`note` 非字符串且非 `null` 抛 `INVALID_NOTE`；`patch` 不是对象 `INVALID_ANNOTATION`；`id` 无效 `INVALID_INPUT_ID`；`sessionId` 无效 `INVALID_SESSION_ID`。只传 `note` 可单独成立；空 patch 会记录一次无改动的历史动作。保存是同步、原子的插件文件写入，不动会话日志。

成功：

```json
{
  "ok": true,
  "annotation": {
    "grade": "A",
    "note": "只需继续跟进，不必逐字保留",
    "updatedAt": "2026-12-25T00:00:01.000Z",
    "history": [
      {
        "at": "2026-12-25T00:00:01.000Z",
        "action": "grade",
        "grade": "A",
        "note": "只需继续跟进，不必逐字保留"
      }
    ]
  }
}
```

`history[].action` 可为 `grade`、`note`、`reset-auto`；持久记录仅保留最近 20 条，`effective.history` 返回最近 8 条。首次保存该会话也会创建其状态记录；已有快照/旧上下文卡不因这次标注而改写，新设置用于后续重建。

## 5. 快照接口

快照由引擎在真正替换前同步冻结到外置目录，或由回退前冻结安全副本。它们不是 DSH 原生压缩快照，也不能用来替代原始追加日志。以下接口只操作本插件自己的文件。

### 5.1 快照元数据描述对象

`GET /snapshots`、`GET /snapshot`、提醒列表与延期/稍后/清理响应里的快照基础对象具有以下字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `id`、`sessionId`、`sequence` | string、string、number | 快照身份；`sequence` 为同一会话内递增序号 |
| `kind`、`trigger` | string | 引擎产生时如 `pre-manual-compaction`/`pre-auto-compaction`，触发如 `manual`、`pressure`、`context-overflow`；回退前安全副本为 `safety-rollback`/`before-rollback` |
| `compactionId` | string\|null | 对应压缩事务 ID；回退安全副本可为 `null` |
| `createdAt`、`expiresAt` | number | 毫秒创建与到期时刻 |
| `createdAtIso`、`expiresAtIso` | string | 对应 ISO 时间 |
| `schemaVersion` | number | 当前为 `1` |
| `messageCount`、`eventCount` | number | 冻结时活跃消息数与已提交事件总数，不是快照内保存的原始日志条数 |
| `sizeBytes`、`sha256` | number、string | 快照文件精确字节数与摘要 |
| `path` | string | 该快照实际文件的绝对路径，可能仍在旧目录（`keep` 或已迁移） |
| `redacted`、`redactionKinds` | boolean、string[] | 外置副本是否发生脱敏及类型；`redactionKinds` 见于 payload |
| `recoverable` | boolean | 冻结时是否可完整恢复（未脱敏） |
| `rollbackBlockedReason` | string\|null | 不可恢复原因 |
| `outcome` | string | `frozen`、`committed`、`aborted`、`safety-copy`、`safety-only-after-failed-rollback` 等生命周期结果 |
| `snoozedUntil` | number | 提醒静音截止毫秒；0 表示没有静音 |
| `error` | string? | 冻结后失败时可带错误文本 |
| `lastExtendedAt`、`migratedFrom`、`migratedAt` | string? | 最近延期/目录迁移留下的记录（存在时） |

每次列出或读取时根据当前磁盘重新校验，并增补以下派生字段（可能覆盖同名旧值）：

| 字段 | 说明 |
|---|---|
| `verification` | `ok`；或 `tampered`（摘要不符）、`invalid`（JSON/schema/id/session 不符）、`missing`（文件不存在）、`unreadable` |
| `verificationError` | 校验失败的人读原因，否则 `null` |
| `expired` | `expiresAt <= now`；仅表示到期，不表示已删除 |
| `dueForReminder` | 尚未到期且距到期不超过当前提醒窗口；此原始字段不排除静音，合并提醒请用 `/notices` |
| `rollbackAvailable` | `recoverable === true && verification === "ok" && !redacted` |
| `rollbackBlockedReason` | 不允许回退时的原因；可恢复则为 `null` |

### 5.2 `GET /snapshots?sessionId=<可选>`

省略或传空 `sessionId` 返回全部会话的插件快照；传有效 ID 只返回该会话。按 `createdAt` 降序。响应：

```json
{"ok": true, "snapshots": [], "now": 1790000000000}
```

每项是上节描述对象，不含 payload。`now` 为插件存储时钟毫秒数。无效会话 ID 返回 `INVALID_SESSION_ID`。列表不会续期或清理。

### 5.3 `GET /snapshot?id=<快照ID>`

```json
{"ok": true, "snapshot": {"id": "snap-demo", "verification": "ok"}}
```

上面的 `snapshot` 是描述对象示意；真实成功响应在此对象上额外含 `snapshot` 属性，即只读 payload。校验失败时仍可能 HTTP 200，但 `verification !== "ok"` 且 `snapshot: null`；调用者不得把有元数据误认为可恢复。不存在/非法 ID 分别 `SNAPSHOT_NOT_FOUND` 404、`INVALID_SNAPSHOT_ID` 400。

`snapshot` payload（`schema: context-compression-options/snapshot/v1`）主要字段：

| 字段 | 说明 |
|---|---|
| `schema`、`schemaVersion`、`plugin`、`pluginVersion` | 格式与生成插件版本 |
| `id`、`sessionId`、`title`、`cwd`、`createdAt`/`createdAtIso`、`sequence`、`kind`、`trigger`、`compactionId`、`expiresAt`/`expiresAtIso` | 冻结上下文元数据 |
| `recoveryModel` | 当前 `plugin-restoration-card/v1`；恢复是恢复卡语义，不是逐消息原生还原 |
| `source` | `{seq,replaceGeneration,activeNodeSeqs}`，冻结时的会话位置 |
| `originalActiveMessageCount`、`originalEventCount` | 冻结前计数 |
| `activeMessages` | 已脱敏处理的活跃消息只读转录来源；回退卡据此生成 |
| `userEntries`、`annotations` | 当时逻辑活跃的用户条目与标注的脱敏副本，用于历史基线 |
| `redacted`、`redactionKinds` | 是否脱敏及命中的种类 |

查看只读，不执行其中内容，也不自动续期。真实快照文件位置与索引见 [持久化格式](#12-本地持久化格式)。

### 5.4 `GET /snapshot/download?id=<快照ID>`

成功为附件下载，响应体是磁盘快照的原始 JSON 字节：

- `Content-Disposition: attachment; filename="<id>.json"`；
- 仍带 `nosniff`、`no-referrer`、`no-store`；
- 仅当 `verification === "ok"`；篡改、缺失、无效、不可读抛 `SNAPSHOT_UNAVAILABLE` 409，不返回被篡改字节。

### 5.5 `POST /snapshot/extend`

```json
{"id": "snap-demo", "days": 7}
```

`days` 省略时用当前设置的 `defaultRetentionDays`；否则必须是 **1–3650 的整数**，否则 `INVALID_EXTENSION`。新到期时间从 `max(原 expiresAt, 当前时间)` 起加 `days × 24h`，所以对已到期快照是从现在起续期。同时清空 `snoozedUntil`，记录 `lastExtendedAt`。响应 `{"ok":true,"snapshot":{…描述对象…}}`。不会修改快照文件内容或其 SHA-256。

### 5.6 `POST /snapshot/snooze`

```json
{"id": "snap-demo", "hours": 24}
```

`hours` 省略时 24；须为有限数值且在 1–168 小时，内部向零截断小时写入 `snoozedUntil = now + hours × 3600s`，否则 `INVALID_SNOOZE`。只静音提醒，不改 `expiresAt`、不延期；已到期（`expiresAt <= now`）抛 `ALREADY_EXPIRED`，必须先延期或清理。响应同上为 `snapshot` 描述对象。

### 5.7 `POST /snapshot/delete`

```json
{"id": "snap-demo", "onlyIfExpired": true}
```

`onlyIfExpired` 只有严格 `true` 才启用到期保护；省略/false 允许明确删除任意存在的本插件快照。保护开启而未到期抛 `NOT_EXPIRED`。成功响应：

```json
{"ok": true, "id": "snap-demo", "deleted": true, "originalSessionUntouched": true}
```

清理只删除索引指向的、文件名等于 `<id>.json` 的插件外置副本及索引项；文件本已缺失也可移除索引项。路径安全检查失败 `UNSAFE_SNAPSHOT_PATH`，真实删除 I/O 失败 `SNAPSHOT_DELETE_FAILED`。不会删除 DSH 会话日志、其他快照、标注或设置，也不会回滚已经发生的压缩。

### 5.8 `POST /snapshots/delete`

```json
{"sessionId": "session-demo-001", "confirm": true}
```

`confirm` 必须严格为 `true`，否则 `CONFIRM_REQUIRED`。省略 `sessionId` 或传空值删除本插件全部对话的外置快照；传有效会话 ID 只删除该会话。未到期、仍可回退的副本也会被删除。成功响应：

```json
{"ok":true,"scope":"session","sessionId":"session-demo-001","requestedCount":2,"deletedCount":2,"deletedIds":["snap-demo"],"freedBytes":2048,"failed":[],"complete":true,"originalSessionUntouched":true}
```

每个文件仍须通过 `<id>.json` 路径安全校验；不可删除的条目保留在索引中并列入 `failed`，此时 `complete:false`。只改本插件外置文件与索引，不删除 DSH 会话日志、标注、设置或当前上下文。

## 6. 回退接口

回退只对**当前打开且仍存活**的同一会话生效。预览无副作用；执行前需要预览中的 `currentSeq` 和明确确认。该功能不是原生上下文逐消息无损还原：它追加一条 `rollback-restore-v1` 恢复卡，以单条 user 消息转录非 system 活跃内容，旧追加日志保留，外部副作用不撤销。

### 6.1 `POST /rollback/preview`

```json
{"sessionId": "session-demo-001", "snapshotId": "snap-demo"}
```

响应 `{"ok":true,"preview":{…}}`。`preview`：

| 字段 | 说明 |
|---|---|
| `sessionId`、`snapshotId` | 请求对象 |
| `allowed`、`blocker` | 当前是否允许；不允许时 `blocker` 为原因 |
| `currentSeq` | 当前活动会话序号，可作为确认时 `expectedSeq` |
| `target` | `{id,sequence,createdAt,createdAtIso,targetSeq,messageCount,sizeBytes,sha256}`；`targetSeq` 来自快照 `source.seq` |
| `willRemoveFromModel` | 自目标位置之后已提交记录的估算影响计数：`inputs`、`assistantReplies`、`toolCalls`、`toolResults`、`otherRecords`、`totalRecords`。这是从快照时点之后的日志统计，不是执行承诺的逐条删除 |
| `guarantees` | `{sameSession:true,noFork:true,rawLogRewritten:false,sideEffectsUndone:false,autoRerun:false}` |
| `warning` | 警告：只替换同会话当前有效上下文；后续记录不再进入模型但仍保留；外部副作用不撤销；不自动重跑或重发输入 |

下列情况 `allowed:false` 且给出 `blocker`：目标外置副本不满足 `rollbackAvailable`（脱敏、篡改、缺失、无效等）；会话未实时打开（`SESSION_NOT_LIVE` 409，不返回预览）；没有实时 Agent；Agent 非 idle（`status !== 'idle'`，生成/工具/等待交互）；活跃 compaction 锁。仅查看预览不冻结或修改任何状态。

### 6.2 `POST /rollback`

```json
{
  "sessionId": "session-demo-001",
  "snapshotId": "snap-demo",
  "confirm": true,
  "expectedSeq": 100
}
```

- `confirm` 必须为布尔 `true`，否则 `CONFIRMATION_REQUIRED` 409，`details.preview` 给出影响范围。
- `expectedSeq` 可选；提供时必须与执行时实时 `session.seq` 一致，否则 `SESSION_CHANGED` 409，提示重新预览，避免确认后新到的输入被意外移出。
- 预览门禁再次检查；不允许为 `ROLLBACK_BLOCKED` 409（`details.preview`）。执行中 Agent 又忙可能 `SESSION_BUSY`。

执行顺序：重新核对空闲、序号、锁与工具配对 → 先冻结当前状态为 `safety-rollback` 安全副本（失败则原上下文不动）→ 生成确定性恢复卡 → 在同一会话追加 `compaction/start`、`compaction/summary`（`model: rollback-restore-v1`）、替换活跃范围的新 `user/message`、`compaction/end` → `flush` 持久化 → 在插件状态记录回退与基线用户 ID。system 消息不由旧快照覆盖；当前系统头若受保护则保留。成功事务由 Agent `runMaintenance` 串行执行。

成功响应：

```json
{
  "ok": true,
  "sameSession": true,
  "sessionId": "session-demo-001",
  "restoredSnapshotId": "snap-demo",
  "safetySnapshotId": "snap-new-safety-id",
  "compactionId": "uuid",
  "summarySeq": 102,
  "replaceSeq": 104,
  "summary": "同一会话已追加恢复型替换；原始追加日志未改写，外部副作用未撤销。"
}
```

之后：目标快照冻结时点前已有的基线用户输入保留逻辑活跃；目标之后被移出的输入标为 `rolled-back` 且不参与未来重建；安全副本是当前回退前状态的新快照，可继续用于再次恢复。`safetySnapshotId` 及序号为示意值。回退错误码见 [错误码](#9-错误码速查)。

## 7. 提醒与设置接口

### 7.1 `GET /notices`

遍历所有会话的插件快照并在读取时判断；响应：

```json
{
  "ok": true,
  "generatedAt": 1790000000000,
  "generatedAtIso": "2026-12-25T00:00:00.000Z",
  "expired": [],
  "due": [],
  "count": 0
}
```

- `expired`：`expiresAt <= now`。
- `due`：尚未到期、距到期不超过 `reminderLeadHours` 小时，且 `snoozedUntil <= now`（没有静音）。
- 两数组元素都是快照描述对象。`count = expired.length + due.length`。到期只进入提醒，绝不静默删除；GET 不标记已读，也不改变状态。页面可分别对选中项调用延期、稍后提醒、仅清理到期副本。

### 7.2 `GET /settings`

```json
{
  "ok": true,
  "settings": {
    "snapshotDirectory": "C:\\Users\\demo\\.dsh\\context-compression-options\\snapshots",
    "writable": true,
    "error": null,
    "defaultRetentionDays": 7,
    "reminderLeadHours": 24,
    "updatedAt": null,
    "rootDirectory": "C:\\Users\\demo\\.dsh\\context-compression-options",
    "indexFile": "C:\\Users\\demo\\.dsh\\context-compression-options\\index.json",
    "defaultDirectory": "C:\\Users\\demo\\.dsh\\context-compression-options\\snapshots",
  "pluginVersion": "1.3.2"
  }
}
```

路径为示意。`snapshotDirectory` 始终是解析后的生效绝对路径；`writable` 来自真实目录探测（不存在会尝试创建可写验证目录），失败时 `error` 给原因，`GET` 本身仍成功，便于设置页展示。`updatedAt` 为 ISO 时间或 `null`。`rootDirectory`、`indexFile`、`defaultDirectory`、`pluginVersion` 只读。

### 7.3 `POST /settings`

只读取以下四个自有字段，其它键忽略：

```json
{
  "snapshotDirectory": "D:\\DSHData\\cco-snapshots",
  "directoryMode": "migrate",
  "defaultRetentionDays": 14,
  "reminderLeadHours": 48
}
```

字段均可省略，仅验证并写入给出的项（`snapshotDirectory` 只有非空字符串才尝试修改；清空不能把目录重置为默认）。

| 字段 | 规则或日志 |
|---|---|
| `defaultRetentionDays` | Number 后必须整数 1–3650，否则 `INVALID_RETENTION`；只影响以后冻结快照的初始到期 |
| `reminderLeadHours` | 有限数值先范围 1–720，再向零截断，否则 `INVALID_REMINDER`；动态影响提醒窗口 |
| `snapshotDirectory` | 支持绝对/规范化路径及 `~` 用户目录展开；先探测新目录可写，不可用 `SNAPSHOT_DIR_INVALID` |
| `directoryMode` | 仅当规范化后目录确实改变且新目录可用时必填：`migrate` 或 `keep`；缺失/其它值 `DIRECTORY_MODE_REQUIRED` |

- **同目录**：只规范化并保存，`mode:null`，`migratedCount:0`。
- **`keep`**：未来新快照写新目录；索引里旧快照的绝对 `path` 留在旧目录，不复制、不改引用。
- **`migrate`**：逐份读取旧快照并核对索引 SHA-256；复制字节到新目录原子写入；若目标已有同名文件，摘要相同可复用，不同则 `MIGRATION_TARGET_EXISTS`；复制后再核对摘要。全部通过后把索引引用原子切到新目录并记录 `migratedFrom/migratedAt`，**保留旧目录副本作备份，不删除**。任一步失败清理本次新写文件、保持旧设置与旧引用；首次新建目录也会尝试移除。错误可为 `SNAPSHOT_CHECKSUM_MISMATCH`、`MIGRATION_VERIFY_FAILED`、`MIGRATION_FAILED` 等。索引/设置最终写入失败为 `SETTINGS_SAVE_FAILED`，代码尝试回滚两文件与新建副本。

成功响应含 `ok:true` 及 `settings`、`mode`、`migratedCount`、`message`、`previousDirectory`。`settings` 是保存后重新探测得到的完整对象；`previousDirectory` 是修改前生效目录。目录迁移不触碰 DSH 原始会话日志，也不改已生成上下文卡。并发或外部手动改文件造成的风险不由该接口承担；维护时应避免同时改索引或迁移目标。

## 8. 更新接口

更新器是 `engine.updater`（`HotUpdater` 实例）。HTTP 只暴露读状态、强制检查、请求安装；没有“指定 URL、版本或关闭配置”的接口。状态恢复与错误恢复详见 [更新文档](UPDATE.md)。

### 8.1 更新状态对象

`GET /update/status` 返回 `{"ok":true,"update":<状态对象>}`。它是内存状态与 `updates/state.json` 的只读快照，并动态补充能力字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `schema` | string | `context-compression-options/update-state/v1` |
| `currentVersion` | string | 当前运行模块版本，覆盖持久化值 |
| `status` | string | 见下表；恢复未知值归 `idle` |
| `message` | string | 当前面向用户的说明 |
| `latestVersion`、`previousVersion`、`targetVersion` | string\|null | 官方最新版、更新前版本、本次目标版本 |
| `available` | boolean | 当前是否标为有可用更新；开始安装或失败时通常为 false |
| `lastCheckAt`、`completedAt`、`updatedAt` | string\|null | 最近检查开始、接管完成、最后一次写状态的 ISO 时间；初始未写入时 `updatedAt` 可缺省。`completedAt` 只属于实际完成接管的版本：恢复旧实例遗留的 `installing` 时一律写接管当时时间，不继承其旧值；同一进程再次读取已为 `updated` 的记录时保留原值 |
| `releaseUrl`、`assetName`、`sha256`、`sizeBytes` | string/number\|null | 官方 Release 页面、目标资产名、清单摘要、Release 声明大小 |
| `error` | object\|null | 通常 `{code,message}`；成功或空闲为 `null` |
| `recovery` | object\|null | 安装恢复信息；见下 |
| `attemptId`、`processId` | string/number\|null | 安装尝试身份与写入状态的进程号 |
| `enabled`、`autoInstall`、`intervalHours` | boolean、boolean、number | 当前运行配置生效值 |
| `busy` | boolean | `this.task !== null`，有检查或安装在执行/排队 |
| `runningTask`、`busyLabel` | string\|null | 任务种类 `check`/`install`；忙碌提示文本或 `null` |
| `capabilities` | object | `{manager:boolean,hmr:boolean}`；`manager` 要求提供者可取 `installBundle` 与 `removeBundle`，`hmr` 为提供者是否可用。实际 HMR/降级路径仍可能因目录或安装器返回值失败 |

`status` 取值：

| 值 | 含义 / 可观察条件 |
|---|---|
| `idle` | 初始、被关闭、重启后归整、或瞬时任务被打断后的可重试状态 |
| `checking` | 正在检查官方 Release；已写 `lastCheckAt` |
| `available` | 更高稳定版候选通过元数据与清单检查，等待安装 |
| `up-to-date` | 官方最新正式版不高于当前版本 |
| `downloading` | `requestInstall` 已入队，尚未写 `installing` |
| `installing` | 校验通过，已开始或准备 HMR 文件替换，等待新实例确认 |
| `updated` | 新版本已在同进程确认运行，备份已处理 |
| `restart-required` | 无 HMR，官方管理器接收包，需重启 |
| `failed` | 最近检查或安装失败；读 `error`、`message`，安装失败还可能带 `recovery` |

`recovery` 的可能形状：

- HMR 进行中：`{strategy:"hmr-file-swap",backupPath:"<绝对路径>"}`。
- HMR 失败且已恢复：`{strategy:"hmr-file-swap",restored:true,...}`，成功恢复后 `backupPath` 会被省略；若恢复失败可带 `restored:false`、`backupPath`、`rollbackError`。
- 新版确认接管后：`cleaned:true`，不保留备份路径。
- 无 HMR 安装被接收：`{stagedResult:{changed,application,stage,version,bundle,restartReason,error}}`。

### 8.2 `GET /update/status`

示例（已是最新的典型形状；缺省字段随状态变化）：

```json
{
  "ok": true,
  "update": {
    "schema": "context-compression-options/update-state/v1",
  "currentVersion": "1.3.2",
    "status": "up-to-date",
  "message": "已是最新版本 v1.3.2。",
  "latestVersion": "1.3.2",
    "available": false,
    "previousVersion": null,
    "targetVersion": null,
    "lastCheckAt": "2026-12-25T00:00:00.000Z",
    "completedAt": null,
    "updatedAt": "2026-12-25T00:00:01.000Z",
  "releaseUrl": "https://github.com/JY129279/dsh-context-compression-options/releases/tag/v1.3.2",
    "assetName": null,
    "sha256": null,
    "sizeBytes": null,
    "error": null,
    "recovery": null,
    "attemptId": null,
    "processId": null,
    "enabled": true,
    "autoInstall": true,
    "intervalHours": 6,
    "busy": false,
    "runningTask": null,
    "busyLabel": null,
    "capabilities": {"manager": true, "hmr": true}
  }
}
```

`manager`、`hmr` 与时间为示意。读取不触发网络请求。

### 8.3 `POST /update/check`

正文可为空或 `{}`。它调用 `updater.check({force:true})`：**手动调用不受 `hotUpdate:false` 或上次检查间隔阻止**，已有任务则等待/返回当前任务。成功 HTTP 包络为 `{"ok":true,"update":{…完整状态对象…}}`。

注意：网络失败、限流、Release 不符合契约或校验清单冲突通常被更新器捕获为 `update.status="failed"` 和 `update.error`，HTTP 仍是 200/`ok:true`。只有 JSON 正文不合法等请求错误才走标准非 2xx 错误。发现更新返回 `available`；没有更高版本返回 `up-to-date`；不会在这个过程中下载 tgz。

### 8.4 `POST /update/install`

正文可为空或 `{}`。没有指定版本/地址的参数。同步前置检查 `assertUpdaterReady`：

- 更新器未初始化或不可用：`UPDATE_UNAVAILABLE` 503；
- `busy`：`UPDATE_BUSY` 409，`details` 为当前更新状态对象；
- 没有内存中已核对且比当前高的候选：`UPDATE_NOT_AVAILABLE` 409，需先成功调用 check。

通过后调用 `requestInstall()`，在后台任务真正释放前先排入 `setImmediate`，使 HTTP 能先返回：

```json
{
  "ok": true,
  "accepted": true,
  "update": {
    "status": "downloading",
    "busy": true,
    "runningTask": "install",
    "message": "正在下载并校验 vX.Y.Z…"
  }
}
```

这里只展示关键字段。`accepted:true` 只表示已入队，**不表示下载、校验或激活成功**。后续通过 `/update/status` 观察 `installing → updated/restart-required/failed`。若 HMR 接管，旧路由随旧插件代被替换，页面应通过新的 Host 状态继续观察；若同步前置通过但异步失败，错误落在状态对象而不是原 HTTP 响应。客户端不要在 `busy:true` 时循环发安装请求。

## 9. 错误码速查

### 9.1 HTTP 同步错误

大多数参数校验错误是 400；下表突出有特殊状态或跨层语义的错误。`details` 为空时省略细节。

| HTTP | `error.code` | 触发位置与含义 |
|---:|---|---|
| 413 | `REQUEST_TOO_LARGE` | POST 正文声明或实际超过 64 KiB |
| 400 | `INVALID_JSON` | 非 JSON 或顶层不是对象 |
| 400 | `MISSING_PARAMETER` | 必填字符串缺失或为空 |
| 400 | `INVALID_SESSION_ID`、`INVALID_SNAPSHOT_ID`、`INVALID_INPUT_ID`、`INVALID_ID`、`INVALID_GRADE`、`INVALID_NOTE`、`INVALID_ANNOTATION`、`INVALID_SETTINGS` | 路径/输入/标注校验 |
| 503 | `SESSION_PERSISTENCE_UNAVAILABLE` | 归档会话需要读取持久服务但当前组合没有 |
| 404 | `SESSION_READ_FAILED` | 归档或指定会话读取失败 |
| 404 | `SNAPSHOT_NOT_FOUND` | 索引无此快照 |
| 400/409/500 | `SNAPSHOT_DIR_INVALID`、`DIRECTORY_MODE_REQUIRED`、`INVALID_RETENTION`、`INVALID_REMINDER`、`SNAPSHOT_CHECKSUM_MISMATCH`、`MIGRATION_TARGET_EXISTS`、`MIGRATION_VERIFY_FAILED`、`MIGRATION_FAILED`、`SETTINGS_SAVE_FAILED` | 设置验证、迁移或保存失败；设置变更失败保留旧设置，多数为 400，内部 I/O 可为 500 |
| 400 | `INVALID_EXTENSION`、`INVALID_SNOOZE`、`ALREADY_EXPIRED`、`NOT_EXPIRED` | 延期/稍后提醒/清理边界 |
| 409 | `SNAPSHOT_UNAVAILABLE` | 下载时快照校验不通过或不完整 |
| 500 | `SNAPSHOT_DELETE_FAILED`、`UNSAFE_SNAPSHOT_PATH`、`INDEX_UNSUPPORTED` | 删除/索引安全失败，不应重试为“已清理” |
| 409 | `SESSION_NOT_LIVE` | 预览/回退要求会话当前打开且存活 |
| 400 | `SNAPSHOT_SESSION_MISMATCH` | 快照不属于所给会话 |
| 409 | `ROLLBACK_BLOCKED`、`CONFIRMATION_REQUIRED`、`SESSION_BUSY`、`SESSION_CHANGED`、`SESSION_NOT_QUIESCENT`、`NO_ACTIVE_CONTEXT`、`ROLLBACK_CARD_EMPTY`、`ROLLBACK_CANCELLED`、`AGENT_UNAVAILABLE` | 回退门禁或忙碌/取消；先处理 `preview.blocker` 或重新预览 |
| 500 | `SAFETY_FREEZE_FAILED`、`ROLLBACK_FAILED` | 安全副本冻结失败（上下文未动）或回退事务异常 |
| 503 | `UPDATE_UNAVAILABLE` | 更新器未初始化/无 `requestInstall` |
| 409 | `UPDATE_BUSY`、`UPDATE_NOT_AVAILABLE` | `/update/install` 已有任务，或没有已核对候选 |
| 500 | `INTERNAL_ERROR` 或未归类错误 | 非 `CcoError` 的意外错误；`message` 已截断，`details:null` |

`CcoError` 默认状态为 400，因此某些写入 I/O 包装错误的实际 HTTP 状态可能随抛出点不同；集成方应以 `error.code` 和 `ok:false` 为主要分支，HTTP 状态用于通用重试/鉴权处理。

### 9.2 异步更新错误（`update.error.code`）

这些不是 HTTP 错误包络，而是 `/update/check`、`/update/install` 之后的 `update.status="failed"` 原因。源码中的 `UpdateError` 代码及语义：

| 类别 | 代码 |
|---|---|
| 网络和源 | `UPDATE_FETCH_UNAVAILABLE`、`UPDATE_NETWORK`、`UPDATE_TIMEOUT`（归一化）、`UPDATE_HTTP_ERROR`、`UPDATE_RESPONSE_TOO_LARGE` |
| Release 元数据 | `RELEASE_METADATA_INVALID`、`RELEASE_NOT_STABLE`、`RELEASE_ASSET_MISSING`、`INVALID_VERSION` |
| 校验清单 | `CHECKSUM_FILE_INVALID`、`CHECKSUM_MISSING`、`CHECKSUM_CONFLICT` |
| 包与摘要 | `CHECKSUM_MISMATCH`、`PACKAGE_EMPTY`、`PACKAGE_TOO_LARGE`、`PACKAGE_TARBALL_INVALID`、`PACKAGE_TARBALL_UNSAFE_PATH`、`PACKAGE_TARBALL_UNSUPPORTED_ENTRY`、`PACKAGE_IDENTITY_INVALID`、`PACKAGE_VERSION_MISMATCH` |
| 安装/激活 | `UPDATE_NOT_INSTALLED`、`INSTALLED_PACKAGE_MISSING`、`UPDATE_MANAGER_UNAVAILABLE`、`UPDATE_INSTALL_FAILED`、`UPDATE_TAKEOVER_UNCONFIRMED` |
| 恢复/竞态 | `UPDATE_INTERRUPTED`（重启恢复时发现上次未完成）；直接调用类方法时还可能看到 `UPDATE_NOT_AVAILABLE` |
| 未分类 | `UPDATE_ERROR`（`normalizeError` 的兜底，含超时或原始异常文本） |

请求超时在底层常被包装为 `UPDATE_NETWORK`，所以不要把 `UPDATE_TIMEOUT` 当作唯一超时表现。未知新 code 应按失败处理并展示 `message`，不要自动绕过校验。

## 10. 内部模块接口（维护者）

以下供修改本仓库或写白盒测试使用，**不是第三方接入承诺**。`package.json#exports` 只公开下列入口；`./src/*.js` 没有导出映射，稳定集成请使用 DSH 插件机制或上述 HTTP。

| `package.json#exports` | 文件 | 说明 |
|---|---|---|
| `.` | `index.js` → `src/engine.js` | 默认导出 Host `PriorityCompactionEngine` 类 |
| `./client` | `client.js` | 浏览器端 DSH Client 模块；正式加载由 `dsh.client` 声明 |
| `./locale/*.json` | `locale/` | 本地化资源 |
| `./icon` | `icon.svg` | 图标 |
| `./package.json` | `package.json` | 包元数据 |

### 10.1 Host 入口 `PriorityCompactionEngine`

- 构造：`new PriorityCompactionEngine(ctx, config = {})`，继承 `@deepseek-ai/dsh-compaction` 的 `CompactionEngine`；`static inject = ['sessions', 'tokenMeter']`。
- DSH 生命周期：`ctx.effect(...)` 启停更新器；`ctx.inject(['connection'], ...)` 注册 HTTP。可用时读取 `ctx.sessions`、`ctx.tokenMeter`、`ctx.get('sessionPersistence')`、`ctx.get('agents')`、`ctx.get('pluginManager')`、`ctx.get('hmr')`。
- 压缩后端方法：
  - `compactIfNeeded(agent, trigger, signal)`：`trigger="pressure"` 时先量 token，低于 `autoThresholdTokens` 返回 `null`；否则进入接管。溢出路径由监听器调用并决定是否重试。无可替换范围/无活跃条目可返回 `null`。
  - `compactNow(agent, signal, sourceCommandId)`：手动路径，经 `agent.runMaintenance(task)`，成功后 `flush`，返回压缩结果；门禁/预算/提交错误映射为 `ManualCompactionError` 类别（`busy`、`summary`、`commit`、`persistence`、`cancelled` 等）。
  - `compactRegion(start, end, agent, signal)`：对指定原生 surface 起止节点接管，不能提交时抛错。
- 控制面方法：`getBoard(sessionId)`、`annotate(sessionId,id,patch)`、`rollbackPreview(sessionId,snapshotId)`、`rollback(sessionId,snapshotId,options?)`、`extendSnapshot(id,days)`、`snoozeSnapshot(id,hours)`、`deleteSnapshot(id,onlyIfExpired=false)`、`readSessionEvents(sessionId)`、`disposeStore()`。`options` 为 `{confirm:boolean,expectedSeq?:number, signal?:AbortSignal}`。
- 只读属性：`version`（运行版本）、`snapshotDirectory`、`store`（`ContextStore`）、`updater`（`HotUpdater`）、`startedAt`。
- 自动监听仅在 `autoCompaction !== false` 时注册：`agent/pre-step` 尝试 `pressure`；`agent/request-finish` 仅在结束原因为 `error`/`aborted`、`reason.failure.code` 为 `CONTEXT_WINDOW_EXCEEDED`、未取消且该 Agent 未达到一次重试预算时尝试 `context-overflow`，提交产生新 surface 后返回 `{kind:'retry'}`；`agent/status` idle 与新的 assistant 消息清理重试记录。失败保留原上下文并写插件状态。

`buildPriorityCard(...)` 的返回值另含 `retention:{schemaVersion,items,omitted,stats,tokens}`，是同一张待写卡的脱敏逐条投影；`getBoard` 在其上补充 `available:true`、`scope:"next-rebuild"`、`budgetTokens` 和 `rowIndex`。引擎给 `buildPriorityCard` 注入 `estimate`（优先调用 Host `tokenMeter.estimateMessage()`）；它同时决定 S/A 必需项是否冲突、逐条 B/C 是否入选、必需页脚与最终完整性门。投影构建失败时 `getBoard` 仍返回榜单，只把 `retention.available` 置为 `false`；S/A 必需内容、预算校验、模型可见重建卡文本与提交结果均不以预览为替代。`PriorityCompactionEngine.getBoard` 是只读控制面，不获取压缩锁，也不改变 `lastEngine`。

一次成功接管的 `compaction/summary` 元数据含 `provider:"dsh-context-compression-options"`、`model:"priority-rebuild-v1"`（回退为 `rollback-restore-v1`）、`shadowedRange`、`shadowedSeqs`、`shadowedTokenCount`。提交是四条连续的 DSH 会话事件：生命周期开始、摘要、带 `surfaceOp.replace` 的 `user/message`、生命周期结束；回退同理。预算冲突 `BudgetConflictError` / `BUDGET_CONFLICT`、完整性失败 `IntegrityError` / `INTEGRITY_FAILED` 在替换前阻止提交。`NO_USEFUL_SHRINK` 表示重建卡估算不比被替换范围小，保留原上下文。

内部纯函数/辅助类（不在 exports map，不保证跨版本稳定）：

| 模块 | 导出 |
|---|---|
| `src/store.js` | `ContextStore`、`DEFAULT_SETTINGS`、`SNAPSHOT_SCHEMA` |
| `src/analyzer.js` | `splitAtomic`、`gradeClause`、`extractDecisions`、`analyzeInputs`、`effectiveEntry` |
| `src/rebuild.js` | `BudgetConflictError`、`IntegrityError`、`checkCardIntegrity`、`estimateTokens`、`renderContent`、`messageText`、`attachmentSummary`、`buildPriorityCard`、`buildRollbackCard` |
| `src/session-index.js` | `rawUserInputs`、`isLogicallyActive`、`buildBoard`、`messageText` |
| `src/server.js` | `API_BASE`、`registerHttpApi` |
| `src/util.js` | `PLUGIN_ID`、`PLUGIN_TITLE`、`PLUGIN_VERSION`、`PROTOCOL_VERSION`、`GRADES`、`GRADE_RISK`、`CcoError`、时间/原子写/脱敏/标识符校验等辅助 |

### 10.2 更新器 `src/updater.js`

纯函数与常量：

- `parseStableVersion(value)` → `{major,minor,patch}` 或 `null`；`compareVersions(a,b)` → `-1|0|1`；`isNewerVersion(candidate,current)` → boolean。只接受 `v?X.Y.Z` 稳定形式。
- `parseChecksums(text)` → `Map<filename,lowercase sha256>`；畸形/重复抛 `UpdateError`。
- `inspectPackageTarball(gzipBytes,{maxExtractedBytes=32MiB,maxFiles=512}={})` → `{manifest,files,contents,count,extractedBytes}`，不写盘；`contents` 为包内路径到 `Buffer` 的映射。
- `UPDATE_SCHEMA`、`UPDATE_REPOSITORY`、`UPDATE_API_URL`、`UPDATE_DOWNLOAD_BASE`、`UPDATE_PACKAGE_NAME`、`UPDATE_MAX_ARCHIVE_BYTES`、`UPDATE_MAX_EXTRACTED_BYTES`、`UPDATE_MAX_FILES`、`UpdateError(code,message,details?)`、`assertUpdaterReady(updater)`。

`HotUpdater` 构造选项均为可选（`updatesDirectory` 必须提供）：`currentVersion="0.0.0"`、`packageName=UPDATE_PACKAGE_NAME`、`enabled=false`、`autoInstall=true`、`intervalHours=6`、`initialDelayMs=4500`、`managerProvider`、`hmrProvider`、`fetchImpl`、`clock`、`releaseApiUrl`、`downloadBase`、`requestTimeoutMs=20000`、`maxAssetBytes=4MiB`、`logger`、`installedRoot`（默认本模块上级包目录）。测试可注入 `fetchImpl`、时钟、提供者；引擎仅在 `NODE_ENV=test` 且回环 URL 时改更新源。

实例接口：

| 成员 | 说明 |
|---|---|
| `snapshot()` | 返回可 JSON 序列化的状态 + 动态配置与能力，见 8.1 |
| `start()` / `stop()` | 启动或清理首次/周期定时器；`enabled:false` 时 `start` 不装定时器；定时器 `unref` |
| `check({force=false,auto=false}={})` | 返回 Promise<状态快照>；自动且 disabled 直接返回；非 force 且 `lastCheckAt` 在间隔内直接返回；已有任务复用其 promise；内部错误归一为失败状态 |
| `hasPendingUpdate` | getter：内存候选版本确实高于当前版本 |
| `requestInstall()` | 同步返回入队后的快照；已有任务则直接返回快照；无候选则写失败状态；后台任务完成后 `task` 清理 |
| `whenIdle()` | 等待当前 task（检查或安装）settle 后返回 `snapshot()`，供测试/调用者同步 |

`HotUpdater` 没有公共“取消安装”或“指定包路径安装”的方法。HMR 与管理器能力由 DSH 提供，更新器不自己重写 DSH HMR。

## 11. 错误处理建议

见上文 [9.1 HTTP 同步错误](#91-http-同步错误) 与 [9.2 异步更新错误](#92-异步更新错误updateerrorcode)。写集成错误处理时：

1. 先判断传输/JSON 是否有效并按 `ok:false` 读取 `error.code`；不要把 HTML 或非 JSON 当成功。
2. 对 409 的短暂状态（`SESSION_BUSY`、`UPDATE_BUSY`、`NOT_EXPIRED` 等）展示原因或等待用户操作；不要盲目重试写请求。
3. 对校验/身份/路径/摘要错误不重试绕过；按 `message` 修复配置或由维护者重新发布。
4. 对 `/update/*` 与回退这类有异步阶段的动作，以状态读取/重新预览为准，不根据第一响应推断最终完成。

## 12. 本地持久化格式

这些是插件自有文件的可观察结构，便于备份、迁移和排错；不是建议手改的写入 API。手改可能造成索引/摘要不一致或状态不守恒，正常操作应走 HTTP/页面。目录以 `DSH_HOME/dsh-context-compression-options/` 为根（默认 `~/.dsh/...`）。

| 文件 | 格式与边界 |
|---|---|
| `settings.json` | `{snapshotDirectory,defaultRetentionDays,reminderLeadHours,updatedAt}`；保存页面的生效选择 |
| `index.json` | `{version:1,snapshots:[…]}`；每项含快照元数据、绝对 `path`、`sha256`、`expiresAt`、可恢复性、结果/静音等。文件原子替换；版本不符抛 `INDEX_UNSUPPORTED`，不自动覆盖未知格式 |
| `annotations/<sessionId>.json` | `{version:1,sessionId,annotations:{<inputId>:{grade,note,updatedAt,history}},rollbacks:[…],lastEngine,updatedAt}`；标注历史最多 20、回退记录最多 100；与 DSH 日志分离 |
| `updates/state.json` | `context-compression-options/update-state/v1` 更新状态，见第 8 节 |
| `updates/<包名>-<版本>.tgz` | 已通过下载校验的候选 npm 归档缓存；不是用户快照 |
| `<snapshotDirectory>/<snap-id>.json` | 独立可读快照，`context-compression-options/snapshot/v1`；记录字节的 SHA-256 在索引元数据中。默认在 `snapshots/`，可被用户选择迁移到其它目录 |

**浏览器端外观偏好（不属于 Host HTTP 或插件 JSON）：** 悬停卡的「黑色蒙版不透明度」是每个浏览器各自保存的纯客户端 UI 状态，键为 `localStorage["dsh-context-compression-options.label-opacity"]`，值为 `20`–`100` 的整数百分比，缺省 `100`。读取时，缺失、空串或非有限数值回退为 `100`；其余有限数值先四舍五入，再夹紧到 `[20,100]`。存储不可用或写入抛错时保留默认/当前内存值，不阻断悬停预览。该偏好只改变前景不透明悬停卡的纯黑背景蒙版 alpha，不改变文字/描边透明度，不提交任何 HTTP 请求，也不进入会话、标注、快照、设置或更新状态。本版不提供修改该偏好的 HTTP 接口；用户通过悬停卡顶部滑杆与「恢复默认」操作。

所有插件自有 JSON 写入使用同目录临时文件再原子替换，并设受限默认权限（文件 0600、目录 0700；实际平台支持为准）。快照目录的用户选择经真实可写性验证。没有任何 HTTP 接口接收任意文件系统路径并直接读写该路径：只有 `/settings` 的 `snapshotDirectory` 是显式、受约束的目录选择。

## 13. 版本兼容与限制

- **原生 DSH 契约有版本绑定**：`peerDependencies` 固定 `@deepseek-ai/cordis@4.2.0`、`@deepseek-ai/dsh-compaction@0.3.0-rc.2`、`@deepseek-ai/dsh-llm@0.3.0-rc.2`，可选 `@deepseek-ai/dsh-session@0.3.0-rc.2`。只有 DSH 0.3.0-rc.2 实测；DSH 升级可能改变编译/压缩接口、HMR 或会话事件格式，需重新验证。
- **HTTP 为同源页面控制面**：路由未暴露为独立公网 API，没有自带跨域或 bearer token 方案；是否可访问由 DSH 连接层的同源/鉴权决定。请勿将 DSH 端口直接暴露给不可信网络。
- **回退有语义边界**：`sameSession:true` 不等于原生逐消息可逆；旧 assistant/tool 成为恢复卡内的角色转录，外部副作用不撤销。被移出的输入仍是榜单历史，不回退不代表删除原日志。
- **脱敏是保守替换**：外置快照/榜单/备注避免常见密钥形态，但无法保证覆盖所有秘密；含替换标记的快照 `recoverable:false`，只读不可回退。S 级原文用于模型上下文时按用户要求逐字保留，不因此写入未脱敏外置副本。
- **内部导出会变**：第 10 节的深层模块与 payload 的非声明辅助字段不承诺独立 semver。持久化格式有 `schema`/`version` 标记；遇到未知索引版本会拒绝覆盖而不是猜测迁移。
- **验证不代表线上服务承诺**：自动更新访问 GitHub 的可用性取决于用户网络、限流与 Release 实际状态；无 HMR 或无管理器时遵守降级路径，不把重启后生效宣称为热切换。
