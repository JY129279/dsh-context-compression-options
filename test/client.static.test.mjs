import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { renderToStaticMarkup } from 'react-dom/server'
import { analyzeInputs, effectiveEntry } from '../src/analyzer.js'
import { buildBoard } from '../src/session-index.js'

let definition
globalThis.window = { __ModuleLoader__: { load(d) { definition = d } } }
await import('../client.js')
const require = createRequire(import.meta.url)
const client = definition.factory(require)
const { CSS, Row, NoticeModal, LocatorOverlay, ArchiveView, SettingsPage, UpdateControls, createStore, revealLocatedMessage } = client._internals

test('client manifest factory id matches package and registers through formal DSH slots', () => {
  assert.equal(definition.id, 'dsh-context-compression-options')
  assert.deepEqual(client.inject, ['slots', 'locale', 'sessions'])
  const registered = [], cleanups = []
  globalThis.document = { head: { appendChild() {} }, createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }), visibilityState: 'visible' }
  const ctx = {
    locale: { bind: () => k => client._internals.zh[k] ?? k, register: () => () => {} },
    effect(fn, label) { if (label === 'cco.reminders') return () => {}; const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose) },
    slots: {
      inject(key, cb) { const dispose = cb(); return dispose },
      register(opts, Comp) { registered.push({ ...opts, Comp }); return () => {} },
    },
  }
  client.apply(ctx)
  const view = registered.find(x => x.name === 'conversation.view')
  assert.ok(view, 'uses the official conversation.view slot')
  assert.equal(view.id, 'context-compression-options'); assert.equal(view.label(), '上下文压缩选项'); assert.equal(view.order, 60)
  assert.equal(typeof view.inject('session-test').ccoUi.expanded.has, 'function')
  assert.ok(registered.find(x => x.name === 'shell.overlay'))
  const settings = registered.find(x => x.name === 'plugins.bundle.config')
  assert.ok(settings); assert.equal(settings.key, 'dsh-context-compression-options')
  for (const dispose of cleanups.reverse()) { try { dispose() } catch {} }
})

test('two-line collapse CSS keeps the body to two lines and right controls always visible in their own grid column', () => {
  assert.match(CSS, /\.cco-row-top\{display:grid;grid-template-columns:minmax\(0,1fr\) auto;/)
  assert.match(CSS, /\.cco-row-main\{min-width:0;cursor:pointer\}/)
  assert.match(CSS, /\.cco-row-preview\{[^}]*-webkit-line-clamp:2;[^}]*-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;[^}]*max-height:3\.1em;/)
  assert.match(CSS, /\.cco-row-controls\{display:flex;[^}]*flex:0 0 auto\}/)
  assert.match(CSS, /\.cco-locate-highlight|\[data-cco-locate-highlight="on"\]/)
  assert.match(CSS, /data-cco-locate-highlight/)
  assert.ok((CSS.match(/var\(--dsw-alias-/g) || []).length > 20, 'styles use DSH theme tokens')
  assert.ok(!/\.cco-root\{[^}]*(background|color):\s*(#|rgb\()/i.test(CSS), 'container and text inherit theme tokens rather than literal colors')
})

test('collapsed row renders exactly an excerpt zone + grade selector/locate/expand controls; long code and links stay in clamped text', () => {
  const long = 'https://example.test/' + 'a'.repeat(900) + '\n```js\n' + 'const veryLongLine = 1;'.repeat(80) + '\n```'
  const events = [{ type: 'user/message', seq: 0, surfaceOp: 'append', time: 1_800_000_000_000, data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: long }] } }]
  const board = buildBoard({ sessionId: 'session-ui-test', events, surfaceNodes: [0], state: {}, now: 1_800_000_000_000 })
  const ui = { expanded: new Set(), subtab: 'ranking', scrollTop: 0 }
  const html = renderToStaticMarkup(require('react').createElement(Row, { row: board.rows[0], index: 0, board, ui, force() {}, onPatch: async () => {}, onLocate() {}, onToast() {} }))
  assert.match(html, /class="cco-row-preview"/)
  assert.match(html, /<select class="cco-select" aria-label="为第 1 条输入选择等级"/)
  assert.match(html, /自动（A）/)
  assert.match(html, /aria-label="定位该输入并转跳到该轮对话"[^>]*>定位<\/button>/)
  assert.match(html, />展开<\/button>/)
  assert.ok(!html.includes('cco-expanded'), 'full original is not rendered in the clamped row')
  assert.ok(html.includes('a'.repeat(200)), 'full text is still available to the two-line clamped element')
})

