/**
 * Verified in-app updates for 上下文压缩选项.
 *
 * The updater only talks to the project's official GitHub Releases endpoint. It stages the
 * versioned npm tarball below the plugin's own DSH_HOME directory, checks its SHA-256 against
 * both the release checksum file and GitHub's asset digest when supplied, and inspects the
 * package identity. Under DSH HMR the verified files atomically replace the installed copy;
 * DSH's normal stale-module replacement then reloads the new Host + Client generations.
 * Without HMR, the official Plugin Manager installs the verified tarball for the next start.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import tls from 'node:tls'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { atomicWriteFile, atomicWriteJson, cloneJson, CcoError, PLUGIN_ID, readJson, sha256 } from './util.js'

export const UPDATE_SCHEMA = 'context-compression-options/update-state/v1'
export const UPDATE_REPOSITORY = 'JY129279/dsh-context-compression-options'
export const UPDATE_API_URL = `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`
export const UPDATE_DOWNLOAD_BASE = `https://github.com/${UPDATE_REPOSITORY}/releases/download`
export const UPDATE_PACKAGE_NAME = PLUGIN_ID
export const UPDATE_MAX_ARCHIVE_BYTES = 4 * 1024 * 1024
export const UPDATE_MAX_EXTRACTED_BYTES = 32 * 1024 * 1024
export const UPDATE_MAX_FILES = 512

const BUSY = new Set(['checking', 'downloading', 'installing'])
const BUSY_LABEL = {
  checking: '正在检查更新…',
  downloading: '正在下载并校验更新…',
  installing: '正在热更新，请保持 DSH 运行…',
}

// On managed Windows/corporate machines Node's bundled roots may not cover a locally trusted
// TLS inspection root. Node 24+ can extend its default trust store with the OS roots without
// disabling verification or pinning an interception certificate. Older Node keeps its default.
try {
  if (typeof tls.getCACertificates === 'function' && typeof tls.setDefaultCACertificates === 'function') {
    const merged = [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]
    if (merged.length > 0) tls.setDefaultCACertificates(merged)
  }
} catch { /* keep the runtime's existing trust store when system roots are unavailable */ }

export class UpdateError extends Error {
  constructor(code, message, details = undefined) {
    super(message)
    this.name = 'UpdateError'
    this.code = code
    this.details = details ?? null
  }
}

