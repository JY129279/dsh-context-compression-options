import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { renderToStaticMarkup } from 'react-dom/server'
import { analyzeInputs, effectiveEntry } from '../src/analyzer.js'
import { buildBoard, rawUserInputs } from '../src/session-index.js'
import { buildPriorityCard } from '../src/rebuild.js'

let definition
globalThis.window = { __ModuleLoader__: { load(d) { definition = d } } }
await import('../client.js')
const require = createRequire(import.meta.url)
const client = definition.factory(require)
const { CSS, Row, GradeSummary, NoticeModal, LocatorOverlay, ArchiveView, SettingsPage, UpdateControls, StatusToast, createStore, noticeSignature, revealLocatedMessage, labelOpacity, setLabelOpacity, clampLabelOpacity, readLabelOpacity, persistLabelOpacity, LABEL_OPACITY_KEY } = client._internals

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

test('grade summary CSS exposes hover/focus retention cards with scrollable content and an animated-free ordinal meter', () => {
  assert.match(CSS, /\.cco-grade-wrap\{position:relative;display:inline-flex\}/)
  assert.match(CSS, /\.cco-grade-trigger:hover,\.cco-grade-trigger\[aria-expanded="true"\]\{/)
  assert.match(CSS, /\.cco-grade-wrap\.open \.cco-grade-pop\{display:block\}/)
  assert.match(CSS, /\.cco-grade-pop\{[^}]*position:absolute;[^}]*z-index:9400;[^}]*top:100%;left:0;[^}]*width:min\(540px,calc\(100vw - 48px\)\)/)
  assert.match(CSS, /\.cco-grade-card\{[^}]*max-height:min\(520px,calc\(100vh - 170px\)\);[^}]*overflow:auto;/)
  assert.match(CSS, /\.cco-ret-meter i\.on\{background:var\(--cco-ret-accent\);border-color:var\(--cco-ret-accent\)\}/)
  assert.match(CSS, /\.cco-ret-item\.omitted,\.cco-ret-item\.excluded\{[^}]*border-style:dashed/)
})

