import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { ManualCompactionError, isCompactCheckpointSource } from '@deepseek-ai/dsh-compaction'
import { createHarness, addUser, makeAgent, seed, FIXTURE, textOf } from './helpers.mjs'
import { buildBoard } from '../src/session-index.js'
import { CcoError } from '../src/util.js'

test('manual compactNow mounts our own CompactionEngine, freezes first, and the next derived model context is the priority card + recent raw tail', async () => {
  const h = await createHarness()
  try {
    const s = await h.createSession('session-engine-manual')
    seed(s)
    const originalEvents = s.snapshotEvents().map(e => JSON.stringify(e))
    const originalMessages = s.deriveMessages().map(m => textOf(m))
    const tailMessageId = s.deriveMessages().at(-1).id
    const agent = makeAgent(s, h.agents)
    const before = h.ctx.tokenMeter.measure(s).totalTokens
    const result = await h.engine.compactNow(agent, new AbortController().signal, undefined)
    assert.equal(result.shadowedSeqs.length, 4)
    assert.ok(result.shadowedTokenCount > 0)
    assert.equal(before > 0, true)
    const messages = s.deriveMessages()
    assert.equal(messages.length, 2, 'one rebuilt checkpoint + the retained recent raw tail')
    assert.equal(messages[0].role, 'user')
    assert.equal(isCompactCheckpointSource(messages[0].source), true)
    assert.equal(messages[0].source.compactionId, result.compactionId)
    const card = textOf(messages[0])
    assert.equal(h.engine._estimateCardText(card), h.ctx.tokenMeter.estimateMessage(messages[0]), 'card budget and checkpoint accounting use the same host estimator')
    assert.ok(card.includes(FIXTURE[0]), 'S original is a verbatim substring in the model-visible message')
    assert.match(card, /### A#1[\s\S]*?原文摘录（最多 1200 字符，供核对；归档位置 session:\/\/[^）]+）：请马上检查并修复构建/)
    assert.ok(!card.includes('负责人：助手') && !/^\- (?:状态|触发条件|下一步|负责人)：/m.test(card), 'the committed A block carries excerpts and notes, not guessed action fields')
    assert.ok(!card.includes(FIXTURE[3]), 'D-level temporary/old-screenshot content is not written into the rebuilt context')
    assert.match(card, /## D｜不保留\n1 条临时\/过期\/失效内容已移出重建上下文/)
    assert.match(card, /## C｜背景情报[\s\S]*?- C#2 · 线索：/)
    assert.equal(messages[1].id, tailMessageId, 'recent raw window is untouched and still model-visible')
    assert.equal(textOf(messages[1]), FIXTURE[4])
    assert.equal(s.seq, 9, 'append-only log grew by start/summary/replacement/end only')
    const events = s.snapshotEvents()
    for (let i = 0; i < originalEvents.length; i++) assert.equal(JSON.stringify(events[i]), originalEvents[i], `original event ${i} untouched`)
    assert.deepEqual(events.slice(5).map(e => e.type), ['compaction/start', 'compaction/summary', 'user/message', 'compaction/end'])
    assert.equal(events[7].surfaceOp.op, 'replace'); assert.deepEqual(events[0].data.content[0].text, originalMessages[0])
    assert.deepEqual(events[7].sourceEventSeqs, [5, 6, 0, 1, 2, 3])
    assert.equal(events[6].data.provider, 'dsh-context-compression-options'); assert.equal(events[6].data.model, 'priority-rebuild-v1')
    assert.deepEqual(h.engine.store.getSessionState(s.id).lastEngine.status, 'committed')
    const snaps = h.engine.store.listSnapshots(s.id)
    assert.equal(snaps.length, 1); assert.equal(snaps[0].outcome, 'committed'); assert.equal(snaps[0].rollbackAvailable, true)
    const frozen = h.engine.store.readSnapshot(snaps[0].id).snapshot
    assert.equal(frozen.source.seq, 5); assert.equal(frozen.compactionId, result.compactionId)
    assert.equal(frozen.activeMessages.length, 5)
    for (const original of originalMessages) assert.ok(frozen.activeMessages.some(m => textOf(m) === original), 'pre-compaction original text frozen')
    const board = await h.engine.getBoard(s.id)
    assert.equal(board.rows.length, 5)
    assert.deepEqual(board.rows.map(r => r.contextStatus), ['compacted', 'compacted', 'compacted', 'compacted', 'active'])
    assert.ok(board.rows.every(r => r.activeForRebuild))
  } finally { await h.dispose() }
})

test('automatic pressure path uses the same engine, records an open-turn bracket, and skips below threshold', async () => {
  const h = await createHarness({ config: { autoThresholdTokens: 100000, rebuildBudgetTokens: 700 } })
  try {
    const s = await h.createSession('session-engine-auto')
    seed(s)
    const agent = makeAgent(s, h.agents)
    assert.equal(await h.engine.compactIfNeeded(agent, 'pressure', new AbortController().signal), null, 'below threshold: no-op, no snapshot')
    assert.equal(h.engine.store.listSnapshots(s.id).length, 0)
    h.engine.store.config.autoThresholdTokens = 100
    s.append('turn/start', { turn: 1 })
    const result = await h.engine.compactIfNeeded(agent, 'pressure', new AbortController().signal)
    assert.ok(result !== null)
    const events = s.snapshotEvents()
    assert.equal(events.find(e => e.type === 'compaction/start').data.turn, 1)
    assert.equal(events.find(e => e.type === 'compaction/end').data.turn, 1)
    assert.equal(h.engine.store.listSnapshots(s.id)[0].kind, 'pre-auto-compaction')
    assert.ok(s.deriveMessages().length <= 2)
  } finally { await h.dispose() }
})

test('overflow recovery listens on agent/request-finish and retries only context-window failures once', async () => {
  const h = await createHarness({ config: { autoCompaction: true, autoThresholdTokens: 1_000_000, rebuildBudgetTokens: 700 } })
  try {
    const s = await h.createSession('session-engine-overflow')
    seed(s)
    const agent = makeAgent(s, h.agents)
    const signal = new AbortController().signal
    let nextCalls = 0
    const finish = reason => h.ctx.waterfall('agent/request-finish', { agent, reason, signal }, async () => { nextCalls++; return undefined })
    assert.equal(await finish({ kind: 'stop' }), undefined, 'a successful attempt is delegated unchanged')
    assert.equal(nextCalls, 1)
    assert.equal(h.engine.store.listSnapshots(s.id).length, 0, 'successful finish triggers no compaction')
    s.append('turn/start', { turn: 1 })
    const generation = s.surface.replaceGeneration
    const reason = { kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'context window exceeded' } }
    assert.deepEqual(await finish(reason), { kind: 'retry' }, 'context-window failure compacts and asks the loop to resend')
    assert.ok(s.surface.replaceGeneration > generation)
    assert.equal(h.engine.store.listSnapshots(s.id)[0].kind, 'pre-auto-compaction')
    assert.equal(await finish(reason), undefined, 'the same agent is not retried a second time')
    assert.equal(nextCalls, 2)
  } finally { await h.dispose() }
})

test('S/A budget conflict and freeze failure preserve original surface and log without taking over', async () => {
  const h = await createHarness({ config: { rebuildBudgetTokens: 30 } })
  try {
    const s = await h.createSession('session-engine-conflict')
    seed(s)
    const agent = makeAgent(s, h.agents)
    const beforeEvents = s.snapshotEvents().map(e => JSON.stringify(e)); const beforeMsgs = s.deriveMessages().map(m => textOf(m)); const beforeNodes = [...s.surface.nodes]
    await assert.rejects(h.engine.compactNow(agent, new AbortController().signal), error => {
      assert.ok(error instanceof ManualCompactionError); assert.equal(error.code, 'summary'); assert.equal(error.cause?.code, 'BUDGET_CONFLICT'); assert.ok(['S', 'S+A'].includes(error.cause.details.kind))
      return true
    })
    assert.equal(s.seq, 5); assert.deepEqual(s.snapshotEvents().map(e => JSON.stringify(e)), beforeEvents); assert.deepEqual(s.surface.nodes, beforeNodes); assert.deepEqual(s.deriveMessages().map(m => textOf(m)), beforeMsgs)
    assert.equal(h.engine.store.listSnapshots(s.id).length, 0, 'no external snapshot if gate fails before freezing')
    assert.equal(h.engine.store.getSessionState(s.id).lastEngine.status, 'blocked'); assert.match(h.engine.store.getSessionState(s.id).lastEngine.message, /已拒绝接管/)
    const board = await h.engine.getBoard(s.id)
    assert.equal(board.retention.available, false, 'an over-budget projection is reported, not presented as a real card')
    assert.equal(board.retention.scope, 'next-rebuild'); assert.equal(board.retention.code, 'BUDGET_CONFLICT')
    assert.equal(board.retention.budgetTokens, 128); assert.deepEqual(board.retention.items, [])
    assert.match(board.retention.message, /超过重建预算 30|超过重建预算/)
    assert.equal(board.rows.length, 5, 'projection failure leaves the leaderboard readable')
  } finally { await h.dispose() }
  const h2 = await createHarness({ config: { rebuildBudgetTokens: 700 } })
  try {
    const s = await h2.createSession('session-engine-freeze-fail'); seed(s); const agent = makeAgent(s, h2.agents)
    const before = s.seq; const nodes = [...s.surface.nodes]
    h2.engine.store.freezeSnapshot = () => { throw new CcoError('SNAPSHOT_DIR_UNAVAILABLE', 'simulated disk failure before compaction') }
    await assert.rejects(h2.engine.compactNow(agent, new AbortController().signal), error => {
      assert.ok(error instanceof ManualCompactionError); assert.match(error.message, /simulated disk failure/); return true
    })
    assert.equal(s.seq, before); assert.deepEqual(s.surface.nodes, nodes); assert.equal(h2.engine.store.getSessionState(s.id).lastEngine.status, 'error')
  } finally { await h2.dispose() }
})

test('manual grade/note override is persisted immediately, used by the next rebuild, and can be reset without touching old cards', async () => {
  const h = await createHarness()
  try {
    const s = await h.createSession('session-engine-overrides'); seed(s)
    const board0 = await h.engine.getBoard(s.id)
    const dId = board0.rows[3].id, sId = board0.rows[0].id
    assert.equal(board0.rows[3].auto.grade, 'D'); assert.equal(board0.rows[0].auto.grade, 'S')
    const ann = await h.engine.annotate(s.id, dId, { grade: 'S', note: '这次临时信息是唯一线索，必须原样保留' })
    assert.ok(ann.annotation.updatedAt)
    await h.engine.annotate(s.id, sId, { grade: 'D', note: '用户手降，仅下一次重建生效' })
    const board1 = await h.engine.getBoard(s.id)
    assert.equal(board1.rows[3].effective.grade, 'S'); assert.equal(board1.rows[3].effective.source, 'manual'); assert.equal(board1.rows[0].effective.grade, 'D')
    const agent = makeAgent(s, h.agents)
    const result = await h.engine.compactNow(agent, new AbortController().signal)
    const card = textOf(s.deriveMessages()[0])
    assert.ok(card.includes(FIXTURE[3]), 'automatically D item promoted by user is copied verbatim')
    assert.match(card, /用户手额定为 S/); assert.match(card, /这次临时信息是唯一线索/)
    assert.ok(!card.includes(FIXTURE[0]), 'manually demoted item is omitted from the next rebuild')
    const firstCard = s.eventAt(result.summarySeq).data.summary[0].text
    assert.ok(!firstCard.includes(FIXTURE[0]), 'the generated checkpoint followed the manual demotion in force at that time')
    const checkpointSeq = s.surface.nodes[0]
    const frozenSummaryBeforeReset = s.eventAt(result.summarySeq).data.summary[0].text
    await h.engine.annotate(s.id, dId, { resetAuto: true })
    await h.engine.annotate(s.id, sId, { resetAuto: true })
    const board2 = await h.engine.getBoard(s.id)
    assert.equal(board2.rows[3].effective.grade, 'D'); assert.equal(board2.rows[3].effective.source, 'auto'); assert.equal(board2.rows[3].effective.note, '')
    assert.equal(board2.rows[0].effective.grade, 'S')
    assert.equal(s.eventAt(result.summarySeq).data.summary[0].text, frozenSummaryBeforeReset, 'reset/poll never retroactively rewrites an already generated checkpoint')
    assert.equal(textOf(s.deriveMessages()[0]), frozenSummaryBeforeReset)
    assert.ok(s.surface.nodes.includes(checkpointSeq))
  } finally { await h.dispose() }
})

test('in-place rollback gates busy sessions, restores same session identity, freezes safety copy, retains raw log, and can restore the safety copy', async () => {
  const h = await createHarness()
  try {
    const s = await h.createSession('session-engine-rollback'); seed(s)
    const agent = makeAgent(s, h.agents)
    const id = s.id, header = JSON.stringify(s.header)
    const comp = await h.engine.compactNow(agent, new AbortController().signal)
    const pre = h.engine.store.listSnapshots(id).find(x => x.outcome === 'committed')
    const after = addUser(s, '后续输入：这是压缩之后才发出的新指令，回退后不应再进入模型。')
    const cardBefore = textOf(s.deriveMessages()[0])
    // Busy gate: generating/tool/approval waits surface as running status and cannot enter maintenance.
    agent.status = 'running'
    let preview = await h.engine.rollbackPreview(id, pre.id)
    assert.equal(preview.allowed, false); assert.match(preview.blocker, /禁止回退/)
    await assert.rejects(h.engine.rollback(id, pre.id, { confirm: true }), e => e.code === 'ROLLBACK_BLOCKED')
    agent.status = 'idle'
    preview = await h.engine.rollbackPreview(id, pre.id)
    assert.equal(preview.allowed, true); assert.equal(preview.currentSeq, s.seq)
    assert.equal(preview.willRemoveFromModel.inputs, 1, 'new user input after snapshot listed')
    assert.equal(preview.willRemoveFromModel.otherRecords, 4, 'compaction log-only records after snapshot listed')
    assert.ok(preview.willRemoveFromModel.totalRecords >= 5)
    assert.match(preview.warning, /外部副作用.*不会撤销/); assert.match(preview.warning, /原始记录仍保留/)
    await assert.rejects(h.engine.rollback(id, pre.id, { confirm: false }), e => e.code === 'CONFIRMATION_REQUIRED')
    // Safety copy failure must leave current state exactly unchanged.
    const realFreeze = h.engine.store.freezeSnapshot.bind(h.engine.store)
    h.engine.store.freezeSnapshot = () => { throw new CcoError('SNAPSHOT_DIR_UNAVAILABLE', 'simulated safety copy failure') }
    const seqBefore = s.seq, nodesBefore = [...s.surface.nodes], msgsBefore = s.deriveMessages().map(m => textOf(m))
    await assert.rejects(h.engine.rollback(id, pre.id, { confirm: true, expectedSeq: preview.currentSeq }), e => e.code === 'SAFETY_FREEZE_FAILED')
    assert.equal(s.seq, seqBefore); assert.deepEqual(s.surface.nodes, nodesBefore); assert.deepEqual(s.deriveMessages().map(m => textOf(m)), msgsBefore)
    h.engine.store.freezeSnapshot = realFreeze
    // Stale confirmation token is rejected too.
    await assert.rejects(h.engine.rollback(id, pre.id, { confirm: true, expectedSeq: preview.currentSeq - 1 }), e => e.code === 'SESSION_CHANGED')
    assert.equal(s.seq, seqBefore)
    const rolled = await h.engine.rollback(id, pre.id, { confirm: true, expectedSeq: preview.currentSeq })
    assert.equal(rolled.ok, true); assert.equal(rolled.sameSession, true); assert.equal(rolled.sessionId, id)
    assert.equal(s.id, id); assert.equal(JSON.stringify(s.header), header)
    assert.equal(h.engine.store.getSessionState(id).rollbacks.length, 1)
    const rolledMessages = s.deriveMessages()
    assert.equal(rolledMessages.length, 1, 'one durable restoration checkpoint in the same session')
    assert.equal(rolledMessages[0].source.kind, 'compact-checkpoint')
    const restoreText = textOf(rolledMessages[0])
    assert.match(restoreText, /原地回退恢复卡 v1/); assert.match(restoreText, /外部副作用不会撤销/)
    assert.ok(restoreText.includes(FIXTURE[0]), 'snapshot pre-compaction content is back in active context')
    assert.ok(restoreText.includes(FIXTURE[3])); assert.match(restoreText, /BEGIN RESTORED MESSAGE 5 · role=user/)
    assert.ok(!restoreText.includes(after.data.content[0].text), 'post-snapshot input is no longer sent to the model')
    const raw = s.snapshotEvents()
    assert.ok(raw.some(e => JSON.stringify(e).includes('后续输入：这是压缩之后')), 'raw append-only history still keeps the removed input visibly')
    assert.equal(raw.filter(e => e.type === 'compaction/start').length, 2)
    const safety = h.engine.store.listSnapshots(id).find(x => x.kind === 'safety-rollback')
    assert.ok(safety); assert.equal(safety.rollbackAvailable, true)
    const board = buildBoard({ sessionId: id, events: raw, surfaceNodes: [...s.surface.nodes], state: h.engine.store.getSessionState(id), now: Date.now() })
    const afterRow = board.rows.find(r => r.id === after.data.id)
    assert.equal(afterRow.contextStatus, 'rolled-back'); assert.equal(afterRow.activeForRebuild, false)
    assert.equal(board.rows[0].activeForRebuild, true)
    const rolledProjection = await h.engine.getBoard(id)
    const excludedTail = rolledProjection.retention.items.find(item => item.id === after.data.id)
    assert.equal(rolledProjection.retention.available, true); assert.equal(excludedTail.bucket, 'excluded'); assert.equal(excludedTail.included, false); assert.equal(excludedTail.retainedText, '')
    assert.deepEqual(rolledProjection.retention.items.map(item => item.rowIndex), rolledProjection.rows.map((_, index) => index), 'projection follows leaderboard order')
    // Restore the safety copy: this brings back the pre-first-rollback active state (priority card + later input).
    const preview2 = await h.engine.rollbackPreview(id, safety.id)
    assert.equal(preview2.allowed, true)
    const rolled2 = await h.engine.rollback(id, safety.id, { confirm: true, expectedSeq: preview2.currentSeq })
    assert.equal(rolled2.ok, true)
    const safetyText = textOf(s.deriveMessages()[0])
    assert.ok(safetyText.includes('上下文保留优先级重建卡 v1'), 'priority card from the safety copy is recovered')
    assert.ok(safetyText.includes('后续输入：这是压缩之后才发出的新指令'))
    const board3 = buildBoard({ sessionId: id, events: s.snapshotEvents(), surfaceNodes: [...s.surface.nodes], state: h.engine.store.getSessionState(id), now: Date.now() })
    assert.equal(board3.rows.find(r => r.id === after.data.id).activeForRebuild, true, 'restoring safety copy reactivates its baseline timeline')
    assert.equal(board3.rows.find(r => r.id === board.rows[0].id).activeForRebuild, true)
    const projected = await h.engine.getBoard(id)
    const projectedTail = projected.retention.items.find(item => item.id === after.data.id)
    assert.equal(projected.retention.available, true); assert.notEqual(projectedTail.bucket, 'excluded'); assert.equal(projectedTail.included, true, 'restoring the safety-copy timeline puts its input back in the next card projection')
    assert.ok(comp.shadowedSeqs.length > 0)
  } finally { await h.dispose() }
})

test('board retention projection follows manual overrides in real time and never serializes raw credentials', async () => {
  const h = await createHarness()
  try {
    const s = await h.createSession('session-engine-retention-preview')
    const secret = 'sk-0123456789abcdefghijklmnopqrstuvwxyz'
    const first = addUser(s, `必须原样保留凭证 ${secret}，绝不能外传。`)
    const second = addUser(s, '请马上检查构建并修复测试，完成后把 release 报告发给我。')
    addUser(s, '版本 v2.1.0 已通过校验，报告路径 E:\\Work\\release.md。')
    addUser(s, '仅供背景参考：' + '这是一段没有行动项的样本推导。'.repeat(12))
    addUser(s, '临时目录里的旧截图和试错过程不用了，忽略这条。')
    const board = await h.engine.getBoard(s.id)
    assert.equal(board.retention.available, true); assert.equal(board.retention.scope, 'next-rebuild')
    assert.equal(board.retention.schemaVersion, 1); assert.equal(board.retention.budgetTokens, 700)
    assert.deepEqual(board.retention.items.map(item => item.grade), ['S', 'A', 'B', 'C', 'D'])
    assert.deepEqual(board.retention.items.map(item => item.bucket), ['S', 'A', 'B', 'C', 'D'])
    assert.ok(Number.isInteger(board.retention.tokens) && board.retention.tokens > 0, 'projection exposes its local token estimate')
    assert.ok(!JSON.stringify(board).includes(secret), 'rows and retention projection are both scrubbed')
    assert.ok(!JSON.stringify(board.retention).includes('rawText'), 'raw text map is never serialized')
    const projectedS = board.retention.items[0]
    assert.equal(projectedS.redacted, true); assert.match(projectedS.retainedText, /\[REDACTED:/); assert.equal(projectedS.included, true)

    // A manual demotion changes what the next rebuild would actually keep; old rows/cards are not rewritten.
    await h.engine.annotate(s.id, first.data.id, { grade: 'D', note: '手降为不保留' })
    await h.engine.annotate(s.id, second.data.id, { note: '由用户跟进；不要自动发布' })
    const after = await h.engine.getBoard(s.id)
    const demoted = after.retention.items.find(item => item.id === first.data.id)
    assert.equal(demoted.grade, 'D'); assert.equal(demoted.bucket, 'D'); assert.equal(demoted.included, false); assert.equal(demoted.retainedText, ''); assert.equal(demoted.anchor, `session://${s.id}/event/${first.seq}`)
    const acted = after.retention.items.find(item => item.id === second.data.id)
    assert.equal(acted.grade, 'A'); assert.match(acted.retainedText, /用户备注：由用户跟进；不要自动发布/)
    assert.equal(after.retention.items.filter(item => item.bucket === 'D').length, 2)
    assert.equal(after.retention.stats.A, 1); assert.equal(after.retention.stats.D, 2)
    assert.equal(s.snapshotEvents().filter(event => event.type === 'user/message').length, 5, 'projection is read-only for the session log')
  } finally { await h.dispose() }
})

test('tampered or foreign snapshots are not recoverable and never roll back', async () => {
  const h = await createHarness()
  try {
    const s = await h.createSession('session-engine-integrity'); seed(s); const agent = makeAgent(s, h.agents)
    await h.engine.compactNow(agent, new AbortController().signal)
    const snap = h.engine.store.listSnapshots(s.id)[0]
    const other = await h.createSession('session-engine-other')
    await assert.rejects(h.engine.rollbackPreview(other.id, snap.id), e => e.code === 'SNAPSHOT_SESSION_MISMATCH')
    const buf = fs.readFileSync(snap.path); buf[buf.length - 10] ^= 1; fs.writeFileSync(snap.path, buf)
    const p2 = await h.engine.rollbackPreview(s.id, snap.id)
    assert.equal(p2.allowed, false); assert.match(p2.blocker, /校验|不可恢复/)
    await assert.rejects(h.engine.rollback(s.id, snap.id, { confirm: true }), e => e.code === 'ROLLBACK_BLOCKED')
    assert.equal(s.snapshotEvents().filter(e => e.type === 'compaction/start').length, 1)
  } finally { await h.dispose() }
})

test('archived sessions are read through sessionPersistence.open(id, read) without write access', async () => {
  let closed = 0, opened = ''
  const events = [
    { type: 'user/message', seq: 0, surfaceOp: 'append', time: 100, data: { id: 'arch-1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '这是归档里的首条要求：请只读分析。' }] } },
    { type: 'user/message', seq: 1, surfaceOp: 'append', time: 101, data: { id: 'rt', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '系统上下文不算' }] } },
    { type: 'assistant/message', seq: 2, surfaceOp: 'append', time: 102, data: { role: 'assistant', content: [{ type: 'text', text: '助手回复不算' }] } },
    { type: 'user/message', seq: 3, surfaceOp: 'append', time: 103, data: { id: 'arch-2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '纠正：只需要结论，不要改归档。' }] } },
  ]
  const h = await createHarness({ persistence: { async open(id, access) { opened = `${id}:${access}`; return { async read() { return { events, eventState: 'detached' } }, async close() { closed += 1 } } } } })
  try {
    const board = await h.engine.getBoard('session-archived-fixture')
    assert.equal(opened, 'session-archived-fixture:read'); assert.equal(closed, 1)
    assert.deepEqual(board.rows.map(r => r.id), ['arch-1', 'arch-2'])
    assert.equal(board.rows[0].auto.grade, 'S')
    assert.equal(board.rows[1].contextStatus, 'active')
    assert.ok(!JSON.stringify(board).includes('助手回复不算'))
  } finally { await h.dispose() }
})