/** Stable semantic versions only; prereleases and build metadata are never auto-installed. */
export function parseStableVersion(value) {
  if (typeof value !== 'string') return null
  const m = /^v?([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(value.trim())
  if (!m) return null
  const nums = m.slice(1).map(Number)
  if (nums.some(n => !Number.isSafeInteger(n))) return null
  if (m.slice(1).some(part => part.length > 1 && part.startsWith('0'))) return null
  return { major: nums[0], minor: nums[1], patch: nums[2] }
}

export function compareVersions(a, b) {
  const left = parseStableVersion(a)
  const right = parseStableVersion(b)
  if (!left || !right) throw new UpdateError('INVALID_VERSION', `无效的稳定版本号：${!left ? a : b}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  return 0
}

export function isNewerVersion(candidate, current) {
  if (!parseStableVersion(candidate) || !parseStableVersion(current)) return false
  return compareVersions(candidate, current) > 0
}

/** Parse the two-column SHA256SUMS.txt emitted with GitHub Releases. */
export function parseChecksums(text) {
  const sums = new Map()
  for (const line of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const m = /^([a-fA-F0-9]{64}) [ *]([A-Za-z0-9._-]+)$/.exec(line.trim())
    if (!m) throw new UpdateError('CHECKSUM_FILE_INVALID', 'SHA256SUMS.txt 含有无法识别的行。')
    if (sums.has(m[2])) throw new UpdateError('CHECKSUM_FILE_INVALID', `SHA256SUMS.txt 重复列出 ${m[2]}。`)
    sums.set(m[2], m[1].toLowerCase())
  }
  return sums
}

function tarString(buffer, start, length) {
  const slice = buffer.subarray(start, start + length)
  const end = slice.indexOf(0)
  return slice.subarray(0, end < 0 ? slice.length : end).toString('utf8')
}

function parsePax(buffer) {
  const out = {}
  let offset = 0
  while (offset < buffer.length) {
    const space = buffer.indexOf(0x20, offset)
    if (space < 0) throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包 PAX 元数据损坏。')
    const length = Number(buffer.subarray(offset, space).toString('ascii'))
    if (!Number.isSafeInteger(length) || length <= 0 || offset + length > buffer.length) {
      throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包 PAX 记录长度无效。')
    }
    const record = buffer.subarray(space + 1, offset + length).toString('utf8').replace(/\n$/, '')
    const eq = record.indexOf('=')
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1)
    offset += length
  }
  return out
}

/**
 * Inspect an npm-pack tarball without writing anything to disk. Only regular files and
 * directories below the single npm `package/` root are accepted; links and traversal are rejected.
 */
export function inspectPackageTarball(gzipBytes, { maxExtractedBytes = UPDATE_MAX_EXTRACTED_BYTES, maxFiles = UPDATE_MAX_FILES } = {}) {
  let tar
  try {
    tar = zlib.gunzipSync(gzipBytes, { maxOutputLength: maxExtractedBytes + 1024 * 1024 })
  } catch (error) {
    throw new UpdateError('PACKAGE_TARBALL_INVALID', `更新包不是有效的 gzip/tar 文件：${String(error?.message ?? error)}`)
  }
  if (tar.length > maxExtractedBytes + 1024 * 1024) throw new UpdateError('PACKAGE_TOO_LARGE', '更新包解压后超过大小上限。')
  const files = new Map()
  let extracted = 0
  let offset = 0
  let pendingName = null
  let pax = null
  let sawEnd = false
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    offset += 512
    if (header.every(byte => byte === 0)) { sawEnd = true; break }
    let storedChecksum
    try { storedChecksum = parseInt(tarString(header, 148, 8).trim() || '0', 8) } catch { storedChecksum = NaN }
    if (!Number.isSafeInteger(storedChecksum)) throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包 tar 头校验值无效。')
    let checksum = 0
    for (let i = 0; i < 512; i++) checksum += i >= 148 && i < 156 ? 0x20 : header[i]
    if (checksum !== storedChecksum) throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包 tar 头校验不匹配。')
    const sizeText = tarString(header, 124, 12).trim() || '0'
    if (!/^[0-7]+$/.test(sizeText)) throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包 tar 条目标记大小无效。')
    const headerSize = parseInt(sizeText, 8)
    const type = String.fromCharCode(header[156] || 48)
    const dataEnd = offset + headerSize
    if (!Number.isSafeInteger(headerSize) || headerSize < 0 || dataEnd > tar.length) throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包 tar 条目被截断。')
    const data = tar.subarray(offset, dataEnd)
    offset += Math.ceil(headerSize / 512) * 512
    if (type === 'x') { pax = parsePax(data); continue }
    if (type === 'g') throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包不能声明全局 PAX 元数据。')
    if (type === 'L') { pendingName = data.toString('utf8').replace(/\0+$/, ''); continue }
    if (type === 'K') continue
    let name = tarString(header, 0, 100)
    const prefix = tarString(header, 345, 155)
    if (prefix) name = `${prefix}/${name}`
    if (pendingName !== null) { name = pendingName; pendingName = null }
    if (pax?.path !== undefined) name = pax.path
    const isFile = type === '0' || type === '\0' || type === '7'
    const isDir = type === '5'
    if (!isFile && !isDir) throw new UpdateError('PACKAGE_TARBALL_UNSUPPORTED_ENTRY', `更新包含有不允许的链接或特殊条目（type=${JSON.stringify(type)}）。`)
    const normalized = String(name).replace(/\\/g, '/')
    if (!normalized || normalized.includes('\0') || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)
      || !normalized.startsWith('package/') || normalized.split('/').some(part => part === '..' || part === '.')) {
      throw new UpdateError('PACKAGE_TARBALL_UNSAFE_PATH', '更新包包含越界或非 package/ 根目录的路径。')
    }
    if (isDir) { pax = null; continue }
    if (normalized.endsWith('/')) throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包中的普通文件使用了目录路径。')
    if (files.has(normalized)) throw new UpdateError('PACKAGE_TARBALL_INVALID', `更新包重复包含 ${normalized}。`)
    extracted += data.length
    if (extracted > maxExtractedBytes) throw new UpdateError('PACKAGE_TOO_LARGE', '更新包解压后超过大小上限。')
    if (files.size >= maxFiles) throw new UpdateError('PACKAGE_TOO_LARGE', '更新包文件数量超过上限。')
    files.set(normalized, Buffer.from(data))
    pax = null
  }
  if (!sawEnd || files.size === 0) throw new UpdateError('PACKAGE_TARBALL_INVALID', '更新包不完整或为空。')
  const manifestBytes = files.get('package/package.json')
  if (!manifestBytes) throw new UpdateError('PACKAGE_IDENTITY_INVALID', '更新包缺少 package/package.json。')
  let manifest
  try { manifest = JSON.parse(manifestBytes.toString('utf8')) } catch { throw new UpdateError('PACKAGE_IDENTITY_INVALID', '更新包 package.json 不是有效 JSON。') }
  if (manifest?.name !== UPDATE_PACKAGE_NAME) throw new UpdateError('PACKAGE_IDENTITY_INVALID', `更新包名称不是 ${UPDATE_PACKAGE_NAME}。`)
  if (!manifest?.dsh?.bundle || !manifest?.dsh?.client) throw new UpdateError('PACKAGE_IDENTITY_INVALID', '更新包不是同时带有 Host 与 Client 的 DSH bundle。')
  for (const required of ['package/index.js', 'package/client.js', 'package/cordis.patch.yml']) {
    if (!files.has(required)) throw new UpdateError('PACKAGE_IDENTITY_INVALID', `更新包缺少必要文件 ${required}。`)
  }
  return { manifest, files: [...files.keys()], contents: files, count: files.size, extractedBytes: extracted }
}

function normalizeError(error) {
  if (error instanceof UpdateError) return { code: error.code, message: error.message }
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return { code: 'UPDATE_TIMEOUT', message: '连接 GitHub Releases 超时，请检查网络后重试。' }
  return { code: 'UPDATE_ERROR', message: String(error?.message ?? error).slice(0, 1200) }
}

function resultSummary(result) {
  if (!result || typeof result !== 'object') return null
  return {
    changed: result.changed === true,
    application: typeof result.application === 'string' ? result.application : null,
    stage: typeof result.stage === 'string' ? result.stage : null,
    version: typeof result.version === 'string' ? result.version : null,
    bundle: typeof result.bundle === 'string' ? result.bundle : null,
    restartReason: typeof result.restartReason === 'string' ? result.restartReason : null,
    error: result.error ? {
      code: typeof result.error.code === 'string' ? result.error.code : null,
      message: String(result.error.diagnostic ?? result.error.message ?? result.error.code ?? '宿主插件管理器操作失败').slice(0, 800),
    } : null,
  }
}

export class HotUpdater {
  constructor({
    updatesDirectory, currentVersion = '0.0.0', packageName = UPDATE_PACKAGE_NAME,
    enabled = false, autoInstall = false, intervalHours = 6, initialDelayMs = 4500,
    managerProvider = () => null, hmrProvider = () => null,
    fetchImpl = globalThis.fetch?.bind(globalThis), clock = () => Date.now(),
    releaseApiUrl = UPDATE_API_URL, downloadBase = UPDATE_DOWNLOAD_BASE,
    requestTimeoutMs = 20_000, maxAssetBytes = UPDATE_MAX_ARCHIVE_BYTES,
    logger = () => {}, installedRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  } = {}) {
    if (!updatesDirectory) throw new Error('HotUpdater requires updatesDirectory')
    this.directory = path.resolve(updatesDirectory)
    this.stateFile = path.join(this.directory, 'state.json')
    this.currentVersion = currentVersion
    this.packageName = packageName
    this.enabled = enabled === true
    this.autoInstall = autoInstall === true
    this.intervalHours = Number.isFinite(Number(intervalHours)) ? Math.min(168, Math.max(1, Number(intervalHours))) : 6
    this.initialDelayMs = Math.max(0, Number(initialDelayMs) || 0)
    this.managerProvider = managerProvider
    this.hmrProvider = hmrProvider
    this.fetchImpl = fetchImpl
    this.clock = clock
    this.releaseApiUrl = releaseApiUrl
    this.downloadBase = String(downloadBase).replace(/\/+$/, '')
    this.requestTimeoutMs = requestTimeoutMs
    this.maxAssetBytes = maxAssetBytes
    this.log = typeof logger === 'function' ? logger : () => {}
    this.installedRoot = path.resolve(installedRoot)
    this.task = null
    this.candidate = null
    this.timers = []
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    this.state = this.#restoreState()
    this.log('info', `updater ready: running v${this.currentVersion}, pid=${process.pid}, state=${this.state.status}`)
  }

  nowIso() { return new Date(this.clock()).toISOString() }

  #freshState() {
    return {
      schema: UPDATE_SCHEMA, currentVersion: this.currentVersion, status: 'idle',
      message: this.enabled ? '尚未检查更新。' : '热更新已在配置中关闭。',
      latestVersion: null, available: false, previousVersion: null, targetVersion: null,
      lastCheckAt: null, completedAt: null, updatedAt: null, releaseUrl: null,
      assetName: null, sha256: null, sizeBytes: null, error: null, recovery: null, attemptId: null,
      processId: null,
    }
  }

  #readPersisted() {
    try { return readJson(this.stateFile, null) } catch { return null }
  }

  #restoreState() {
    const fresh = this.#freshState()
    const saved = this.#readPersisted()
    if (!saved || typeof saved !== 'object' || saved.schema !== UPDATE_SCHEMA) return fresh
    const finishedStatuses = ['installing', 'updated', 'restart-required', 'staged']
    const savedTarget = parseStableVersion(saved.targetVersion)
    // Check results and install errors belong to the generation that wrote them. When a newer
    // version has already taken over, an older failed check must not keep the UI on "update
    // incomplete". The one cross-version record to keep is a handoff targeting this running
    // version; those statuses are reconciled below.
    if (typeof saved.currentVersion === 'string' && saved.currentVersion !== this.currentVersion) {
      const handoff = savedTarget && finishedStatuses.includes(saved.status) && compareVersions(this.currentVersion, saved.targetVersion) === 0
      if (!handoff) {
        this.#cleanupSwapBackup(saved.recovery)
        atomicWriteJson(this.stateFile, fresh)
        return fresh
      }
    }
    const state = { ...fresh, ...saved, currentVersion: this.currentVersion, error: saved.error ?? null }
    if (!['idle', 'up-to-date', 'available', 'checking', 'downloading', 'installing', 'failed', 'updated', 'restart-required'].includes(state.status)) state.status = 'idle'
    const target = savedTarget
    if (target) {
      const cmp = compareVersions(this.currentVersion, state.targetVersion)
      if (cmp === 0 && finishedStatuses.includes(state.status) && saved.processId === process.pid) {
        state.status = 'updated'
        state.previousVersion = state.previousVersion ?? saved.previousVersion ?? null
        state.message = state.previousVersion ? `已热更新至 v${this.currentVersion}，新版本已接管。` : `当前运行 v${this.currentVersion}。`
        // `installing` is written by the OLD generation before HMR swaps the files. Older
        // releases (through v1.2.2) carried their previous completedAt into that record, so a
        // non-null value there belongs to an earlier update, not to this takeover. Only the
        // generation which actually starts on the new files may stamp this completion.
        state.completedAt = saved.status === 'installing' ? this.nowIso() : (saved.completedAt ?? this.nowIso())
        state.available = false
        state.error = null
        this.#cleanupSwapBackup(saved.recovery)
        state.recovery = saved.recovery ? { ...saved.recovery, backupPath: undefined, cleaned: true } : null
        atomicWriteJson(this.stateFile, state)
      } else if (cmp === 0 && finishedStatuses.includes(state.status)) {
        state.status = 'idle'
        state.message = `当前运行 v${this.currentVersion}${state.previousVersion ? `（已从 v${state.previousVersion} 更新）` : ''}。`
        state.available = false
        state.error = null
        this.#cleanupSwapBackup(saved.recovery)
        state.recovery = null
        atomicWriteJson(this.stateFile, state)
      } else if (cmp < 0 && saved.status === 'installing') {
        state.status = 'failed'
        state.message = `上次更新到 v${state.targetVersion} 未完成，当前仍运行 v${this.currentVersion}。`
        state.error = { code: 'UPDATE_INTERRUPTED', message: state.message }
        atomicWriteJson(this.stateFile, state)
      } else if (state.status === 'updated' && cmp !== 0) {
        state.status = 'idle'
        state.message = `当前运行 v${this.currentVersion}。`
      }
    }
    if (state.status === 'checking' || state.status === 'downloading') {
      state.status = 'idle'
      state.message = '上次检查被中断，可重新检查。'
    }
    if (state.status === 'available' && !isNewerVersion(state.latestVersion ?? '', this.currentVersion)) {
      state.status = 'up-to-date'
      state.available = false
      state.message = target && compareVersions(this.currentVersion, state.latestVersion) > 0 ? `当前运行 v${this.currentVersion}。` : `已是最新版本 v${this.currentVersion}。`
    }
    return state
  }

  #cleanupSwapBackup(recovery) {
    const backup = recovery?.backupPath
    if (typeof backup !== 'string' || !path.isAbsolute(backup)) return
    try {
      const parent = path.dirname(backup)
      if (path.basename(parent) !== 'node_modules' || !path.basename(backup).startsWith('.dsh-context-compression-options-backup-')) return
      if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true })
    } catch {}
  }

  #save(patch) {
    this.state = { ...this.state, ...patch, currentVersion: this.currentVersion, updatedAt: this.nowIso() }
    try { atomicWriteJson(this.stateFile, this.state) } catch (error) { this.log('warn', `could not persist update state: ${String(error?.message ?? error)}`) }
    return this.snapshot()
  }

  snapshot() {
    let manager = null
    let hmr = null
    try { manager = this.managerProvider?.() ?? null } catch {}
    try { hmr = this.hmrProvider?.() ?? null } catch {}
    return {
      ...cloneJson(this.state), currentVersion: this.currentVersion, enabled: this.enabled, autoInstall: this.autoInstall,
      intervalHours: this.intervalHours, busy: this.task !== null, runningTask: this.task?.kind ?? null,
      capabilities: { manager: Boolean(manager?.installBundle && manager?.removeBundle), hmr: Boolean(hmr) },
      busyLabel: BUSY.has(this.state.status) ? BUSY_LABEL[this.state.status] : null,
    }
  }

  start() {
    if (!this.enabled || this.timers.length) return
    const tick = () => { void this.#autoTick() }
    const first = setTimeout(tick, this.initialDelayMs + Math.floor(Math.random() * 1200))
    const every = setInterval(tick, Math.round(this.intervalHours * 3_600_000))
    first.unref?.()
    every.unref?.()
    this.timers = [first, every]
  }

  stop() {
    for (const timer of this.timers) { try { clearTimeout(timer); clearInterval(timer) } catch {} }
    this.timers = []
  }

  async #autoTick() {
    if (!this.enabled || this.task) return
    try {
      const checked = await this.check({ auto: true })
      if (this.autoInstall && checked?.available && this.candidate && !this.task) this.requestInstall()
    } catch (error) { this.log('warn', `automatic update check failed: ${normalizeError(error).message}`) }
  }

  async #request(url, { accept = 'application/vnd.github+json', maxBytes = 256 * 1024 } = {}) {
    if (typeof this.fetchImpl !== 'function') throw new UpdateError('UPDATE_FETCH_UNAVAILABLE', '当前 Node 运行环境没有 fetch，无法检查更新。')
    let response
    try {
      response = await this.fetchImpl(url, {
        method: 'GET', redirect: 'follow', cache: 'no-store',
        headers: { accept, 'user-agent': `dsh-context-compression-options/${this.currentVersion}` },
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      })
    } catch (error) { throw new UpdateError('UPDATE_NETWORK', `无法连接官方更新源：${normalizeError(error).message}`) }
    if (!response || !response.ok) {
      const status = response?.status ?? 0
      const hint = status === 403 || status === 429 ? 'GitHub API 限流；稍后重试即可。' : ''
      throw new UpdateError('UPDATE_HTTP_ERROR', `官方更新源返回 HTTP ${status}。${hint}`)
    }
    const declared = Number(response.headers?.get?.('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > maxBytes) throw new UpdateError('UPDATE_RESPONSE_TOO_LARGE', '官方更新源响应超过大小上限。')
    let buffer
    try { buffer = Buffer.from(await response.arrayBuffer()) } catch (error) { throw new UpdateError('UPDATE_NETWORK', `下载更新响应失败：${normalizeError(error).message}`) }
    if (buffer.length > maxBytes) throw new UpdateError('UPDATE_RESPONSE_TOO_LARGE', '官方更新源响应超过大小上限。')
    return buffer
  }

  #validateAssetUrl(url, version, name) {
    let parsed
    try { parsed = new URL(url) } catch { throw new UpdateError('RELEASE_METADATA_INVALID', 'Release 资产链接无效。') }
    const expectedPrefix = `${this.downloadBase}/v${version}/`
    const loopbackTestFeed = this.downloadBase.startsWith('http://127.0.0.1:')
    const expectedProtocol = loopbackTestFeed ? 'http:' : 'https:'
    if (parsed.protocol !== expectedProtocol || !url.startsWith(expectedPrefix) || !url.endsWith(`/${name}`)) {
      throw new UpdateError('RELEASE_METADATA_INVALID', 'Release 资产链接不属于官方仓库的对应版本。')
    }
  }

  async #performCheck() {
    this.#save({ status: 'checking', message: '正在检查官方 GitHub Release…', available: false, error: null, recovery: null, completedAt: null, lastCheckAt: this.nowIso() })
    try {
      const bytes = await this.#request(this.releaseApiUrl, { maxBytes: 384 * 1024 })
      let release
      try { release = JSON.parse(bytes.toString('utf8')) } catch { throw new UpdateError('RELEASE_METADATA_INVALID', 'GitHub Release 响应不是有效 JSON。') }
      if (release?.draft === true || release?.prerelease === true) throw new UpdateError('RELEASE_NOT_STABLE', '官方最新 Release 不是稳定版，不自动安装。')
      const rawVersion = typeof release?.tag_name === 'string' ? release.tag_name.replace(/^v/, '') : ''
      const parsedVersion = parseStableVersion(rawVersion)
      if (!parsedVersion || release.tag_name !== `v${rawVersion}`) throw new UpdateError('RELEASE_METADATA_INVALID', 'Release tag 不是受支持的 vX.Y.Z 稳定版本。')
      const latestVersion = rawVersion
      if (!isNewerVersion(latestVersion, this.currentVersion)) {
        this.candidate = null
        return this.#save({ status: 'up-to-date', available: false, latestVersion, targetVersion: null, previousVersion: null, message: `已是最新版本 v${this.currentVersion}。`, assetName: null, sha256: null, sizeBytes: null, releaseUrl: typeof release.html_url === 'string' ? release.html_url : null, error: null })
      }
      const version = `v${latestVersion}`
      const assetName = `${this.packageName}-${latestVersion}.tgz`
      const assets = Array.isArray(release.assets) ? release.assets : []
      const asset = assets.find(item => item?.name === assetName)
      const sumsAsset = assets.find(item => item?.name === 'SHA256SUMS.txt')
      if (!asset || !sumsAsset) throw new UpdateError('RELEASE_ASSET_MISSING', `Release ${version} 缺少 ${assetName} 或 SHA256SUMS.txt。`)
      this.#validateAssetUrl(String(asset.browser_download_url ?? ''), latestVersion, assetName)
      this.#validateAssetUrl(String(sumsAsset.browser_download_url ?? ''), latestVersion, 'SHA256SUMS.txt')
      const sumsBytes = await this.#request(sumsAsset.browser_download_url, { accept: 'text/plain', maxBytes: 64 * 1024 })
      const expected = parseChecksums(sumsBytes.toString('utf8')).get(assetName)
      if (!expected) throw new UpdateError('CHECKSUM_MISSING', `SHA256SUMS.txt 没有列出 ${assetName}。`)
      const apiDigest = typeof asset.digest === 'string' && /^sha256:[a-fA-F0-9]{64}$/.test(asset.digest) ? asset.digest.slice(7).toLowerCase() : null
      if (apiDigest && apiDigest !== expected) throw new UpdateError('CHECKSUM_CONFLICT', 'GitHub API 资产摘要与发布校验清单不一致；已拒绝更新。')
      const candidate = { version: latestVersion, tag: version, assetName, assetUrl: asset.browser_download_url, sha256: expected, sizeBytes: Number(asset.size) || null, releaseUrl: typeof release.html_url === 'string' ? release.html_url : null, publishedAt: typeof release.published_at === 'string' ? release.published_at : null }
      this.candidate = candidate
      return this.#save({ status: 'available', available: true, latestVersion, targetVersion: latestVersion, previousVersion: this.currentVersion, message: `发现新版本 v${latestVersion}（当前 v${this.currentVersion}）。`, releaseUrl: candidate.releaseUrl, assetName, sha256: expected, sizeBytes: candidate.sizeBytes, error: null, recovery: null, completedAt: null })
    } catch (error) {
      const normalized = normalizeError(error)
      this.#save({ status: 'failed', available: false, message: `检查更新失败：${normalized.message}`, error: normalized })
      this.log('warn', `update check failed: ${normalized.message}`)
      return this.snapshot()
    }
  }

  /** Check official releases. Auto calls respect the interval stored on disk; manual calls force. */
  async check({ force = false, auto = false } = {}) {
    if (!this.enabled && auto) return this.snapshot()
    if (!force && this.state.lastCheckAt) {
      const elapsed = this.clock() - Date.parse(this.state.lastCheckAt)
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < this.intervalHours * 3_600_000) return this.snapshot()
    }
    if (this.task) return this.task.promise
    const promise = this.#performCheck().finally(() => { if (this.task?.promise === promise) this.task = null })
    this.task = { kind: 'check', promise }
    return promise
  }

  get hasPendingUpdate() {
    return Boolean(this.candidate && this.candidate.version && isNewerVersion(this.candidate.version, this.currentVersion))
  }

  /**
   * Queue the verified install in the background so the HTTP response can return before HMR
   * tears down the old bundle's route registration.
   */
  requestInstall() {
    if (this.task) return this.snapshot()
    if (!this.hasPendingUpdate) {
      this.#save({ status: 'failed', available: false, message: '没有可安装的已检查更新；请先检查更新。', error: { code: 'UPDATE_NOT_AVAILABLE', message: '没有可安装的更新。' } })
      return this.snapshot()
    }
    const candidate = this.candidate
    this.log('info', `install queued: v${this.currentVersion} -> v${candidate.version}, pid=${process.pid}`)
    let release
    const gate = new Promise(resolve => { release = resolve })
    const promise = (async () => { await gate; return this.#performInstall(candidate) })().finally(() => { if (this.task?.promise === promise) this.task = null })
    this.task = { kind: 'install', promise }
    this.#save({ status: 'downloading', message: `正在下载并校验 v${candidate.version}…`, error: null, recovery: null, available: true, completedAt: null })
    // Let the HTTP response leave the old bundle before HMR may tear down its route.
    setImmediate(release)
    return this.snapshot()
  }

  /** Resolve once the queued install (or the current check) settles. Useful for tests and callers. */
  async whenIdle() { if (this.task) await this.task.promise; return this.snapshot() }

  async #download(candidate) {
    const file = path.join(this.directory, candidate.assetName)
    if (fs.existsSync(file)) {
      const bytes = fs.readFileSync(file)
      if (bytes.length <= this.maxAssetBytes && sha256(bytes) === candidate.sha256) {
        try { const inspected = inspectPackageTarball(bytes); if (inspected.manifest.version === candidate.version) return { file, bytes, inspected, reused: true } } catch {}
      }
    }
    const bytes = await this.#request(candidate.assetUrl, { accept: 'application/octet-stream', maxBytes: this.maxAssetBytes })
    if (bytes.length === 0) throw new UpdateError('PACKAGE_EMPTY', '下载的更新包为空。')
    const actual = sha256(bytes)
    if (actual !== candidate.sha256) throw new UpdateError('CHECKSUM_MISMATCH', `更新包 SHA-256 不匹配（期望 ${candidate.sha256.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）；已拒绝安装。`)
    let inspected
    try { inspected = inspectPackageTarball(bytes) } catch (error) { throw error instanceof UpdateError ? error : new UpdateError('PACKAGE_TARBALL_INVALID', String(error?.message ?? error)) }
    if (inspected.manifest.version !== candidate.version) throw new UpdateError('PACKAGE_VERSION_MISMATCH', `更新包声明 v${inspected.manifest.version}，与 Release v${candidate.version} 不一致。`)
    atomicWriteFile(file, bytes)
    return { file, bytes, inspected, reused: false }
  }

  /**
   * Replace an installed copy in place, then let DSH HMR's normal stale-module replacement
   * stop the old fiber, evict its namespace and start the new files. The removed-directory
   * reinstall route reuses the loader's original namespace for a same-name package, so it
   * cannot safely hot-swap itself. A sibling backup is kept until the new generation proves
   * takeover and is restored if activation fails.
   */
  async #performHmrSwap(candidate, attemptId, verified, hmr) {
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
    const previousVersion = this.currentVersion
    const root = this.installedRoot
    const nodeModules = path.dirname(root)
    const profileDir = path.dirname(nodeModules)
    const tag = attemptId.slice(0, 8)
    const backup = path.join(nodeModules, `.dsh-context-compression-options-backup-${tag}`)
    const stage = path.join(nodeModules, `.dsh-context-compression-options-stage-${tag}`)
    const manifestFile = path.join(profileDir, 'package.json')
    const nextSpec = `${this.downloadBase}/v${candidate.version}/${this.packageName}-${candidate.version}.tgz`
    let movedOld = false
    let installedNew = false
    let originalManifest = null
    let manifestChanged = false
    this.#save({ status: 'installing', message: `校验通过，准备原子替换 v${previousVersion} 并热加载 v${candidate.version}…`, attemptId, processId: process.pid, targetVersion: candidate.version, available: false, error: null, recovery: { strategy: 'hmr-file-swap', backupPath: backup }, completedAt: null })
    try {
      if (path.basename(nodeModules) !== 'node_modules') throw new UpdateError('UPDATE_NOT_INSTALLED', '当前是源码目录运行，不能就地热替换；请在已安装副本中更新。')
      if (!fs.existsSync(path.join(root, 'package.json'))) throw new UpdateError('INSTALLED_PACKAGE_MISSING', '找不到当前安装的插件目录，未做任何改动。')
      fs.rmSync(stage, { recursive: true, force: true })
      fs.mkdirSync(stage, { recursive: true })
      for (const [name, data] of verified.inspected.contents) {
        const rel = name.slice('package/'.length)
        if (!rel) continue
        const target = path.join(stage, ...rel.split('/'))
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, data, { flag: 'wx', mode: 0o644 })
      }
      fs.renameSync(root, backup)
      movedOld = true
      try { fs.renameSync(stage, root); installedNew = true }
      catch (error) { fs.renameSync(backup, root); movedOld = false; throw error }
      try {
        const text = fs.readFileSync(manifestFile, 'utf8')
        const manifest = JSON.parse(text)
        if (manifest?.dependencies && Object.hasOwn(manifest.dependencies, this.packageName)) {
          originalManifest = text
          manifest.dependencies[this.packageName] = nextSpec
          atomicWriteFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
          manifestChanged = true
        }
      } catch (error) {
        this.log('warn', `could not update profile dependency reference yet: ${normalizeError(error).message}`)
      }
      this.log('info', `hot swap files ready: v${previousVersion} -> v${candidate.version}, requesting HMR reconcile`)
      const reconciliation = await hmr.runExclusive(() => hmr.reconcileProfile([]))
      for (let poll = 0; poll < 40; poll++) {
        const persisted = this.#readPersisted()
        if (persisted?.attemptId === attemptId && persisted.status === 'updated' && persisted.currentVersion === candidate.version) {
          this.log('info', `hot update takeover confirmed: v${candidate.version}`)
          return this.snapshot()
        }
        await delay(75)
      }
      throw new UpdateError('UPDATE_TAKEOVER_UNCONFIRMED', `HMR 返回 ${JSON.stringify(reconciliation ?? null).slice(0, 300)}，但新版本未确认接管`)
    } catch (error) {
      // The new generation writes `updated` as soon as it starts; never roll back a confirmed takeover.
      const persisted = this.#readPersisted()
      if (persisted?.attemptId === attemptId && persisted.status === 'updated' && persisted.currentVersion === candidate.version) return this.snapshot()
      const why = normalizeError(error)
      let restored = false
      let rollbackError = null
      try {
        if (movedOld) {
          if (installedNew && fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true })
          if (fs.existsSync(backup)) { fs.renameSync(backup, root); restored = true; movedOld = false; installedNew = false }
        }
        fs.rmSync(stage, { recursive: true, force: true })
        if (manifestChanged && originalManifest !== null) { atomicWriteFile(manifestFile, originalManifest); manifestChanged = false }
        if (restored) {
          try { await hmr.runExclusive(() => hmr.reconcileProfile([])) } catch (hmrError) { this.log('warn', `HMR restore reconcile failed: ${normalizeError(hmrError).message}`) }
        }
      } catch (rollback) { rollbackError = normalizeError(rollback) }
      const tail = restored ? `已原子恢复 v${previousVersion} 的安装文件。` : `${rollbackError ? `恢复失败：${rollbackError.message}。` : '安装文件未确认恢复。'}请从官方 Releases 手动重新安装 v${previousVersion}。`
      this.log('warn', `hot update to v${candidate.version} failed: ${why.message}; restored=${restored}`)
      return this.#save({ status: 'failed', available: false, message: `热更新到 v${candidate.version} 未完成：${why.message}。${tail}`, attemptId, targetVersion: candidate.version, error: why, recovery: { strategy: 'hmr-file-swap', backupPath: restored ? undefined : backup, restored, rollbackError } })
    }
  }

  async #performInstall(candidate) {
    const previousVersion = this.currentVersion
    const attemptId = randomUUID()
    try {
      if (!isNewerVersion(candidate.version, this.currentVersion)) throw new UpdateError('UPDATE_NOT_AVAILABLE', '没有比当前版本更新的稳定版。')
      const { file, inspected } = await this.#download(candidate)
      this.log('info', `staged verified v${candidate.version} (${inspected.count} files) at ${file}`)
      const hmr = this.hmrProvider?.() ?? null
      this.log('info', `install started: target=v${candidate.version}, pid=${process.pid}, hmr=${Boolean(hmr)}, attempt=${attemptId}`)
      if (hmr) return await this.#performHmrSwap(candidate, attemptId, { file, inspected }, hmr)
      const manager = this.managerProvider?.() ?? null
      if (typeof manager?.installBundle !== 'function') {
        throw new UpdateError('UPDATE_MANAGER_UNAVAILABLE', '当前宿主没有提供官方插件管理器或 HMR，无法自动安装；已保留校验过的官方发布页链接。')
      }
      if (!hmr) {
        let stagedResult
        try { stagedResult = await manager.installBundle(file, { enabled: true, expected: { name: this.packageName, version: candidate.version } }) }
        catch (error) { throw new UpdateError('UPDATE_INSTALL_FAILED', `宿主安装更新包失败：${normalizeError(error).message}`) }
        const summary = resultSummary(stagedResult)
        if (stagedResult?.application === 'restart-required' || stagedResult?.application === 'applied') {
      return this.#save({ status: 'restart-required', available: false, attemptId, processId: process.pid, previousVersion, targetVersion: candidate.version, message: `v${candidate.version} 已下载、校验并交给宿主安装；当前宿主未启用热重载 HMR，请重启 DSH 后生效。`, error: null, recovery: { stagedResult: summary } })
        }
        throw new UpdateError('UPDATE_INSTALL_FAILED', `宿主未接受更新包：${summary?.error?.message ?? summary?.application ?? '未知结果'}`)
      }
    } catch (error) {
      const normalized = normalizeError(error)
      this.log('warn', `hot update to v${candidate.version} failed: ${normalized.message}`)
      return this.#save({ status: 'failed', available: false, message: `热更新到 v${candidate.version} 未完成：${normalized.message}`, attemptId, error: normalized })
    }
  }
}

/** Convenience for the HTTP layer: translate a missing pending update to a normal CcoError. */
export function assertUpdaterReady(updater) {
  if (!updater || typeof updater.requestInstall !== 'function') throw new CcoError('UPDATE_UNAVAILABLE', '热更新服务未初始化。', undefined, 503)
  if (updater.snapshot().busy) throw new CcoError('UPDATE_BUSY', '已有更新任务正在进行，请稍候。', updater.snapshot(), 409)
  if (!updater.hasPendingUpdate) throw new CcoError('UPDATE_NOT_AVAILABLE', '请先检查更新；当前没有已校验的待安装版本。', undefined, 409)
}