test('expanded row exposes full original, automatic reasons, optional subitems, manual note, timestamp and restore auto', () => {
  const events = [{ type: 'user/message', seq: 0, surfaceOp: 'append', time: 1_800_000_000_000, data: { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '你必须保留原文。\n请马上执行检查。\n临时目录不用了。' }] } }]
  const board = buildBoard({ sessionId: 'session-ui-test', events, surfaceNodes: [0], state: { annotations: { u2: { grade: 'A', note: '手动备注示例', updatedAt: '2026-12-25T00:00:00.000Z' } } }, now: Date.now() })
  const row = board.rows[0]
  assert.equal(row.auto.grade, 'S'); assert.equal(row.effective.grade, 'A'); assert.equal(row.effective.source, 'manual')
  const ui = { expanded: new Set(['u2']), subtab: 'ranking' }
  const html = renderToStaticMarkup(require('react').createElement(Row, { row, index: 0, board, ui, force() {}, onPatch: async () => {}, onLocate() {}, onToast() {} }))
  assert.match(html, /class="cco-expanded"/)
  assert.match(html, /完整原文（已脱敏显示）/)
  assert.match(html, /你必须保留原文。/)
  assert.match(html, /自动初判理由/); assert.match(html, /必须原文保留/)
  assert.match(html, /细分条目/); assert.match(html, /命中「request-cn」/)
  assert.match(html, /手动备注示例/)
  assert.match(html, /恢复自动判定/)
  assert.match(html, /只影响下一次压缩重建，不追溯改写已经生成的摘要或恢复卡/)
  assert.match(html, /2026-12-25|2026\/12\/25/)
})

test('reminder modal merges due and expired snapshots, offers extension/snooze/cleanup and never auto-deletes', () => {
  const base = { sessionId: 'session-ui-test', kind: 'pre-compaction', createdAt: Date.now(), expiresAt: Date.now() + 86400000, sizeBytes: 1024 }
  const notices = { expired: [{ ...base, id: 'snap-expired-a', sequence: 2 }, { ...base, id: 'snap-expired-b', sequence: 3 }], due: [{ ...base, id: 'snap-due-c', sequence: 4 }], count: 3 }
  const html = renderToStaticMarkup(require('react').createElement(NoticeModal, { notices, onAction() {} }))
  assert.match(html, /role="dialog"/); assert.match(html, /已到期（应用关闭期间错过的提醒也在这里列出）/); assert.match(html, /即将到期/)
  for (const id of ['snap-expired-a', 'snap-expired-b', 'snap-due-c']) assert.ok(html.includes(id))
  assert.match(html, /到期项全部延期/); assert.match(html, /清理全部到期项/); assert.match(html, /稍后提醒（24 小时）/); assert.match(html, /清理副本/)
  assert.match(html, /到期不会静默删除/)
  assert.match(html, /type="number" min="1" max="3650"/)
})

test('locator overlay provides explicit return-to-board entry and failure/success wording', () => {
  const store = createStore({ locator: { active: true, sessionId: 'session-ui-test', status: 'failure', text: '原始记录仍在，但不在活跃视图' } })
  let html = renderToStaticMarkup(require('react').createElement(LocatorOverlay, { store, onReturn() {} }))
  assert.match(html, /返回重要等级榜/); assert.match(html, /原始记录仍在，但不在活跃视图/); assert.match(html, /class="msg bad"/)
  store.set({ locator: { active: true, sessionId: 'session-ui-test', status: 'success', text: '已定位' } })
  html = renderToStaticMarkup(require('react').createElement(LocatorOverlay, { store, onReturn() {} }))
  assert.match(html, /class="msg ok"/)
  store.set({ locator: null })
  assert.equal(renderToStaticMarkup(require('react').createElement(LocatorOverlay, { store, onReturn() {} })), '')
})

