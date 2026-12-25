/** Shared, dependency-free helpers. Everything here is local filesystem / crypto only. */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const PLUGIN_ID = 'dsh-context-compression-options'
export const PLUGIN_TITLE = '上下文压缩选项'
export const PLUGIN_VERSION = '1.1.0'
export const PROTOCOL_VERSION = 1
export const GRADES = Object.freeze(['S', 'A', 'B', 'C', 'D'])
export const GRADE_RISK = Object.freeze({ S: 5, A: 4, B: 3, C: 2, D: 1 })

export class CcoError extends Error {
  constructor(code, message, details = undefined, status = 400) {
    super(message)
    this.name = 'CcoError'
    this.code = code
    this.details = details
    this.status = status
  }
}

export function nowIso(now = Date.now()) { return new Date(now).toISOString() }
export function toMs(value, fallback = Date.now()) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const n = Date.parse(value)
  return Number.isFinite(n) ? n : fallback
}
export function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex') }
export function randomId(prefix = '') { return `${prefix}${crypto.randomUUID()}` }

export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }) }

/** Atomic durable replace: fsync a same-directory temp file, then rename over the target. */
export function atomicWriteFile(file, data, mode = 0o600) {
  const dir = path.dirname(file)
  ensureDir(dir)
  const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`)
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8')
  let fd
  try {
    fd = fs.openSync(temp, 'wx', mode)
    fs.writeFileSync(fd, buffer)
    try { fs.fsyncSync(fd) } catch { /* some virtual filesystems do not support fsync */ }
    fs.closeSync(fd)
    fd = undefined
    fs.renameSync(temp, file)
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd) } catch {} }
    try { fs.unlinkSync(temp) } catch {}
    throw error
  }
}

export function atomicWriteJson(file, value, pretty = true) {
  return atomicWriteFile(file, `${JSON.stringify(value, null, pretty ? 2 : 0)}\n`)
}

export function readJson(file, fallback = undefined) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    try { return JSON.parse(text) } catch (error) {
      throw new CcoError('CORRUPT_JSON', `本地状态不是有效 JSON：${path.basename(file)}`, { cause: String(error?.message ?? error) }, 500)
    }
  } catch (error) {
    if (error instanceof CcoError) throw error
    if (error?.code === 'ENOENT') return fallback
    throw error
  }
}

export function validateDirectoryWritable(candidate) {
  if (typeof candidate !== 'string' || candidate.trim() === '') {
    return { ok: false, code: 'INVALID_PATH', message: '保存位置必须是非空绝对路径。' }
  }
  if (candidate.includes('\0') || candidate.trim().length > 1024) {
    return { ok: false, code: 'INVALID_PATH', message: '保存位置包含非法字符或长度超限。' }
  }
  let resolved = candidate.trim()
  if (resolved === '~' || resolved.startsWith('~/') || resolved.startsWith('~\\')) {
    const home = process.env.USERPROFILE || process.env.HOME || ''
    resolved = path.join(home, resolved.slice(Math.min(2, resolved.length)))
  }
  if (!path.isAbsolute(resolved)) {
    return { ok: false, code: 'PATH_NOT_ABSOLUTE', message: '保存位置必须是绝对路径，避免相对目录随启动位置漂移。' }
  }
  resolved = path.resolve(resolved)
  try {
    fs.mkdirSync(resolved, { recursive: true, mode: 0o700 })
    const st = fs.statSync(resolved)
    if (!st.isDirectory()) return { ok: false, code: 'NOT_DIRECTORY', message: '该路径存在但不是目录。' }
    const real = fs.realpathSync.native ? fs.realpathSync.native(resolved) : fs.realpathSync(resolved)
    const probe = path.join(real, `.cco-write-probe-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
    const fd = fs.openSync(probe, 'wx', 0o600)
    try { fs.writeFileSync(fd, 'ok'); try { fs.fsyncSync(fd) } catch {} } finally { fs.closeSync(fd) }
    fs.unlinkSync(probe)
    return { ok: true, path: real }
  } catch (error) {
    return { ok: false, code: 'NOT_WRITABLE', message: `目录不可创建或不可写：${String(error?.message ?? error)}` }
  }
}

/** Secret-shaped values never enter leaderboard responses or external snapshot copies. */
const SECRET_PATTERNS = [
  { name: 'private-key', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replace: '[REDACTED:private-key]' },
  { name: 'authorization', re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+\-/=]{12,}/gi, replace: '$1 [REDACTED:token]' },
  { name: 'url-password', re: /([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s/@]+@/gi, replace: '$1[REDACTED:password]@' },
  { name: 'credential', re: /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|credential|client[_-]?secret|secret|password|passwd|pwd|cookie|authorization)\b(\s*[:=：]\s*)(["']?)([^\s"'，,;；]{6,})/gi, replace: '$1$2$3[REDACTED:credential]' },
  { name: 'provider-token', re: /\b(sk-[A-Za-z0-9_-]{16,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g, replace: '[REDACTED:token]' },
]

export function redactSecrets(input) {
  let text = typeof input === 'string' ? input : String(input ?? '')
  const kinds = new Set()
  for (const pattern of SECRET_PATTERNS) {
    pattern.re.lastIndex = 0
    text = text.replace(pattern.re, (...args) => {
      kinds.add(pattern.name)
      return typeof pattern.replace === 'function' ? pattern.replace(...args) : pattern.replace
    })
  }
  return { text, redacted: kinds.size > 0, kinds: [...kinds] }
}

/** Deep-copy JSON while scrubbing only secret-shaped *string values*; all other bytes stay equal. */
export function scrubJson(value) {
  let redacted = false
  const kinds = new Set()
  const walk = (v) => {
    if (typeof v === 'string') {
      const r = redactSecrets(v)
      if (r.redacted) { redacted = true; r.kinds.forEach(k => kinds.add(k)) }
      return r.text
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const out = {}
      for (const [k, item] of Object.entries(v)) out[k] = walk(item)
      return out
    }
    return v
  }
  const value_ = walk(value)
  return { value: value_, redacted, kinds: [...kinds] }
}

export function safeSessionId(id) {
  return typeof id === 'string' && /^session-[A-Za-z0-9][A-Za-z0-9._-]{0,160}$/.test(id)
}
export function safeSnapshotId(id) {
  return typeof id === 'string' && /^snap-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(id)
}
export function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}
export function cloneJson(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)) }