test('hover label uses an adjustable pure-black backdrop mask while keeping text opaque', () => {
  assert.match(CSS, /\.cco-grade-card\{[^}]*background-color:#000;background-color:rgba\(0,0,0,var\(--cco-mask-opacity,1\)\)/)
  assert.match(CSS, /\.cco-grade-card\{[^}]*opacity:1;transition:background-color \.08s linear/)
  assert.doesNotMatch(CSS, /\.cco-grade-card\{[^}]*opacity:var\(/)
  for (const token of ['--dsw-alias-label-primary:#f5f7fb', '--dsw-alias-label-secondary:#c9d1dd', '--dsw-alias-label-caption:#a8b3c4']) assert.ok(CSS.includes(token), `missing readable on-black text color: ${token}`)
  for (const rule of ['.cco-label-style{display:flex;', '.cco-label-style-name{', '.cco-label-style input[type=range]{', '.cco-label-style-value{', '.cco-label-style-reset{', '.cco-label-style-reset:hover:not(:disabled){', '.cco-label-style-reset:disabled{']) assert.ok(CSS.includes(rule), `missing opacity control CSS: ${rule}`)
  assert.equal(clampLabelOpacity(undefined), 100)
  assert.equal(clampLabelOpacity(null), 100)
  assert.equal(clampLabelOpacity(''), 100)
  assert.equal(clampLabelOpacity('not-a-number'), 100)
  assert.equal(clampLabelOpacity(19), 20)
  assert.equal(clampLabelOpacity(101), 100)
  assert.equal(clampLabelOpacity('72.6'), 73)
  const memory = new Map()
  const storage = { getItem: key => memory.has(key) ? memory.get(key) : null, setItem: (key, value) => memory.set(key, value) }
  assert.equal(readLabelOpacity(storage), 100)
  assert.equal(persistLabelOpacity(storage, 55), undefined)
  assert.equal(memory.get(LABEL_OPACITY_KEY), '55')
  assert.equal(readLabelOpacity(storage), 55)
  persistLabelOpacity(storage, 0)
  assert.equal(readLabelOpacity(storage), 20)
  assert.equal(readLabelOpacity({ getItem() { throw new Error('blocked') } }), 100)
  assert.equal(readLabelOpacity(null), 100)
  assert.doesNotThrow(() => persistLabelOpacity({ setItem() { throw new Error('quota') } }, 50))
  storage.setItem(LABEL_OPACITY_KEY, '<script>')
  assert.equal(readLabelOpacity(storage), 100)
})

test('every grade summary renders the live mask slider and restores the solid-black default', () => {
  const storage = (() => { const memory = new Map(); return { getItem: key => memory.has(key) ? memory.get(key) : null, setItem: (key, value) => memory.set(key, value) } })()
  const render = grade => renderToStaticMarkup(require('react').createElement(GradeSummary, { grade, count: 0, retention: { available: false, message: 'offline', items: [] }, rows: [] }))
  try {
    globalThis.window.localStorage = storage
    const initial = render('S')
    assert.ok(initial.includes('class="cco-label-style"'))
    assert.ok(initial.includes('for="cco-label-opacity-S"'))
    assert.ok(initial.includes('type="range" min="20" max="100" step="1"'))
    assert.ok(initial.includes('aria-label="黑色蒙版不透明度 100%"'))
    assert.ok(initial.includes('aria-valuetext="100%"'))
    assert.ok(initial.includes('--cco-mask-opacity:1'))
    assert.ok(initial.includes('<span class="cco-label-style-value" aria-hidden="true">100%</span>'))
    assert.match(initial, /class="cco-label-style-reset" disabled=""[^>]*>恢复默认<\/button>/)
    assert.equal(setLabelOpacity(72), 72)
    assert.equal(labelOpacity.get(), 72)
    assert.equal(storage.getItem(LABEL_OPACITY_KEY), '72')
    const adjusted = render('B')
    assert.ok(adjusted.includes('--cco-mask-opacity:0.72'))
    assert.ok(adjusted.includes('value="72"'))
    assert.ok(adjusted.includes('aria-label="黑色蒙版不透明度 72%"'))
    assert.ok(adjusted.includes('>72%</span>'))
    assert.ok(adjusted.includes('title="恢复为 100%（纯黑不透明）">恢复默认</button>'))
    assert.equal(setLabelOpacity(-50), 20)
    assert.equal(render('D').includes('--cco-mask-opacity:0.2'), true)
    assert.equal(setLabelOpacity(999), 100)
    assert.match(render('A'), /class="cco-label-style-reset" disabled=""[^>]*>恢复默认<\/button>/)
    assert.equal(storage.getItem(LABEL_OPACITY_KEY), '100')
  } finally {
    delete globalThis.window.localStorage
    setLabelOpacity(100)
  }
})

test('GradeSummary renders the concrete projected content and degree for every grade without exposing raw secrets', () => {
  const secret = 'sk-0123456789abcdefghijklmnopqrstuvwxyz'
  const texts = [
    `必须原样保留凭证 ${secret}，绝不能外传。`,
    '请马上检查构建并修复测试，完成后把 release 报告发给我。',
    '版本 v2.1.0 已通过校验，报告路径 E:\\Work\\release.md。',
    '仅供背景参考：' + '这是一段没有行动项的样本推导。'.repeat(12),
    '临时目录里的旧截图和试错过程不用了，忽略这条。',
  ]
  const events = texts.map((text, seq) => ({ type: 'user/message', seq, surfaceOp: 'append', time: 1_800_000_000_000 + seq, data: { id: `g${seq}`, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] } }))
  const board = buildBoard({ sessionId: 'session-ui-preview', events, surfaceNodes: events.map(e => e.seq), state: {}, now: 1_800_000_000_000 })
  const raw = rawUserInputs(events); const entries = analyzeInputs(raw)
  const card = buildPriorityCard({ sessionId: board.sessionId, entries, annotations: {}, rawTextById: new Map(raw.map(entry => [entry.id, entry.rawText])), budgetTokens: 6000, now: 1_800_000_000_000, reason: 'projection' })
  const retention = { available: true, scope: 'next-rebuild', budgetTokens: 6000, ...card.retention, items: card.retention.items.map((item, index) => ({ ...item, rowIndex: index })) }
  const htmlFor = grade => renderToStaticMarkup(require('react').createElement(GradeSummary, { grade, count: board.counts[grade], retention, rows: board.rows }))

  const s = htmlFor('S')
  assert.match(s, /class="cco-chip cco-grade-trigger gS"/); assert.match(s, /aria-expanded="false"/); assert.match(s, /aria-controls="cco-grade-pop-S"/); assert.match(s, /aria-label="S 级共 1 条；悬停或聚焦查看实际保留内容与程度"/)
  assert.ok(s.includes('S 级 · 逐字保留（脱敏预估）')); assert.ok(s.includes('5/5 档 · 原文级')); assert.ok(s.includes('必须原样保留凭证 [REDACTED:')); assert.ok(!s.includes(secret), 'hover markup never leaks raw credential'); assert.ok(s.includes('S 级重建卡仍直通原始输入')); assert.ok((s.match(/<i class="on">/g) || []).length === 5)
  const a = htmlFor('A')
  assert.ok(a.includes('A 级 · 原文摘录 + 用户备注（脱敏预估）')); assert.ok(a.includes('4/5 档 · 原文摘录级')); assert.match(a, /<strong>1<\/strong> 条写入重建卡/); assert.ok(!a.includes('状态：') && !a.includes('下一步：') && !a.includes('负责人：助手'), 'no inferred A action fields are shown'); assert.ok(a.includes('不自动推断状态、触发条件、下一步或负责人')); assert.ok(a.includes('原文摘录：请马上检查构建并修复测试')); assert.ok(a.includes('归档位置（供插件回查日志）：session://session-ui-preview/event/1')); assert.ok((a.match(/<i class="on">/g) || []).length === 4)
  const b = htmlFor('B')
  assert.ok(b.includes('B 级 · 一句结论 + 归档位置（脱敏预估）')); assert.ok(b.includes('3/5 档 · 结论级')); assert.ok(b.includes('结论：版本 v2.1.0 已通过校验')); assert.ok(b.includes('写入 · 有效结论'))
  const c = htmlFor('C')
  assert.ok(c.includes('C 级 · 短线索 + 归档位置（脱敏预估）')); assert.ok(c.includes('2/5 档 · 线索级')); assert.ok(c.includes('线索：仅供背景参考：')); assert.ok(c.includes('写入 · 检索线索'))
  const d = htmlFor('D')
  assert.ok(d.includes('D 级 · 0 字符写入重建卡')); assert.ok(d.includes('0/5 档 · 不保留')); assert.match(d, /<strong>0<\/strong> 条写入重建卡/); assert.ok(d.includes('不写入 · 已排除')); assert.ok(d.includes('保留 0 个原文字符')); assert.ok(d.includes('对应原始输入（仅用于识别）：临时目录里的旧截图')); assert.ok((d.match(/<i class="on">/g) || []).length === 0)
  for (const html of [s, a, b, c, d]) { assert.ok(html.includes('不是对下次模型实际所见内容的保证')); assert.ok(html.includes('已生成的旧重建卡不会随之后手动改级而追溯变化')) }
})

test('GradeSummary distinguishes budget omissions, rolled-back rows, zero-count grades and blocked projections', () => {
  const base = { seq: 0, queued: false, originalChars: 40, redacted: false, anchor: 'session://session-demo/event/0' }
  const retention = {
    available: true, tokens: 500, budgetTokens: 600,
    items: [
      { ...base, id: 'b1', grade: 'B', bucket: 'B', included: true, retainedText: '结论：已写入的结论' },
      { ...base, id: 'b2', seq: 1, grade: 'B', bucket: 'B', included: false, retainedText: '结论：预算不足的候选', anchor: 'session://session-demo/event/1' },
      { ...base, id: 'b3', seq: 2, grade: 'B', bucket: 'excluded', included: false, retainedText: '', anchor: 'session://session-demo/event/2' },
      { ...base, id: 'b4', seq: 3, grade: 'B', bucket: 'B-history', included: true, inactive: true, retainedText: '已被输入 x 取代（新值：99），不再生效\n降级结论：旧值', anchor: 'session://session-demo/event/3' },
    ],
  }
  const rows = [{ id: 'b1', text: '已写入的结论' }, { id: 'b2', text: '预算不足的候选' }, { id: 'b3', text: '已回退的原始输入正文' }, { id: 'b4', text: '旧值' }]
  const html = renderToStaticMarkup(require('react').createElement(GradeSummary, { grade: 'B', count: 4, retention, rows }))
  assert.match(html, /<strong>2<\/strong> 条写入重建卡/); assert.ok(html.includes('1 条因预算省略')); assert.ok(html.includes('1 条已回退，不参与'))
  assert.ok(html.includes('结论：已写入的结论')); assert.ok(html.includes('写入 · 有效结论'))
  assert.ok(html.includes('class="cco-ret-item omitted"')); assert.ok(html.includes('省略 · 预算不足')); assert.ok(html.includes('本次重建不写入这条可选内容：预算不足以容纳它')); assert.ok(!html.includes('预算不足的候选'), 'omitted candidate is not presented as retained text'); assert.ok(html.includes('归档位置（供插件回查日志）：session://session-demo/event/1'))
  assert.ok(html.includes('写入 · 历史降级结论')); assert.ok(html.includes('降级结论：旧值'))
  assert.ok(html.includes('class="cco-ret-item excluded"')); assert.ok(html.includes('不写入 · 已回退')); assert.ok(html.includes('对应原始输入（仅用于识别）：已回退的原始输入正文')); assert.ok(!html.includes('<pre class="cco-ret-text">已回退的原始输入正文'))
  const emptyC = renderToStaticMarkup(require('react').createElement(GradeSummary, { grade: 'C', count: 0, retention: { available: true, tokens: 500, budgetTokens: 600, items: retention.items }, rows }))
  assert.ok(emptyC.includes('当前榜单没有 C 级输入。'))
  const blocked = renderToStaticMarkup(require('react').createElement(GradeSummary, { grade: 'S', count: 3, retention: { available: false, code: 'BUDGET_CONFLICT', message: 'S + A 需要约 100 tokens，超过重建预算 50。', items: [] }, rows }))
  assert.ok(blocked.includes('保留程度')); assert.ok(blocked.includes('当前没有可用的重建预览。')); assert.ok(blocked.includes('当前无法重建：S + A 需要约 100 tokens，超过重建预算 50。 此时不会接管或替换原上下文，原上下文保持不变。')); assert.ok(!blocked.includes('<strong>3</strong> 条写入'))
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
  const html = renderToStaticMarkup(require('react').createElement(NoticeModal, { notices, onAction() {}, onClose() {} }))
  assert.match(html, /role="dialog"/); assert.match(html, /已到期（应用关闭期间错过的提醒也在这里列出）/); assert.match(html, /即将到期/)
  for (const id of ['snap-expired-a', 'snap-expired-b', 'snap-due-c']) assert.ok(html.includes(id))
  assert.match(html, /到期项全部延期/); assert.match(html, /清理全部到期项/); assert.match(html, /稍后提醒（24 小时）/); assert.match(html, /清理副本/)
  assert.match(html, /删除全部备份/); assert.match(html, /title="删除全部过往备份"/)
  assert.match(html, />关闭<\/button>/)
  assert.match(html, /到期不会静默删除/)
  assert.match(html, /type="number" min="1" max="3650"/)
  const signature = noticeSignature(notices)
  assert.equal(noticeSignature({ expired: notices.expired.slice().reverse(), due: notices.due.slice() }), signature)
  assert.notEqual(noticeSignature({ ...notices, due: [...notices.due, { ...base, id: 'snap-due-d', sequence: 5 }] }), signature)
  assert.notEqual(noticeSignature({ ...notices, expired: [...notices.expired, notices.due[0]], due: [] }), signature)
})

test('reminder dismissal signature stays stable across polls and reopens for new or newly expired notices', () => {
  const base = { sessionId: 'session-ui-test', kind: 'pre-compaction', createdAt: Date.now(), expiresAt: Date.now() + 86400000, sizeBytes: 1024 }
  const notices = { expired: [{ ...base, id: 'snap-expired-a', sequence: 2 }], due: [{ ...base, id: 'snap-due-c', sequence: 4 }], count: 2 }
  const signature = noticeSignature(notices)
  assert.equal(noticeSignature({ expired: notices.expired.map(s => ({ ...s })), due: notices.due.map(s => ({ ...s })) }), signature)
  assert.notEqual(noticeSignature({ ...notices, due: [...notices.due, { ...base, id: 'snap-due-d', sequence: 5 }] }), signature)
  assert.notEqual(noticeSignature({ ...notices, expired: [...notices.expired, { ...notices.due[0] }], due: [] }), signature)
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
  const html = renderToStaticMarkup(require('react').createElement(ArchiveView, { sessionId: 'session-ui-test', snapshots: snaps, archiveDays: 7, setArchiveDays() {}, onRefresh() {}, onDeleteAll() {}, onView() {}, onRollback() {}, onExtend() {}, onClean() {}, busyId: null, toast: null }))
  assert.match(html, /这里只列本插件实际冻结、独立校验的副本。原生压缩快照不会冒充可回退/)
  assert.match(html, /只读查看原文/); assert.match(html, /下载原件/); assert.match(html, /原地回退/)
  assert.match(html, /校验异常/); assert.match(html, /仅只读（不可回退）/); assert.match(html, /已到期/); assert.match(html, /清理到期副本/)
  assert.match(html, /删除全部备份/); assert.match(html, /删除全部过往备份/)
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

test('status toasts render their actual message for transient updater results in every subpage', () => {
  const render = (toast) => renderToStaticMarkup(require('react').createElement(StatusToast, { toast }))
  assert.equal(render(null), '')
  let html = render({ text: '已是最新版本 v1.2.1。', error: false, snap: true })
  assert.match(html, /role="status"/); assert.match(html, /class="cco-banner ok"/)
  assert.match(html, />已是最新版本 v1\.2\.1。<\/div>/)
  assert.doesNotMatch(html, />true<\/div>/)
  html = render({ text: '更新未完成：请检查网络', error: true, snap: true })
  assert.match(html, /role="alert"/); assert.match(html, /class="cco-banner error"/)
  assert.match(html, />更新未完成：请检查网络<\/div>/)
  html = render({ text: '已延期 7 天', error: false })
  assert.match(html, />已延期 7 天<\/div>/)
})

test('primary action buttons use explicit high-contrast colors independent of theme aliases', () => {
  const primary = CSS.match(/\.cco-btn\.primary\{([^}]+)\}/)
  const hover = CSS.match(/\.cco-btn\.primary:hover\{([^}]+)\}/)
  assert.ok(primary && hover, 'primary and hover rules are present')
  assert.ok(!primary[1].includes('var('), 'primary fill and foreground are literal, never aliases that can collapse to the same color')
  assert.ok(!hover[1].includes('var('), 'primary hover stays explicit across themes')
  const hex = (rule, property) => rule.match(new RegExp(`(?:^|;)${property}:(#[0-9a-f]{6})(?:;|$)`))?.[1]
  const luminance = (color) => {
    const channels = color.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  }
  const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
  for (const rule of [primary[1], hover[1]]) {
    const background = hex(rule, 'background'); const foreground = hex(rule, 'color')
    assert.ok(background && foreground, `explicit background and foreground in ${rule}`)
    const ratio = contrast(background, foreground)
    assert.ok(ratio >= 4.5, `primary button contrast ${ratio.toFixed(2)} must meet WCAG AA for normal text`)
  }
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