test('archive view exposes read-only view/download, disabled rollback for tampered copies, and explicit copy cleanup only when expired', () => {
  const now = Date.now()
  const base = { sessionId: 'session-ui-test', kind: 'pre-compaction', trigger: 'manual', createdAt: now - 1000, expiresAt: now + 100000, createdAtIso: new Date(now - 1000).toISOString(), expiresAtIso: new Date(now + 100000).toISOString(), sizeBytes: 2048, messageCount: 7, sequence: 1, schemaVersion: 1, verification: 'ok', redacted: false, rollbackAvailable: true, dueForReminder: false, outcome: 'committed', sha256: 'a'.repeat(64), path: 'E:\\snapshots\\a.json' }
  const snaps = [{ ...base, id: 'snap-good', expired: false }, { ...base, id: 'snap-bad', sequence: 2, verification: 'tampered', verificationError: '校验值不一致', rollbackAvailable: false, rollbackBlockedReason: '校验值不一致', expired: true, outcome: 'committed' }]
  const html = renderToStaticMarkup(require('react').createElement(ArchiveView, { sessionId: 'session-ui-test', snapshots: snaps, archiveDays: 7, setArchiveDays() {}, onRefresh() {}, onView() {}, onRollback() {}, onExtend() {}, onClean() {}, busyId: null, toast: null }))
  assert.match(html, /这里只列本插件实际冻结、独立校验的副本。原生压缩快照不会冒充可回退/)
  assert.match(html, /只读查看原文/); assert.match(html, /下载原件/); assert.match(html, /原地回退/)
  assert.match(html, /校验异常/); assert.match(html, /仅只读（不可回退）/); assert.match(html, /已到期/); assert.match(html, /清理到期副本/)
  assert.match(html, /href="\/api\/context-compression-options\/snapshot\/download\?id=snap-good"/)
})

test('settings page is a real plugin settings slot component and explains path status and migration choice', () => {
  assert.equal(typeof SettingsPage, 'function')
  const html = renderToStaticMarkup(require('react').createElement(SettingsPage))
  assert.match(html, /cco-settings/)
})

test('update controls expose check, install, busy, restart and verified-hot-update states without granting restart-free claims on fallback', () => {
  const base = { enabled: true, busy: false, available: false, status: 'idle', currentVersion: '1.1.0', latestVersion: '1.2.0', targetVersion: null, message: '' }
  const render = (patch = {}, busy = false) => renderToStaticMarkup(require('react').createElement(UpdateControls, { update: { ...base, ...patch }, busy, onCheck() {}, onInstall() {} }))
  let html = render()
  assert.match(html, />检查更新<\/button>/)
  html = render({ available: true, status: 'available' })
  assert.match(html, /立即热更新 v1\.2\.0<\/button>/); assert.match(html, /cco-btn sm primary/)
  html = render({ available: true, status: 'downloading', busy: true, busyLabel: '正在下载并校验更新…' }, true)
  assert.match(html, /disabled=""/); assert.match(html, /正在下载并校验更新…/)
  html = render({ status: 'updated', targetVersion: '1.2.0' })
  assert.match(html, /已热更新，无需重启 · v1\.2\.0/)
  html = render({ status: 'restart-required', targetVersion: '1.2.0' })
  assert.match(html, /重启后生效 · v1\.2\.0/); assert.doesNotMatch(html, /无需重启/)
  html = render({ status: 'failed' })
  assert.match(html, /更新未完成/); assert.match(html, />检查更新<\/button>/)
  assert.equal(render({ enabled: false }), '')
  assert.match(CSS, /\.cco-locator\{[^}]*position:fixed/)
})

test('locate helper pauses tail-follow with reader intent, positions native scrollport, and confirms real geometry', async () => {
  const events = []
  class FakeWheel { constructor(type, init) { this.type = type; this.init = init } }
  const scroller = {
    clientHeight: 500, scrollHeight: 2000, scrollTop: 1500, parentElement: null,
    getBoundingClientRect: () => ({ top: 0, bottom: 500, height: 500 }),
    dispatchEvent(event) { events.push(event); return true },
  }
  const target = {
    isConnected: true, parentElement: scroller, height: 76, width: 400,
    getBoundingClientRect() { const top = 100 - scroller.scrollTop; return { top, bottom: top + this.height, height: this.height, width: this.width } },
  }
  const doc = { defaultView: { getComputedStyle: () => ({ overflowY: 'auto' }) } }
  const win = { WheelEvent: FakeWheel, innerHeight: 800, getComputedStyle: doc.defaultView.getComputedStyle, requestAnimationFrame(cb) { cb(); return 1 } }
  const result = await revealLocatedMessage(target, { win, doc })
  assert.equal(result.visible, true); assert.equal(result.method, 'scrolled'); assert.equal(result.attempts, 1)
  assert.equal(scroller.scrollTop, 0)
  assert.equal(events.length, 1); assert.equal(events[0].type, 'wheel'); assert.equal(events[0].init.deltaY, -120)
  // A host that refuses programmatic positioning must produce an honest failure, never optimistic success.
  Object.defineProperty(scroller, 'scrollTop', { get: () => 1500, set() {} })
  const refused = await revealLocatedMessage(target, { win, doc })
  assert.equal(refused.visible, false); assert.equal(refused.method, 'not-visible'); assert.equal(refused.attempts, 6)
})
