/** Authenticated same-origin Host API consumed by the Client tab and bundle settings page. */
import { CcoError, PLUGIN_ID, PLUGIN_TITLE } from './util.js'
import { assertUpdaterReady } from './updater.js'

export const API_BASE = '/api/context-compression-options'
const MAX_JSON_BYTES = 64 * 1024
const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}
function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: HEADERS })
}
function failure(error) {
  const status = Number.isInteger(error?.status) ? error.status : 500
  return json({ ok: false, error: { code: error?.code ?? 'INTERNAL_ERROR', message: String(error?.message ?? error).slice(0, 1200), details: error?.details ?? null } }, status)
}
async function readJson(request) {
  const len = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(len) && len > MAX_JSON_BYTES) throw new CcoError('REQUEST_TOO_LARGE', '请求正文过大。', undefined, 413)
  const text = await request.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_JSON_BYTES) throw new CcoError('REQUEST_TOO_LARGE', '请求正文过大。', undefined, 413)
  if (!text.trim()) return {}
  let value
  try { value = JSON.parse(text) } catch { throw new CcoError('INVALID_JSON', '请求正文不是有效 JSON。') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CcoError('INVALID_JSON', '请求正文必须是 JSON 对象。')
  return value
}
function need(value, name) { if (typeof value !== 'string' || value.length === 0) throw new CcoError('MISSING_PARAMETER', `缺少参数：${name}`); return value }

export function registerHttpApi(uiCtx, engine) {
  const connection = uiCtx?.connection
  if (!connection?.fetch || typeof connection.fetch.register !== 'function') return () => {}
  return uiCtx.effect(() => {
    const disposers = []
    const route = (suffix, methods, handler) => {
      disposers.push(connection.fetch.register({
        path: `${API_BASE}${suffix}`, methods, requestBody: 'buffered',
        fetch: async (request) => {
          try { return await handler(request) } catch (error) { return failure(error) }
        },
      }))
    }
    try {
      route('/health', ['GET'], async () => json({ ok: true, plugin: PLUGIN_ID, title: PLUGIN_TITLE, version: engine.version, activeBackend: true, startedAt: engine.startedAt }))
      route('/board', ['GET'], async (request) => {
        const sessionId = new URL(request.url).searchParams.get('sessionId')
        return json({ ok: true, board: await engine.getBoard(need(sessionId, 'sessionId')) })
      })
      route('/annotation', ['POST'], async (request) => {
        const b = await readJson(request)
        const result = await engine.annotate(need(b.sessionId, 'sessionId'), need(b.id, 'id'), b.patch ?? {})
        return json({ ok: true, ...result })
      })
      route('/snapshots', ['GET'], async (request) => {
        const sessionId = new URL(request.url).searchParams.get('sessionId')
        return json({ ok: true, snapshots: engine.store.listSnapshots(sessionId || null), now: engine.store.now() })
      })
      route('/snapshot', ['GET'], async (request) => {
        const id = new URL(request.url).searchParams.get('id')
        return json({ ok: true, snapshot: engine.store.readSnapshot(need(id, 'id')) })
      })
      route('/snapshot/download', ['GET'], async (request) => {
        const id = new URL(request.url).searchParams.get('id')
        const { bytes, meta } = engine.store.readSnapshotFile(need(id, 'id'))
        return new Response(bytes, { status: 200, headers: { ...HEADERS, 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${meta.id}.json"` } })
      })
      route('/snapshot/extend', ['POST'], async (request) => {
        const b = await readJson(request); return json({ ok: true, ...(await engine.extendSnapshot(need(b.id, 'id'), b.days)) })
      })
      route('/snapshot/snooze', ['POST'], async (request) => {
        const b = await readJson(request); return json({ ok: true, ...engine.snoozeSnapshot(need(b.id, 'id'), b.hours ?? 24) })
      })
      route('/snapshot/delete', ['POST'], async (request) => {
        const b = await readJson(request); return json({ ok: true, ...engine.deleteSnapshot(need(b.id, 'id'), b.onlyIfExpired === true) })
      })
      route('/snapshots/delete', ['POST'], async (request) => {
        const b = await readJson(request)
        const sessionId = b.sessionId === undefined || b.sessionId === null || b.sessionId === '' ? null : need(b.sessionId, 'sessionId')
        return json({ ok: true, ...engine.deleteSnapshots({ sessionId, confirm: b.confirm === true }) })
      })
      route('/rollback/preview', ['POST'], async (request) => {
        const b = await readJson(request); return json({ ok: true, preview: await engine.rollbackPreview(need(b.sessionId, 'sessionId'), need(b.snapshotId, 'snapshotId')) })
      })
      route('/rollback', ['POST'], async (request) => {
        const b = await readJson(request)
        const result = await engine.rollback(need(b.sessionId, 'sessionId'), need(b.snapshotId, 'snapshotId'), { confirm: b.confirm === true, expectedSeq: b.expectedSeq, signal: request.signal })
        return json({ ok: true, ...result })
      })
      route('/notices', ['GET'], async () => json({ ok: true, ...engine.store.notices() }))
      route('/settings', ['GET', 'POST'], async (request) => {
        if (request.method === 'GET') return json({ ok: true, settings: engine.store.getSettings() })
        const b = await readJson(request)
        const patch = {}
        for (const k of ['snapshotDirectory', 'directoryMode', 'defaultRetentionDays', 'reminderLeadHours']) if (Object.hasOwn(b, k)) patch[k] = b[k]
        const before = engine.store.getSettings().snapshotDirectory
        const result = engine.store.updateSettings(patch)
        return json({ ok: true, ...result, previousDirectory: before })
      })
      route('/update/status', ['GET'], async () => json({ ok: true, update: engine.updater.snapshot() }))
      route('/update/check', ['POST'], async (request) => {
        await readJson(request)
        return json({ ok: true, update: await engine.updater.check({ force: true }) })
      })
      route('/update/install', ['POST'], async (request) => {
        await readJson(request)
        assertUpdaterReady(engine.updater)
        return json({ ok: true, accepted: true, update: engine.updater.requestInstall() })
      })
    } catch (error) {
      for (const d of disposers) { try { Promise.resolve(d()).catch(() => {}) } catch {} }
      throw error
    }
    return () => Promise.all(disposers.map(d => Promise.resolve(d()).catch(() => {}))).then(() => undefined)
  }, 'context-compression-options.http-api')
}
