/**
 * Plugin-owned local state: preferences, semantic annotations and independent snapshots.
 * Nothing here opens, rewrites or deletes DSH session logs.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CcoError, GRADES, PLUGIN_ID, PLUGIN_VERSION, PROTOCOL_VERSION, atomicWriteFile, atomicWriteJson, cloneJson, ensureDir,
  nowIso, randomId, readJson, redactSecrets, safeSessionId, safeSnapshotId, scrubJson, sha256, validateDirectoryWritable,
} from './util.js'

const DAY = 86_400_000
const HOUR = 3_600_000
export const SNAPSHOT_SCHEMA = 'context-compression-options/snapshot/v1'

export const DEFAULT_SETTINGS = Object.freeze({
  snapshotDirectory: '',
  defaultRetentionDays: 7,
  reminderLeadHours: 24,
})

function normalizeDefaults(config = {}) {
  const r = (v, lo, hi, fallback) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.trunc(n))) : fallback
  }
  return {
    snapshotDirectory: typeof config.snapshotDirectory === 'string' ? config.snapshotDirectory.trim() : '',
    defaultRetentionDays: r(config.defaultRetentionDays, 1, 3650, 7),
    reminderLeadHours: r(config.reminderLeadHours, 1, 720, 24),
    autoCompaction: config.autoCompaction !== false,
    autoThresholdTokens: r(config.autoThresholdTokens, 256, 10_000_000, 120000),
    rebuildBudgetTokens: r(config.rebuildBudgetTokens, 128, 2_000_000, 12000),
    recentTailTokens: r(config.recentTailTokens, 0, 2_000_000, 6000),
  }
}

export class ContextStore {
  constructor({ home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), config = {}, clock = () => Date.now() } = {}) {
    this.home = path.resolve(home)
    this.root = path.join(this.home, PLUGIN_ID)
    this.indexFile = path.join(this.root, 'index.json')
    this.settingsFile = path.join(this.root, 'settings.json')
    this.annotationDir = path.join(this.root, 'annotations')
    this.defaultSnapshotDirectory = path.join(this.root, 'snapshots')
    this.clock = clock
    this.config = normalizeDefaults(config)
    ensureDir(this.root)
    ensureDir(this.annotationDir)
    this.index = this.#loadIndex()
    const saved = readJson(this.settingsFile, null)
    this.settings = this.#mergeSettings(saved && typeof saved === 'object' ? saved : {})
  }

  now() { return this.clock() }
  #mergeSettings(input) {
    const dir = typeof input.snapshotDirectory === 'string' && input.snapshotDirectory.trim() ? input.snapshotDirectory.trim() : (this.config.snapshotDirectory || this.defaultSnapshotDirectory)
    const days = Number.isInteger(input.defaultRetentionDays) && input.defaultRetentionDays >= 1 && input.defaultRetentionDays <= 3650 ? input.defaultRetentionDays : this.config.defaultRetentionDays
    const lead = Number.isFinite(input.reminderLeadHours) && input.reminderLeadHours >= 1 && input.reminderLeadHours <= 720 ? Math.trunc(input.reminderLeadHours) : this.config.reminderLeadHours
    return { snapshotDirectory: path.resolve(dir), defaultRetentionDays: days, reminderLeadHours: lead, updatedAt: input.updatedAt ?? null }
  }
  #loadIndex() {
    const raw = readJson(this.indexFile, null)
    if (!raw || typeof raw !== 'object') return { version: PROTOCOL_VERSION, snapshots: [] }
    if (raw.version !== PROTOCOL_VERSION || !Array.isArray(raw.snapshots)) throw new CcoError('INDEX_UNSUPPORTED', '快照索引版本不受支持，未修改原文件。', undefined, 500)
    return raw
  }
  #saveIndex() { atomicWriteJson(this.indexFile, this.index) }
  #saveSettings() { atomicWriteJson(this.settingsFile, this.settings) }

  getSettings() {
    const current = this.#mergeSettings(this.settings)
    const check = validateDirectoryWritable(current.snapshotDirectory)
    return {
      snapshotDirectory: current.snapshotDirectory,
      writable: check.ok,
      error: check.ok ? null : check.message,
      defaultRetentionDays: current.defaultRetentionDays,
      reminderLeadHours: current.reminderLeadHours,
      updatedAt: current.updatedAt,
      rootDirectory: this.root,
      indexFile: this.indexFile,
      defaultDirectory: this.defaultSnapshotDirectory,
      pluginVersion: PLUGIN_VERSION,
    }
  }

  /**
   * Persist settings. For a new directory the caller must explicitly choose:
   *  - migrate: verified copy of existing snapshots, refs updated, old copies retained as backup;
   *  - keep: existing absolute refs remain where they are, only future snapshots use the new directory.
   * Any validation/copy failure leaves the previous setting and all refs untouched.
   */
  updateSettings(patch = {}) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new CcoError('INVALID_SETTINGS', '设置参数无效。')
    const previous = { ...this.settings }
    const next = { ...this.settings }
    if (Object.hasOwn(patch, 'defaultRetentionDays')) {
      const days = Number(patch.defaultRetentionDays)
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw new CcoError('INVALID_RETENTION', '默认保存天数须为 1–3650 的整数。')
      next.defaultRetentionDays = days
    }
    if (Object.hasOwn(patch, 'reminderLeadHours')) {
      const hours = Number(patch.reminderLeadHours)
      if (!Number.isFinite(hours) || hours < 1 || hours > 720) throw new CcoError('INVALID_REMINDER', '提前提醒小时数须在 1–720 之间。')
      next.reminderLeadHours = Math.trunc(hours)
    }
    let directoryMessage = null
    let migratedFiles = []
    let mode = null
    let directoryExistedBefore = true
    const wantsDirectory = Object.hasOwn(patch, 'snapshotDirectory') && typeof patch.snapshotDirectory === 'string' && patch.snapshotDirectory.trim() !== ''
    if (wantsDirectory) {
      try { directoryExistedBefore = fs.existsSync(path.resolve(patch.snapshotDirectory.trim().replace(/^~(?=$|[\\/])/, os.homedir()))) } catch { directoryExistedBefore = true }
      const validation = validateDirectoryWritable(patch.snapshotDirectory)
      if (!validation.ok) {
        throw new CcoError('SNAPSHOT_DIR_INVALID', `新保存位置验证失败，已保留原设置。${validation.message}`, { previousDirectory: previous.snapshotDirectory })
      }
      const newDir = validation.path
      const oldDir = path.resolve(previous.snapshotDirectory)
      const changed = process.platform === 'win32' ? newDir.toLowerCase() !== oldDir.toLowerCase() : newDir !== oldDir
      if (changed) {
        mode = patch.directoryMode
        if (mode !== 'migrate' && mode !== 'keep') throw new CcoError('DIRECTORY_MODE_REQUIRED', '修改快照目录时必须明确选择：迁移现有快照（migrate）或保留旧目录引用（keep）。')
        if (mode === 'migrate') {
          const touched = []
          try {
            for (const meta of this.index.snapshots) {
              const file = meta.path
              if (!fs.existsSync(file)) continue
              const bytes = fs.readFileSync(file)
              const digest = sha256(bytes)
              if (digest !== meta.sha256) throw new CcoError('SNAPSHOT_CHECKSUM_MISMATCH', `快照 ${meta.id} 校验不匹配，停止迁移；旧设置和旧引用保持原样。`)
              const target = path.join(newDir, `${meta.id}.json`)
              if (fs.existsSync(target)) {
                if (sha256(fs.readFileSync(target)) !== digest) throw new CcoError('MIGRATION_TARGET_EXISTS', `目标目录已有同名但内容不同的快照 ${meta.id}；旧设置未改变。`)
              } else {
                atomicWriteFile(target, bytes)
                touched.push(target)
              }
              if (sha256(fs.readFileSync(target)) !== digest) throw new CcoError('MIGRATION_VERIFY_FAILED', `迁移后校验失败：${meta.id}；旧设置未改变。`)
              migratedFiles.push({ id: meta.id, from: file, to: target })
            }
          } catch (error) {
            for (const f of touched) { try { fs.unlinkSync(f) } catch {} }
            if (!directoryExistedBefore) { try { fs.rmdirSync(newDir) } catch {} }
            if (error instanceof CcoError) throw error
            throw new CcoError('MIGRATION_FAILED', `迁移失败，已保留旧设置：${String(error?.message ?? error)}`, { previousDirectory: previous.snapshotDirectory })
          }
        }
        next.snapshotDirectory = newDir
        directoryMessage = mode === 'migrate'
          ? `新目录验证通过；${migratedFiles.length} 份现有快照已复制并校验，引用已切换；旧目录副本保留作为备份，未删除。`
          : '新目录验证通过；旧快照继续引用原目录的绝对路径，只有新快照写入新目录。'
      } else {
        next.snapshotDirectory = newDir
        directoryMessage = '路径规范化后与原保存位置相同，保存成功。'
      }
    }
    next.updatedAt = nowIso(this.now())
    const oldIndex = cloneJson(this.index)
    try {
      if (mode === 'migrate' && migratedFiles.length > 0) {
        for (const m of migratedFiles) {
          const meta = this.index.snapshots.find(s => s.id === m.id)
          if (meta) { meta.path = m.to; meta.migratedFrom = m.from; meta.migratedAt = next.updatedAt }
        }
        this.#saveIndex()
      }
      this.settings = next
      this.#saveSettings()
    } catch (error) {
      this.index = oldIndex
      this.settings = previous
      try { this.#saveIndex() } catch {}
      try { this.#saveSettings() } catch {}
      for (const m of migratedFiles) { try { fs.unlinkSync(m.to) } catch {} }
      throw new CcoError('SETTINGS_SAVE_FAILED', `设置写入失败，已恢复原设置：${String(error?.message ?? error)}`)
    }
    return { settings: this.getSettings(), mode, migratedCount: migratedFiles.length, message: directoryMessage }
  }

  #annotationFile(sessionId) {
    if (!safeSessionId(sessionId)) throw new CcoError('INVALID_SESSION_ID', '会话身份格式无效。')
    return path.join(this.annotationDir, `${sessionId}.json`)
  }
  getSessionState(sessionId) {
    const file = this.#annotationFile(sessionId)
    const raw = readJson(file, null)
    if (!raw || typeof raw !== 'object' || raw.sessionId !== sessionId) return { version: PROTOCOL_VERSION, sessionId, annotations: {}, rollbacks: [], lastEngine: null, updatedAt: null }
    return { version: PROTOCOL_VERSION, sessionId, annotations: raw.annotations ?? {}, rollbacks: Array.isArray(raw.rollbacks) ? raw.rollbacks : [], lastEngine: raw.lastEngine ?? null, updatedAt: raw.updatedAt ?? null }
  }
  #saveSessionState(state) {
    state.updatedAt = nowIso(this.now())
    atomicWriteJson(this.#annotationFile(state.sessionId), state)
  }
  getAnnotation(sessionId, id) { return this.getSessionState(sessionId).annotations[id] ?? null }
  annotate(sessionId, id, patch = {}, at = this.now()) {
    if (typeof id !== 'string' || id.length < 1 || id.length > 200) throw new CcoError('INVALID_INPUT_ID', '用户输入身份无效。')
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new CcoError('INVALID_ANNOTATION', '标注参数无效。')
    const state = this.getSessionState(sessionId)
    const prev = state.annotations[id] ?? {}
    const stamp = nowIso(at)
    const history = Array.isArray(prev.history) ? [...prev.history] : []
    let grade = prev.grade ?? null
    let note = prev.note ?? ''
    let action = null
    if (patch.resetAuto === true) {
      grade = null; note = ''; action = 'reset-auto'
    } else {
      if (Object.hasOwn(patch, 'grade')) {
        if (patch.grade === null || patch.grade === '') grade = null
        else if (GRADES.includes(patch.grade)) grade = patch.grade
        else throw new CcoError('INVALID_GRADE', '等级只能是 S、A、B、C、D 或留空沿用自动判定。')
      }
      if (Object.hasOwn(patch, 'note')) {
        if (patch.note !== null && typeof patch.note !== 'string') throw new CcoError('INVALID_NOTE', '备注必须是文本。')
        note = redactSecrets(String(patch.note ?? '').trim()).text.slice(0, 2000)
      }
      if (action === null) action = Object.hasOwn(patch, 'grade') ? 'grade' : 'note'
    }
    history.push({ at: stamp, action, grade, note })
    const next = { grade, note, updatedAt: stamp, history: history.slice(-20) }
    state.annotations[id] = next
    this.#saveSessionState(state)
    return next
  }
  setEngineStatus(sessionId, status) {
    const state = this.getSessionState(sessionId)
    state.lastEngine = { ...status, at: nowIso(this.now()) }
    this.#saveSessionState(state)
  }
  addRollback(sessionId, record) {
    const state = this.getSessionState(sessionId)
    state.rollbacks = [...state.rollbacks, record].slice(-100)
    this.#saveSessionState(state)
    return state
  }

  listSnapshots(sessionId = null) {
    if (sessionId !== null && !safeSessionId(sessionId)) throw new CcoError('INVALID_SESSION_ID', '会话身份格式无效。')
    this.index = this.#loadIndex()
    return this.index.snapshots
      .filter(m => sessionId === null || m.sessionId === sessionId)
      .map(m => this.#describe(m, false))
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  #describe(meta, includePayload = false) {
    const now = this.now()
    let status = 'ok'
    let error = null
    let payload = null
    try {
      const bytes = fs.readFileSync(meta.path)
      if (sha256(bytes) !== meta.sha256) { status = 'tampered'; error = '快照文件校验值与索引不一致，禁止回退。' }
      else {
        const parsed = JSON.parse(bytes.toString('utf8'))
        if (parsed?.schema !== SNAPSHOT_SCHEMA || parsed?.id !== meta.id || parsed?.sessionId !== meta.sessionId) { status = 'invalid'; error = '快照格式或会话身份不匹配。' }
        else payload = parsed
      }
    } catch (error_) {
      status = error_?.code === 'ENOENT' ? 'missing' : 'unreadable'
      error = status === 'missing' ? '快照原件不存在（可能已被清理或目录不可用）。' : `快照不可读：${String(error_?.message ?? error_)}`
    }
    const expired = meta.expiresAt <= now
    const recoverable = meta.recoverable === true && status === 'ok' && !meta.redacted
    const out = {
      ...meta,
      createdAtIso: nowIso(meta.createdAt),
      expiresAtIso: nowIso(meta.expiresAt),
      expired,
      dueForReminder: !expired && meta.expiresAt - now <= this.settings.reminderLeadHours * HOUR,
      verification: status,
      verificationError: error,
      rollbackAvailable: recoverable,
      rollbackBlockedReason: recoverable ? null : (meta.rollbackBlockedReason || error || '该副本含脱敏或不可完整恢复。'),
    }
    if (includePayload) out.snapshot = payload
    return out
  }

  snapshotMeta(id) {
    if (!safeSnapshotId(id)) throw new CcoError('INVALID_SNAPSHOT_ID', '快照身份格式无效。')
    const meta = this.index.snapshots.find(s => s.id === id)
    if (!meta) throw new CcoError('SNAPSHOT_NOT_FOUND', '找不到该快照。', undefined, 404)
    return meta
  }
  readSnapshot(id) { return this.#describe(this.snapshotMeta(id), true) }
  readSnapshotFile(id) {
    const meta = this.snapshotMeta(id)
    const desc = this.#describe(meta, false)
    if (desc.verification !== 'ok') throw new CcoError('SNAPSHOT_UNAVAILABLE', desc.verificationError || '快照不可读。', undefined, 409)
    return { meta: desc, bytes: fs.readFileSync(meta.path) }
  }

  /**
   * Freeze before any compaction mutation. Returns an immutable, checksummed external copy.
   * Secret-shaped strings are redacted in this external copy; such a copy is honestly marked not fully recoverable.
   */
  freezeSnapshot({ sessionId, kind = 'pre-compaction', trigger = 'manual', compactionId = null, events = [], activeMessages = [], seq = 0, replaceGeneration = 0, title = null, cwd = null, extra = {} }) {
    if (!safeSessionId(sessionId)) throw new CcoError('INVALID_SESSION_ID', '会话身份格式无效。')
    const settings = this.#mergeSettings(this.settings)
    const check = validateDirectoryWritable(settings.snapshotDirectory)
    if (!check.ok) throw new CcoError('SNAPSHOT_DIR_UNAVAILABLE', `冻结失败：快照目录不可写（${check.message}）。原上下文未被修改。`, undefined, 500)
    const at = this.now()
    const existing = this.index.snapshots.filter(s => s.sessionId === sessionId)
    const sequence = existing.reduce((m, s) => Math.max(m, Number(s.sequence) || 0), 0) + 1
    const id = `snap-${String(at)}-${randomId().split('-')[0]}`
    if (!safeSnapshotId(id)) throw new CcoError('SNAPSHOT_ID_FAILED', '无法生成安全快照身份。')
    const expiresAt = at + settings.defaultRetentionDays * DAY
    const scrubbedMessages = scrubJson(activeMessages)
    const scrubbedExtra = scrubJson(extra)
    const scrubbed = scrubbedMessages.redacted || scrubbedExtra.redacted
    const sortedEvents = [...events].sort((a, b) => a.seq - b.seq)
    const payload = {
      schema: SNAPSHOT_SCHEMA,
      schemaVersion: 1,
      plugin: PLUGIN_ID,
      pluginVersion: PLUGIN_VERSION,
      id,
      sessionId,
      title,
      cwd,
      createdAt: at,
      createdAtIso: nowIso(at),
      sequence,
      kind,
      trigger,
      compactionId,
      expiresAt,
      expiresAtIso: nowIso(expiresAt),
      recoveryModel: 'plugin-restoration-card/v1',
      source: { seq, replaceGeneration, activeNodeSeqs: [...(extra.activeNodeSeqs ?? [])] },
      originalActiveMessageCount: activeMessages.length,
      originalEventCount: events.length,
      activeMessages: scrubbedMessages.value,
      userEntries: scrubbedExtra.value.userEntries ?? [],
      annotations: scrubbedExtra.value.annotations ?? {},
      redacted: scrubbed,
      redactionKinds: [...new Set([...(scrubbedMessages.kinds ?? []), ...(scrubbedExtra.kinds ?? [])])],
    }
    const text = `${JSON.stringify(payload, null, 2)}\n`
    const bytes = Buffer.from(text, 'utf8')
    const digest = sha256(bytes)
    const file = path.join(settings.snapshotDirectory, `${id}.json`)
    const meta = {
      id, sessionId, sequence, kind, trigger, compactionId,
      createdAt: at, expiresAt, schemaVersion: 1,
      messageCount: activeMessages.length, eventCount: events.length,
      sizeBytes: bytes.length, sha256: digest, path: file,
      redacted: scrubbed,
      recoverable: !scrubbed,
      rollbackBlockedReason: scrubbed ? '外置副本含脱敏内容，不能保证逐字恢复；仅可只读查看。' : null,
      outcome: 'frozen', snoozedUntil: 0,
    }
    try {
      atomicWriteFile(file, bytes)
      this.index.snapshots.push(meta)
      this.#saveIndex()
    } catch (error) {
      try { if (fs.existsSync(file)) fs.unlinkSync(file) } catch {}
      this.index.snapshots = this.index.snapshots.filter(s => s.id !== id)
      throw new CcoError('SNAPSHOT_FREEZE_FAILED', `冻结失败，未进行压缩：${String(error?.message ?? error)}`, undefined, 500)
    }
    return { meta: this.#describe(meta, false), payload }
  }

  markSnapshot(id, patch = {}) {
    const meta = this.index.snapshots.find(s => s.id === id)
    if (!meta) return null
    for (const k of ['outcome', 'compactionId', 'error']) if (Object.hasOwn(patch, k)) meta[k] = patch[k]
    this.#saveIndex()
    return this.#describe(meta, false)
  }

  extendSnapshot(id, days = this.settings.defaultRetentionDays) {
    const d = Number(days)
    if (!Number.isInteger(d) || d < 1 || d > 3650) throw new CcoError('INVALID_EXTENSION', '每次延期须为 1–3650 天的整数。')
    const meta = this.snapshotMeta(id)
    const base = Math.max(meta.expiresAt, this.now())
    meta.expiresAt = base + d * DAY
    meta.snoozedUntil = 0
    meta.lastExtendedAt = nowIso(this.now())
    this.#saveIndex()
    return this.#describe(meta, false)
  }

  snoozeSnapshot(id, hours = 24) {
    const h = Number(hours)
    if (!Number.isFinite(h) || h < 1 || h > 168) throw new CcoError('INVALID_SNOOZE', '稍后提醒须为 1–168 小时。')
    const meta = this.snapshotMeta(id)
    if (meta.expiresAt <= this.now()) throw new CcoError('ALREADY_EXPIRED', '已到期快照需要选择延期或清理，不能只静默稍后提醒。')
    meta.snoozedUntil = this.now() + Math.trunc(h) * HOUR
    this.#saveIndex()
    return this.#describe(meta, false)
  }

  /** Remove only this plugin's external copy + its index entry. Never touches DSH logs or other snapshots. */
  deleteSnapshot(id, { onlyIfExpired = false } = {}) {
    const meta = this.snapshotMeta(id)
    if (onlyIfExpired && meta.expiresAt > this.now()) throw new CcoError('NOT_EXPIRED', '仅到期快照可按到期清理；未到期快照保留。')
    const resolved = path.resolve(meta.path)
    if (path.basename(resolved) !== `${meta.id}.json`) throw new CcoError('UNSAFE_SNAPSHOT_PATH', '索引中的快照路径未通过安全校验，未删除任何文件。', undefined, 500)
    try { fs.unlinkSync(resolved) } catch (error) { if (error?.code !== 'ENOENT') throw new CcoError('SNAPSHOT_DELETE_FAILED', `清理快照文件失败：${String(error?.message ?? error)}`, undefined, 500) }
    this.index.snapshots = this.index.snapshots.filter(s => s.id !== id)
    this.#saveIndex()
    return { id, deleted: true, originalSessionUntouched: true }
  }

  /**
   * Remove every indexed snapshot for one conversation, or all conversations
   * when sessionId is null. This is the explicit "delete all past backups"
   * action: unexpired and recoverable snapshots are included. Only this
   * plugin's external files and their index entries are removed.
   */
  deleteSnapshots({ sessionId = null, confirm = false } = {}) {
    if (confirm !== true) throw new CcoError('CONFIRM_REQUIRED', '删除全部过往备份需要明确确认。')
    if (sessionId !== null && !safeSessionId(sessionId)) throw new CcoError('INVALID_SESSION_ID', '会话身份格式无效。')
    this.index = this.#loadIndex()
    const targets = this.index.snapshots.filter(m => sessionId === null || m.sessionId === sessionId)
    const deleted = []
    const failed = []
    let freedBytes = 0
    for (const meta of targets) {
      try {
        if (!safeSnapshotId(meta.id)) throw new CcoError('INVALID_SNAPSHOT_ID', '快照身份格式无效。')
        const resolved = path.resolve(meta.path)
        if (path.basename(resolved) !== `${meta.id}.json`) {
          throw new CcoError('UNSAFE_SNAPSHOT_PATH', '索引中的快照路径未通过安全校验，未删除该文件。')
        }
        try {
          fs.unlinkSync(resolved)
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error
        }
        deleted.push(meta.id)
        freedBytes += Number(meta.sizeBytes) || 0
      } catch (error) {
        failed.push({ id: meta.id, message: String(error?.message ?? error).slice(0, 300) })
      }
    }
    if (deleted.length > 0) {
      const removed = new Set(deleted)
      this.index.snapshots = this.index.snapshots.filter(s => !removed.has(s.id))
      this.#saveIndex()
    }
    return {
      scope: sessionId === null ? 'all' : 'session',
      sessionId,
      requestedCount: targets.length,
      deletedCount: deleted.length,
      deletedIds: deleted,
      freedBytes,
      failed,
      complete: failed.length === 0,
      originalSessionUntouched: true,
    }
  }

  notices() {
    const now = this.now()
    this.index = this.#loadIndex()
    const expired = []
    const due = []
    for (const m of this.index.snapshots) {
      const d = this.#describe(m, false)
      if (m.expiresAt <= now) expired.push(d)
      else if (m.expiresAt - now <= this.settings.reminderLeadHours * HOUR && !(m.snoozedUntil > now)) due.push(d)
    }
    return { generatedAt: now, generatedAtIso: nowIso(now), expired, due, count: expired.length + due.length }
  }
}
