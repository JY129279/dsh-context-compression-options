# 更新与发布文档

本文对应「上下文压缩选项」**v1.4.0**，说明两件不同但相关的事：

1. **使用者如何更新已安装的插件**：自动检查、手动检查、热更新、无 HMR 时重启生效，以及失败后的恢复。
2. **维护者发布下一个版本时必须满足的契约**：版本号、Release 资产、校验清单、归档内容和回归验证。

逐版本变更摘要见 [CHANGELOG.md](../CHANGELOG.md)；HTTP 请求、响应和内部模块见 [接口文档](API.md)。

> **边界先说明**：这里更新的是本插件的已安装副本，不更新 DSH 本体、不更新其它插件，也不修改会话日志、榜单标注、快照或快照目录设置。它不能把旧版插件降级安装，也不接收任意下载地址。

## 1. 版本状态

| 项目 | v1.4.0 的值 |
|---|---|
| 包名 | `dsh-context-compression-options` |
| 插件运行时 | DSH `0.4.0-rc.2`（`engines.dsh: ^0.4.0-rc.2`，仅该版本实测） |
| Node.js | `>=20`；在 Node 24+ 上可把系统受信根并入默认 CA 集 |
| 官方更新仓库 | `JY129279/dsh-context-compression-options` |
| 最新稳定版入口 | `https://api.github.com/repos/JY129279/dsh-context-compression-options/releases/latest` |
| 版本化更新包 | `https://github.com/JY129279/dsh-context-compression-options/releases/download/vX.Y.Z/dsh-context-compression-options-X.Y.Z.tgz` |
| 默认更新行为 | `hotUpdate:false`、`autoInstallUpdate:false`：不后台检查、不自动安装；显式开启检查后间隔 6 小时，安装仍需确认。v1.3.1 及更早版本保留各自当时行为 |
| 当前正式 Release | [`v1.5.0`](https://github.com/JY129279/dsh-context-compression-options/releases/tag/v1.5.0)，非 draft、非 prerelease；发布状态以 GitHub `releases/latest` 为准 |
| 历史官方渠道验收 | `v1.3.0 → v1.3.1` 经 HMR 文件替换接管；回执、哈希与实机观察见 [v1.3.1-runtime-verification.json](evidence/v1.3.1-runtime-verification.json)。该记录不代表 v1.3.2 已真机验收 |

自动更新器只接受仓库的官方 Release 资产地址。它不会安装预发布版、同日重新打标签的同版本、较低版本或带构建元数据的版本字符串。

## 2. 用户更新流程

### 2.1 在 DSH 页面中更新

打开任意会话顶部的「上下文压缩选项」，榜头显示当前版本、更新状态和操作按钮。

1. **检查**：点「检查更新」。插件向 GitHub 查询最新正式 Release，并把状态写入本机。
2. **发现更新**：状态为 `available` 时，只表示官方元数据与校验清单已交叉核对通过；安装包尚未据此宣称安装成功。
3. **安装**：点「立即热更新」。接口先返回 `accepted: true` 和入队快照，下载、校验、替换与激活在后台继续。页面应继续读取「更新状态」直到终态，不能把 HTTP 200 当作已经升级完成。
4. **确认结果**：
   - `updated`：HMR 已运行新版本，且由新版本实例亲自确认接管；备份已清理。
   - `restart-required`：没有 HMR，但官方 Plugin Manager 已接收校验后的包；重启 DSH 后生效。
   - `failed`：没有完成升级；查看 `message` 和 `error.code`。HMR 路径会尽量恢复旧版并报告 `recovery.restored`。

### 2.2 自动检查

`hotUpdate` 与 `autoInstallUpdate` 默认都为 `false`，更新是显式选择加入。只有 `hotUpdate` 显式为 `true` 时才启用后台检查：

- Host 启动后约 **4.5 秒 + 0–1.2 秒随机抖动**进行首次后台检查。
- 此后每 `updateCheckIntervalHours` 小时触发一次后台检查；合法范围 1–168，缺省或非数值回退为 6。
- 后台检查遵守 `lastCheckAt` 节流，不会在间隔内反复请求 GitHub。
- `autoInstallUpdate: false`（默认）：后台检查可以提示发现新版本，但只有用户明确点「立即热更新」才排队安装。
- `autoInstallUpdate: true`：只有在 `hotUpdate: true` 的后台检查已发现较新版本且候选包校验通过后，才自动排队安装；这是显式选择的自动更新。
- `hotUpdate: false`（默认）：不启动后台定时器，不主动检查或自动安装；不会因为升级插件而悄悄改变默认。启用后用户仍可通过页面/接口手动检查并确认安装。

自动检查失败只更新状态与日志，不打断会话，也不会删除当前版本。

### 2.3 首次安装或手动重装

自更新只适用于已经安装且可定位的副本。首次安装、修复损坏的安装或无法自动恢复时，从官方 Releases 下载版本化包并用 DSH 官方安装入口处理：

```powershell
dsh plugin --profile <PROFILE> add <官方版本化 TGZ 路径或 Release URL>
```

安装后重启或重载该 profile。若当前是源码 checkout 或不在 profile 的 `node_modules/<包名>` 下，更新器不会覆盖源码目录：有 HMR 时报告 `UPDATE_NOT_INSTALLED`，无 HMR 时只可能交给官方管理器处理。

## 3. 校验链与信任边界

### 3.1 检查阶段

`check()` 只请求官方 `releases/latest`。响应 JSON 必须同时满足：

- 不是 `draft`，也不是 `prerelease`；
- `tag_name` 严格为 `vX.Y.Z`，各段为非负安全整数且没有多余前导零；
- 最新版本严格高于当前运行的 `currentVersion`；
- `assets` 同时包含 `dsh-context-compression-options-X.Y.Z.tgz` 与 `SHA256SUMS.txt`；
- 两个资产的 `browser_download_url` 都必须以官方版本化下载前缀开头，并以各自准确文件名结尾；正式运行时协议必须是 HTTPS；
- `SHA256SUMS.txt` 可由更新器解析，且准确列出目标 tgz；每一非空行须为 64 位十六进制摘要、一个空格、再一个空格或 `*`、最后是安全资产名，重复文件名或畸形行拒绝；
- 若 GitHub Release 资产带有 `digest: sha256:<64 hex>`，它必须与校验清单中的目标摘要一致；字段缺省时仍以官方清单与下载字节核对。

通过后得到内存中的候选对象：版本、tag、资产名、官方资产 URL、期望 SHA-256、大小与发布页。候选不会从磁盘状态恢复为可安装对象；重启后需要重新检查。

### 3.2 下载与包检查

`requestInstall()` 入队后台任务后才开始下载。若本机 `updates/` 下已有同名 tgz，只有大小不超上限、SHA-256 匹配、归档可解析且包内版本与候选一致时才复用，否则重新下载。

下载字节核对顺序：

1. 下载响应非空，声明的与实际的响应体均不得超过 **4 MiB**（`UPDATE_MAX_ARCHIVE_BYTES`）。
2. 对下载字节计算 SHA-256，必须与 Release 校验清单（以及存在时的 GitHub 资产摘要）一致，否则 `CHECKSUM_MISMATCH`；不触碰当前安装。
3. 在内存中解压并检查 npm pack 的 gzip/tar，解压输出上限 **32 MiB**，最多 **512** 个文件；超限 `PACKAGE_TOO_LARGE`。
4. 校验 tar 头校验和、条目大小与完整性；拒绝截断、重复文件、全局 PAX 元数据、符号链接/硬链接/设备等非普通文件条目、绝对路径、盘符、`..`、反斜杠混淆后越出唯一 `package/` 根的路径。目录允许但不单独解出。
5. `package/package.json` 必须声明 `name === "dsh-context-compression-options"`，同时有 `dsh.bundle` 与 `dsh.client`，且版本等于候选版本（`PACKAGE_VERSION_MISMATCH`）。
6. 包内必须存在 `package/index.js`、`package/client.js`、`package/cordis.patch.yml`。

任何一项失败都在接触已安装目录前结束本次安装。

### 3.3 信任边界

- 这是**基于 SHA-256 的完整性校验 + 官方 HTTPS Release 来源约束**，不是独立代码签名的供应链系统。清单和包来自同一个 GitHub Release 信任域；没有额外公钥、TUF、SLSA 或发布者签名验证。
- 不读取用户的 GitHub Token，也不接受自定义镜像、代理地址或请求体指定 URL。请求只带固定 `User-Agent: dsh-context-compression-options/<当前版本>` 与 GitHub API 接受的 `Accept`。HTTP 请求使用 `redirect: 'follow'`，GitHub 可将 Release 附件重定向到其对象存储；代码约束的是 API 返回的资产链接，不额外固定重定向后的主机。
- 目标页要求 `application/vnd.github+json`，校验清单 `text/plain`，tgz `application/octet-stream`。请求超时默认 20 秒，不使用登录态 Cookie。
- Node 24+ 只在运行时提供相应 API 时把系统受信根并入默认 CA；仍验证 TLS。Node 20/22 使用运行时默认信任库。
- 仅测试环境存在本机回环更新源注入：`NODE_ENV=test` 且 `CCO_UPDATE_TEST_FEED_URL` 精确为 `http://127.0.0.1:<端口>`。普通运行不会启用。`CCO_UPDATE_TEST_LOG` 同样仅配合该测试注入。

## 4. 安装路径与恢复

### 4.1 两条安装路径

| 运行环境 | 行为 | 成功状态 |
|---|---|---|
| DSH 提供 HMR（`hmrProvider()` 返回真值） | 校验包内存解出 → 写同 `node_modules` 下兄弟暂存目录 → 原子换入安装目录 → 更新 profile 依赖引用 → 请求 HMR reconcile → 等新实例确认 | `updated`（同进程、无需刷新整页的插件热切换） |
| 无 HMR，但有官方 `pluginManager.installBundle` | 用校验后的缓存 tgz 调官方安装器，传 `enabled: true` 与 `expected: { name, version }`；安装器返回 `restart-required` 或 `applied` 才接受 | `restart-required`（重启 DSH 后生效） |
| 两者皆无 | 保留校验后的包或来源信息并报告失败；按官方 Release 手动安装 | `failed` |

没有 HMR 时，代码**不会**在运行中自行卸载并重装同名包，也不会声称无需重启。HMR 路径也不调用“移除后重装同名包”的流程，因为 DSH 0.3.0-rc.2 的该流程可能复用旧 Loader 命名空间。

### 4.2 HMR 热替换细节

安装文件必须位于某个 profile 的 `node_modules/dsh-context-compression-options`。设 attemptId 前 8 位为 `<tag>`：

1. 新版文件先解到同级的 `.dsh-context-compression-options-stage-<tag>`，然后写更新状态 `installing`，记录 `attemptId`、`processId`、`targetVersion` 与备份位置。
2. 将旧安装目录改名为 `.dsh-context-compression-options-backup-<tag>`，再把暂存目录原子改名为正式安装目录。第二步改名失败会立即恢复旧目录。
3. 若 profile 的 `package.json` 的 `dependencies` 原本就有本包，把它的值改为本次官方版本化 tgz URL；原文件文本保存在内存用于失败回滚。
4. 在 `hmr.runExclusive(...)` 中调用 `hmr.reconcileProfile([])`。DSH 的陈旧模块替换负责停止旧 fiber 并加载新 Host/Client。
5. 旧实例每 75 ms 读取更新状态，最多 40 次（约 3 秒），寻找同一 `attemptId`、状态 `updated`、版本为新版的记录。**旧实例不写这个成功终态，也不因 HMR 调用返回就宣布成功。**
6. 真正接管的是新版本构造过程：它看到持久化的 `installing`、目标版本等于自己的 `currentVersion`、记录里的 `processId` 等于当前进程，才把状态写为 `updated`，以本次接管的时钟写入 `completedAt`、清空错误并触发备份清理。`installing` 是旧实例写的，从 `v1.2.2` 及更早版本升级时其中可能还带着上一轮的 `completedAt`；接管方一律不继承它。已是 `updated` 的同进程记录再次被读取时才保留原完成时间。旧实例观察到该记录后返回成功。
7. 若替换/激活失败或等待确认超时：再次读取状态，已确认新版接管则绝不回滚；否则删除失败的新目录、把备份改回正式目录、恢复原 profile 清单文本，再次请求 HMR 载回旧版，并把结果写成带 `recovery.restored` 的 `failed`。若恢复本身失败，消息会保留备份线索并要求从官方 Release 手动重装旧版。

没有 `hmr` 的安装路径由官方管理器返回结果后立即写 `restart-required`。这里的 `accepted/applied` 只指官方安装器接收，不代表新版本已在旧进程运行。

### 4.3 文件落点

`DSH_HOME` 默认是用户主目录的 `.dsh`；可用环境变量覆盖。插件自有根目录为 `DSH_HOME/dsh-context-compression-options/`。

| 路径 | 内容 | 更新时如何处理 |
|---|---|---|
| `updates/state.json` | 更新状态，`schema: context-compression-options/update-state/v1` | 原子覆写；新进程按当前版本与进程号校正陈旧的瞬时状态 |
| `updates/<包名>-<版本>.tgz` | 已下载并通过哈希/归档检查的候选包 | 可被后续同候选校验后复用；不属于会话数据 |
| `<profile>/node_modules/.dsh-context-compression-options-stage-<tag>/` | 解出的新版文件，仅 HMR 路径 | 正常完成后应不存在；失败清理 |
| `<profile>/node_modules/.dsh-context-compression-options-backup-<tag>/` | 旧安装完整备份，仅 HMR 路径 | 仅新版确认接管或后续启动确认后清理；恢复失败时保留供人工处理 |
| `<profile>/package.json` | profile 依赖引用 | HMR 时只改依赖中已有的本包 spec；失败恢复原文 |
| `settings.json`、`index.json`、`annotations/`、`snapshots/` | 用户偏好、快照索引、标注、压缩前快照 | 更新器不迁移、不改写、不删除 |

更新成功不意味着自动保存的候选 tgz 一定被删除；它只是插件自有缓存，不等同于会话快照。

### 4.4 重启时的状态恢复

新进程构造 `HotUpdater` 时读取 `state.json` 并按当前运行版本校正：

- 当前版本等于持久化目标版本、记录为 `installing`/`updated`/`restart-required`，且 `processId` 等于当前进程：视为刚完成热接管，写 `updated` 并清理已确认的备份。若原状态为 `installing`，`completedAt` 必须重写为本次接管时间，即使旧实例留下了非空值；若原状态已是 `updated`，保留其中已有的完成时间。
- 当前版本等于目标版本但进程号不同：这是重启后运行新版；归为 `idle`，显示当前版本，清理备份。
- 当前版本仍低于目标版本且上次为 `installing`：归为 `failed`，错误码 `UPDATE_INTERRUPTED`；不把未完成安装谎报为成功。
- 上次落在 `checking`/`downloading`：归为 `idle`，提示可重新检查。
- 上次 `available` 但候选不再比当前版本新：改为 `up-to-date` 或 `idle`。
- 状态文件缺失、不是合法 JSON 或 schema 不符：使用内存初始状态；无效持久化状态不会成为可安装候选。

## 5. 更新状态与排错

`GET /api/context-compression-options/update/status` 返回 `update` 快照；`POST /api/context-compression-options/update/install` 的 HTTP 成功只表示任务已入队。字段、请求示例与同步错误码见 [接口文档](API.md#8-更新接口)。

| `status` | 含义 | 页面应如何提示 |
|---|---|---|
| `idle` | 尚未检查、被关闭、或从瞬时状态恢复 | 可检查；显示当前版本 |
| `checking` | 正在请求官方 Release 与校验清单 | 正在检查，按钮进入忙碌态 |
| `available` | 有更高稳定版，候选的元数据/清单已核对 | 可安装；此时还没下载安装包 |
| `up-to-date` | 官方最新正式版不高于当前版本 | 已是最新 |
| `downloading` | 安装任务已排队，正在下载/复用并校验 tgz | 正在下载并校验，等待状态变化 |
| `installing` | 校验通过，进入替换与 HMR 激活确认 | 正在热更新，保持 DSH 运行；不要重复点击 |
| `updated` | 新版本实例已在同一进程确认接管 | 已热更新，无需重启 |
| `restart-required` | 无 HMR，官方管理器已接收，等待 DSH 重启 | 已安装更新，请重启后生效 |
| `failed` | 检查或安装未成功 | 显示原因与恢复情况；当前旧版仍可用或按提示手动重装 |

常见 `update.error.code`：

| 类别 | 代码 | 处理 |
|---|---|---|
| 网络/源 | `UPDATE_NETWORK`、`UPDATE_TIMEOUT`、`UPDATE_HTTP_ERROR`、`UPDATE_FETCH_UNAVAILABLE`、`UPDATE_RESPONSE_TOO_LARGE` | 检查网络、系统时间与 GitHub 限流；稍后手动重试。`403/429` 提示限流 |
| Release | `RELEASE_METADATA_INVALID`、`RELEASE_NOT_STABLE`、`RELEASE_ASSET_MISSING`、`UPDATE_NOT_AVAILABLE`、`INVALID_VERSION` | 发布元数据不符合上述契约或没有可安装的更高版本；需维护者修复 Release |
| 清单 | `CHECKSUM_FILE_INVALID`、`CHECKSUM_MISSING`、`CHECKSUM_CONFLICT`、`CHECKSUM_MISMATCH` | 不绕过校验；维护者核对资产上传与 GitHub digest，重新发布新版本 |
| 归档/身份 | `PACKAGE_EMPTY`、`PACKAGE_TOO_LARGE`、`PACKAGE_TARBALL_INVALID`、`PACKAGE_TARBALL_UNSAFE_PATH`、`PACKAGE_TARBALL_UNSUPPORTED_ENTRY`、`PACKAGE_IDENTITY_INVALID`、`PACKAGE_VERSION_MISMATCH` | 拒绝安装；维护者用 `npm pack` 产物检查根目录、内容与版本 |
| 安装环境 | `UPDATE_NOT_INSTALLED`、`INSTALLED_PACKAGE_MISSING`、`UPDATE_MANAGER_UNAVAILABLE`、`UPDATE_INSTALL_FAILED` | 源码运行改用正式安装；缺官方安装器时从 Release 手动安装 |
| 热切换 | `UPDATE_TAKEOVER_UNCONFIRMED`、`UPDATE_INTERRUPTED` | 查看 `recovery.restored`、日志和备份；确认没有新版本接管的证据后按官方方式重装 |
| API 前置 | `UPDATE_UNAVAILABLE`、`UPDATE_BUSY`、`UPDATE_NOT_AVAILABLE` | `/update/install` 同步返回 503/409；先让当前任务结束，或先手动检查取得候选 |

`UPDATE_TIMEOUT` 是超时归一化名称；底层下载超时也可能由 `UPDATE_NETWORK` 或 `UPDATE_HTTP_ERROR` 包装。表中代码大小写敏感。

排错顺序：

1. 先看 `/update/status` 的 `status`、`message`、`error.code` 与 `recovery.restored`，不要只看按钮是否变成已更新。
2. 失败后确认 `update.currentVersion`；`currentVersion` 始终取运行中代码的版本，不从 `targetVersion` 推断已安装成功。
3. HMR 回滚已确认旧版恢复时，可稍后重试；`restored:false` 或出现 `rollbackError` 时，按 `message` 的备份路径保留现场并手动重装官方发布包。
4. GitHub API 限流不是包损坏；稍后重试或手动从 Releases 下载安装即可。不要关闭 TLS 验证来绕过网络问题。

### 5.1 v1.3.1 历史实机回执

下面不是测试构建或回环更新源，而是已安装的正式版从本项目官方 GitHub Release 更新后的记录。原始状态文件位于 `DSH_HOME/dsh-context-compression-options/updates/state.json`，整理后的回执见 [v1.3.1-runtime-verification.json](evidence/v1.3.1-runtime-verification.json)。

| 项目 | 实际值 |
|---|---|
| 来源、版本 | 官方 GitHub Release；`previousVersion:"1.3.0"`、`targetVersion:"1.3.1"`、`currentVersion:"1.3.1"` |
| 结果 | `status:"updated"`；`message:"已热更新至 v1.3.1，新版本已接管。"`；`error:null` |
| 时间（UTC） | `lastCheckAt:2026-12-25T11:22:27.220Z`；`updatedAt:2026-12-25T11:22:58.300Z`；`completedAt:2026-12-25T11:22:58.605Z` |
| 运行实例 | `processId:13168`；`attemptId:d2514ef3-d0a4-4a43-830c-dfeb27c29c5f` |
| 恢复状态 | `recovery.strategy:"hmr-file-swap"`、`recovery.cleaned:true` |
| 包摘要 | `dsh-context-compression-options-1.3.1.tgz`，140413 字节，SHA-256 `d9d2795d5049bebdc40730314e227391611948e8ca203cae1b37873e762b4304`；回执、GitHub 资产与版本化/最新别名 tgz 一致 |
| profile 引用 | 更新为 `https://github.com/JY129279/dsh-context-compression-options/releases/download/v1.3.1/dsh-context-compression-options-1.3.1.tgz` |
| 已安装文件 | `profiles/desktop/node_modules/dsh-context-compression-options` 的清单版本为 `1.3.1`；`client.js` SHA-256 `c98a28e66ad3573b5875e849e04dc8d0982d541b9cc24766500e684b4949644b`，与标签源码相同 |
| 安装副本界面复查 | 悬停 S 等级标签：默认 100% 背景纯黑不透明；调到 63% 只让背景蒙版变透，文字和描边仍不透明；点「恢复默认」回到纯黑不透明的 100% |

上述桌面复查是安装后真实界面的人工目视与交互记录，只直接检查了 S 等级的代表性外观。五级计算样式、55% 刷新保留/恢复默认及偏好异常回退由 [mask-opacity-report.json](evidence/mask-opacity-report.json) 的自动化报告单独覆盖；`npm run check` 在本次文档更新前复跑为 **70 通过、0 失败、0 跳过**，命令与结果摘要见 [运行验证记录](evidence/v1.3.1-runtime-verification.json)。

## 6. 历史版本摘要

| 版本 | 发布日（Asia/Shanghai） | 使用者需要知道的变更 |
|---|---|---|
| `1.3.1` | 2026-12-25 | 修复悬停预览卡背景仍透出：滑杆改为调节独立纯黑蒙版的 alpha（20%–100%，默认 100% 纯黑不透明），只影响背景，文字与描边保持不透明；100% 不再受半透明主题底色影响。自动化仍为 70 项通过，并以半透明主题完成真实浏览器验证；正式渠道 `v1.3.0 → v1.3.1` 也已在同一 DSH 进程热更新并复查实际界面。 |
| `1.3.0` | 2026-12-25 | 每个等级悬停标签顶部新增「标签不透明度」滑杆（20%–100%，默认 100%）；实时同步所有等级，偏好存于当前浏览器 `localStorage`，可一键恢复默认。只改外观，不改压缩数据。测试增至 70 项。 |
| `1.2.4` | 2026-12-25 | 修复从旧版接力时沿用上一轮 `completedAt`：旧版写出的 `installing` 即使带旧值，接管新版也以本次接管时钟重写；已是 `updated` 的同进程记录仍保留原值。测试增至 68 项。 |
| `1.2.3` | 2026-12-25 | 修复连续更新时新一轮状态继承上一轮 `completedAt`：开始检查、下载、安装时清除旧值，由接管的新版写入本次实际完成时间。测试增至 66 项。 |
| `1.2.2` | 2026-12-25 | 修复浅色主题下主按钮白底白字、看起来空白：主按钮改为显式高对比蓝底白字，覆盖立即热更新、到期延期、定位失败返回等入口。测试增至 65 项，含实际对比度回归。 |
| `1.2.1` | 2026-12-25 | 修复更新检查结果横幅显示空框：实际渲染成功或失败消息，榜单与存档子页均可见；保留悬停保留预览。测试增至 64 项。 |
| `1.2.0` | 2026-12-25 | 榜头 S/A/B/C/D 悬停或键盘聚焦可查看保留程度、实际规则与逐条脱敏保留预览；内容由真实重建卡路径投影，区分预算省略、历史降级与回退排除。测试增至 63 项。 |
| `1.1.0` | 2026-12-25 | 新增官方 Release 校验热更新与更新控件；定位改为真实几何确认，只有目标实际可见才报成功；测试增至 58 项。 |
| `1.0.1` | 2026-12-25 | 官方 DSH 包改为 `peerDependencies`，运行行为、数据格式与 1.0.0 相同；补充市场所需声明。 |
| `1.0.0` | 2026-12-25 | 首个公开版：接管压缩、S/A/B/C/D 重要等级榜、独立快照、到期提醒、目录迁移、同会话恢复卡回退。 |

完整修项与验证证据以 [CHANGELOG.md](../CHANGELOG.md) 和 `docs/evidence/` 为准。1.1.0 的隔离真实 HMR 验收由同一进程内 `1.1.0 → 1.1.1 → 1.1.2` 测试构建完成，更新源是本机回环仿真，不是替代真实 HMR；测试构建只修改版本字段，不随正式 Release 分发。

## 7. 维护者发布清单

更新器不会自动发现仓库里“更新的 README”。要让它把新版本交付给用户，发布必须满足以下事项：

1. **先升版本再打包**：同步 `src/util.js` 的 `PLUGIN_VERSION` 与 `package.json`、`package-lock.json` 的版本；更新 `CHANGELOG.md` 和相应文档。自动更新只比较稳定语义版本，版本不变不会被识别为更新。
2. **跑完回归**：`npm ci`，再 `npm run check`。涉及 DSH 接管、浏览器端或 HMR 的改动还需真实隔离环境验证；单测通过不等同于真实 DSH 版本兼容性证明。
3. **使用 npm pack 的包布局**：tgz 根为 `package/`，版本化资产名必须为 `dsh-context-compression-options-<version>.tgz`；包内版本与 Release 标签一致，且保留 Host、Client、patch 与运行所需 `src`/`presets`。`files` 白名单与 `exports` 见 [package.json](../package.json)。
4. **发布正式 GitHub Release**：标签为 `vX.Y.Z`，不要勾选 draft 或 prerelease；上传上面名字精确匹配的版本化 tgz 和 `SHA256SUMS.txt`。`latest.tgz` 与 `release-manifest.json` 是方便人工下载的附加物，不是当前更新器安装入口。
5. **核对校验资产**：`SHA256SUMS.txt` 至少列出版本化 tgz；建议同时列出 `latest.tgz` 等附件，每行使用真实 SHA-256。更新器取 `releases/latest`，GitHub 资产的摘要若存在必须与清单一致。
6. **发布后验一遍公开路径**：用未登录的浏览器或 `curl`/`Invoke-WebRequest` 检查 Release 页面、两个必需资产的公开下载和摘要；确认资产 URL 属于 `JY129279/dsh-context-compression-options/releases/download/vX.Y.Z/`。再从旧正式版安装副本实测“检查 → 下载校验 → 确认接管”或“无 HMR → 重启生效”。
7. **保留回退途径**：出问题时不要覆盖同名旧版本资产或移动既有 tag；发布更高的修复版，或让用户从仍可下载的官方旧版本化 tgz 手动重装。更新器不提供自动降级。

市场收录与自更新相互独立：在 dshmarket 提交 PR、合并不代表 GitHub Release 的更新包已经上传；反之，Release 可更新也不自动等于市场已上架。

## 8. API 交叉引用

- 路由、请求/响应字段、同步错误与配置默认值：[docs/API.md](API.md)。
- 可信证据：[locate-regression-report.json](evidence/locate-regression-report.json)、[hot-update-acceptance-report.json](evidence/hot-update-acceptance-report.json)、[mask-opacity-report.json](evidence/mask-opacity-report.json)、[v1.3.1-runtime-verification.json](evidence/v1.3.1-runtime-verification.json)。
- 市场提交是另一套流程，其实际状态只以 [dshmarket-submission-status.json](evidence/dshmarket-submission-status.json) 与对应 PR 为准。目录 PR 合并后，上游还要等夜间或手动任务发布新的 npm 目录包；在该包及市场查询结果包含本插件前，不把“已合并”写成“市场已上架”。
