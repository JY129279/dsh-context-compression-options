/**
 * DSH 0.4.0-rc.2 compaction backend and local control-plane for 上下文压缩选项.
 * The engine replaces the native `ctx.compaction` only because the bundle patch disables
 * `compaction-basic`; its commits are ordinary surface replacements in the append-only log.
 */
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import {
  CompactionEngine, ManualCompactionError, compactCheckpointSource,
  toolPairingBalancedAfter, toolPairingBalancedBefore,
} from '@deepseek-ai/dsh-compaction'
import { createUserMessage, CONTEXT_WINDOW_EXCEEDED_CODE } from '@deepseek-ai/dsh-llm'
import { ContextStore } from './store.js'
import { analyzeInputs } from './analyzer.js'
import { BudgetConflictError, IntegrityError, buildPriorityCard, buildRollbackCard, estimateTokens } from './rebuild.js'
import { isLogicallyActive, rawUserInputs } from './session-index.js'
import { registerHttpApi } from './server.js'
import { HotUpdater } from './updater.js'
import { CcoError, PLUGIN_ID, PLUGIN_VERSION, nowIso, safeSessionId, safeSnapshotId } from './util.js'

const MODEL_ID = 'priority-rebuild-v1'
const ROLLBACK_MODEL_ID = 'rollback-restore-v1'
const DAY = 86_400_000

function errorMessage(error) { return String(error?.message ?? error) }
function seqOf(events, type, fromEnd = true) {
  if (fromEnd) { for (let i = events.length - 1; i >= 0; i--) if (events[i].type === type) return events[i].seq; return -1 }
  for (const e of events) if (e.type === type) return e.seq
  return -1
}
function openTurnOf(events) {
  let open = null
  for (const e of events) {
    if (e.type === 'turn/start') open = e.data?.turn ?? null
    else if (e.type === 'turn/end') open = null
  }
  return open
}
function assertNoCompactionLock(events) {
  const start = seqOf(events, 'compaction/start')
  if (start < 0) return
  const end = seqOf(events, 'compaction/end')
  const seed = seqOf(events, 'session/end-seed')
  if (start > end && start > seed) throw new ManualCompactionError('busy', 'compaction already in progress; the session compaction lock is active')
}
function summarizeEvents(events, sinceSeq) {
  const counts = { inputs: 0, assistantReplies: 0, toolCalls: 0, toolResults: 0, otherRecords: 0, totalRecords: 0 }
  for (const e of events) {
    if (e.seq < sinceSeq) continue
    counts.totalRecords += 1
    if (e.type === 'user/message' && e.data?.source?.kind === 'user') counts.inputs += 1
    else if (e.type === 'assistant/message') counts.assistantReplies += 1
    else if (e.type === 'tool/call') counts.toolCalls += 1
    else if (e.type === 'tool/result') counts.toolResults += 1
    else counts.otherRecords += 1
  }
  return counts
}

export default class PriorityCompactionEngine extends CompactionEngine {
  static inject = ['sessions', 'tokenMeter']

  constructor(ctx, config = {}) {
    super(ctx)
    this.pluginConfig = config && typeof config === 'object' ? config : {}
    this.store = new ContextStore({ config: this.pluginConfig })
    this.startedAt = Date.now()
    // Deterministic loopback feed for the isolated hot-update acceptance run; unavailable in normal use.
    const testFeed = process.env.NODE_ENV === 'test' && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.CCO_UPDATE_TEST_FEED_URL || '') ? process.env.CCO_UPDATE_TEST_FEED_URL : null
    this.updater = new HotUpdater({
      updatesDirectory: path.join(this.store.root, 'updates'),
      currentVersion: PLUGIN_VERSION,
      // Both updater switches are opt-in. Older profiles without these keys do not contact the
      // update source automatically; explicit manual API checks remain available.
      enabled: this.pluginConfig.hotUpdate === true,
      autoInstall: this.pluginConfig.autoInstallUpdate === true,
      intervalHours: this.pluginConfig.updateCheckIntervalHours ?? 6,
      managerProvider: () => this.ctx.get?.('pluginManager') ?? this.ctx.pluginManager ?? null,
      hmrProvider: () => this.ctx.get?.('hmr') ?? this.ctx.hmr ?? null,
      logger: (level, message) => {
        this._log(level, message)
        if (testFeed && process.env.CCO_UPDATE_TEST_LOG) { try { fs.appendFileSync(process.env.CCO_UPDATE_TEST_LOG, `${new Date().toISOString()} pid=${process.pid} ${level} ${message}\n`) } catch {} }
      },
      ...(testFeed ? { downloadBase: `${testFeed}/releases/download`, releaseApiUrl: `${testFeed}/releases/latest` } : {}),
    })
    if (typeof ctx.effect === 'function') ctx.effect(() => { this.updater.start(); return () => this.updater.stop() }, 'context-compression-options.updater')
    this.lastAutoTurn = new WeakMap()
    this.overflowRetries = new WeakMap()
    this.overflowAgents = new WeakMap()
    if (this.store.config.autoCompaction) this._registerAutomaticCompaction()
    if (typeof ctx.inject === 'function') {
      ctx.inject(['connection'], (uiCtx) => { registerHttpApi(uiCtx, this) })
    }
  }

  get version() { return PLUGIN_VERSION }
  get snapshotDirectory() { return this.store.getSettings().snapshotDirectory }

  _log(level, message) {
    try { this.ctx.logger?.[level]?.(`[context-compression-options] ${message}`) } catch {}
  }
  _recordFailure(sessionId, error, extra = {}) {
    try {
      this.store.setEngineStatus(sessionId, {
        status: error?.code === 'BUDGET_CONFLICT' || error?.code === 'INTEGRITY_FAILED' ? 'blocked' : 'error',
        code: error?.code ?? 'ERROR', message: errorMessage(error), details: error?.details ?? null, ...extra,
      })
    } catch {}
  }

  _registerAutomaticCompaction() {
    const { ctx } = this
    ctx.on('agent/pre-step', async ({ agent, turn, signal }, next) => {
      try {
        if (!signal.aborted && this.lastAutoTurn.get(agent) !== turn) {
          const result = await this.compactIfNeeded(agent, 'pressure', signal)
          if (result !== null) {
            this.lastAutoTurn.set(agent, turn)
            this._log('info', `priority rebuild ${result.compactionId}: replaced ${result.shadowedSeqs.length} nodes (~${result.shadowedTokenCount} source tokens)`)
          }
        }
      } catch (error) {
        this._recordFailure(agent.session?.id ?? agent.id, error, { trigger: 'pressure', turn })
        this._log('warn', `automatic pressure compaction preserved the original context: ${errorMessage(error)}`)
      }
      return next()
    })
    ctx.on('agent/status', ({ agent, status }) => { if (status === 'idle') this.overflowRetries.delete(agent) })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'assistant/message') return
      const agent = this.overflowAgents.get(session)
      if (agent !== undefined) this.overflowRetries.delete(agent)
    })
    ctx.on('agent/request-finish', async ({ agent, reason, signal }, next) => {
      const failure = reason?.kind === 'error' || reason?.kind === 'aborted' ? reason.failure : null
      if (failure?.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal?.aborted) return next()
      const key = agent.session?.id ?? agent.id
      this.overflowAgents.set(agent.session, agent)
      const tries = this.overflowRetries.get(agent) ?? 0
      if (tries >= 1) return next()
      const generation = agent.session.surface.replaceGeneration
      try {
        const result = await this.compactIfNeeded(agent, 'context-overflow', signal)
        if (!signal.aborted && result !== null && agent.session.surface.replaceGeneration > generation) {
          this.overflowRetries.set(agent, tries + 1)
          this.lastAutoTurn.set(agent, openTurnOf(agent.session.snapshotEvents()) ?? tries + 1)
          return { kind: 'retry' }
        }
      } catch (error) {
        this._recordFailure(key, error, { trigger: 'context-overflow' })
        this._log('warn', `overflow recovery failed; original request error preserved: ${errorMessage(error)}`)
      }
      return next()
    })
  }

  /** Read committed events without modifying a live or archived session. */
  async readSessionEvents(sessionId) {
    if (!safeSessionId(sessionId)) throw new CcoError('INVALID_SESSION_ID', '会话身份格式无效。')
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined) {
      const events = live.snapshotEvents(0, live.seq)
      return { live: true, events, surfaceNodes: [...live.surface.nodes], session: live }
    }
    const persistence = this.ctx.get('sessionPersistence')
    if (!persistence?.open) throw new CcoError('SESSION_PERSISTENCE_UNAVAILABLE', '此 DSH 组合没有会话持久服务，无法读取未打开的归档；原会话未被改动。', undefined, 503)
    let handle
    try {
      handle = await persistence.open(sessionId, 'read')
      const result = await handle.read()
      const events = result.events
      // Read-only surface fold for an archived session: only surface-marked events move nodes.
      const nodes = []
      for (const e of events) {
        if (e.surfaceOp === 'append') nodes.push(e.seq)
        else if (e.surfaceOp && typeof e.surfaceOp === 'object' && e.surfaceOp.op === 'replace') {
          const a = nodes.indexOf(e.surfaceOp.startSeq)
          const b = nodes.indexOf(e.surfaceOp.endSeq)
          if (a >= 0 && b >= a) nodes.splice(a, b - a + 1, e.seq)
        }
      }
      return { live: false, events, surfaceNodes: nodes, session: null }
    } catch (error) {
      if (error instanceof CcoError) throw error
      throw new CcoError('SESSION_READ_FAILED', `读取会话失败（只读，无改动）：${errorMessage(error)}`, undefined, 404)
    } finally {
      if (handle) { try { await handle.close() } catch {} }
    }
  }

  /**
   * Use host-side token accounting for the card budget; if a custom host meter has no
   * synchronous estimateMessage(), use the explicit conservative offline fallback.
   */
  _estimateCardText(text) {
    try {
      const estimate = this.ctx.tokenMeter?.estimateMessage?.(createUserMessage({ content: [{ type: 'text', text }] }))
      if (Number.isFinite(estimate) && estimate > 0) return Math.ceil(estimate)
    } catch {}
    return estimateTokens(text)
  }

  async getBoard(sessionId) {
    const { events, surfaceNodes } = await this.readSessionEvents(sessionId)
    const state = this.store.getSessionState(sessionId)
    const { buildBoard } = await import('./session-index.js')
    const now = this.store.now()
    const board = buildBoard({ sessionId, events, surfaceNodes, state, now })
    // Project what the next rebuild would retain with the current grades and budget, using the
    // exact card renderer. Only the scrubbed preview fragments cross the HTTP boundary; raw text
    // stays inside this method and is discarded after the deterministic projection.
    let retention
    try {
      const raw = rawUserInputs(events)
      const active = analyzeInputs(raw).filter(entry => isLogicallyActive(entry, state))
      const activeIds = new Set(active.map(entry => entry.id))
      const order = new Map(board.rows.map((row, index) => [row.id, index]))
      const card = buildPriorityCard({
        sessionId, entries: active, annotations: state.annotations,
        rawTextById: new Map(raw.map(entry => [entry.id, entry.rawText])),
        budgetTokens: this.store.config.rebuildBudgetTokens, now, reason: 'projection',
        estimate: text => this._estimateCardText(text),
      })
      const items = card.retention.items.map(item => ({ ...item, rowIndex: order.get(item.id) ?? -1 }))
      for (const row of board.rows) {
        if (activeIds.has(row.id)) continue
        items.push({
          id: row.id, seq: row.seq ?? null, queued: Boolean(row.queued), grade: row.effective.grade,
          bucket: 'excluded', included: false, reason: 'rolled-back', rowIndex: order.get(row.id),
          originalChars: [...row.text].length, retainedOriginalChars: 0, redacted: row.sensitive === true, retainedText: '',
        })
      }
      items.sort((a, b) => a.rowIndex - b.rowIndex)
      retention = { available: true, scope: 'next-rebuild', budgetTokens: this.store.config.rebuildBudgetTokens, ...card.retention, items }
    } catch (error) {
      const known = error instanceof BudgetConflictError || error instanceof IntegrityError
      retention = {
        available: false, scope: 'next-rebuild', budgetTokens: this.store.config.rebuildBudgetTokens,
        code: error?.code ?? 'PREVIEW_FAILED',
        message: known ? errorMessage(error) : '生成保留预览时出现内部错误；不影响榜单读取与原始上下文。',
        items: [],
      }
    }
    // Never expose the unredacted rawText map over HTTP; rows and analyzer proposals are already scrubbed.
    return {
      ...board,
      retention,
      rows: board.rows.map(row => ({
        ...row,
        id: row.id, seq: row.seq, time: row.time, text: row.text, lines: row.lines, attachments: row.attachments,
      })),
      engine: {
        name: PLUGIN_ID, version: this.version, activeBackend: true,
        autoCompaction: this.store.config.autoCompaction,
        autoThresholdTokens: this.store.config.autoThresholdTokens,
        rebuildBudgetTokens: this.store.config.rebuildBudgetTokens,
        recentTailTokens: this.store.config.recentTailTokens,
      },
    }
  }

  async annotate(sessionId, id, patch) {
    if (!safeSessionId(sessionId)) throw new CcoError('INVALID_SESSION_ID', '会话身份格式无效。')
    const saved = this.store.annotate(sessionId, id, patch)
    return { annotation: saved }
  }

  _assertRange(session, start, end) {
    const nodes = session.surface.nodes
    const a = nodes.indexOf(start), b = nodes.indexOf(end)
    if (a < 0 || b < 0) throw new Error('selected range is not on the current surface')
    if (a > b) throw new Error('selected range is reversed')
    if (a === 0 && session.eventAt?.(nodes[0])?.type === 'system/message') throw new Error('selected range includes protected system head')
    if (!toolPairingBalancedBefore(session, start)) throw new Error('range start splits a tool call/result pair')
    if (!toolPairingBalancedAfter(session, end)) throw new Error('range end splits a tool call/result pair or ends inside an open step')
    return { startIdx: a, endIdx: b, shadowedSeqs: nodes.slice(a, b + 1) }
  }

  _selectRange(session, measurement, tailTokens) {
    const nodes = session.surface.nodes
    const priced = measurement?.nodes
    if (!Array.isArray(priced) || priced.length !== nodes.length) throw new Error('token-meter surface does not match the live session surface')
    if (nodes.length === 0) return null
    const headIsSystem = session.eventAt?.(nodes[0])?.type === 'system/message'
    const firstIdx = headIsSystem ? 1 : 0
    if (nodes.length <= firstIdx + 1) return null
    let keepFromIdx = nodes.length - 1
    if (tailTokens > 0) {
      let acc = 0
      for (let i = nodes.length - 1; i >= firstIdx; i--) {
        acc += priced[i]?.tokens ?? 0
        keepFromIdx = i
        if (acc >= tailTokens) break
      }
    }
    if (keepFromIdx <= firstIdx) return null
    while (keepFromIdx > firstIdx && !toolPairingBalancedBefore(session, nodes[keepFromIdx])) keepFromIdx -= 1
    if (keepFromIdx <= firstIdx) return null
    const start = nodes[firstIdx]
    const end = nodes[keepFromIdx - 1]
    if (!toolPairingBalancedBefore(session, start) || !toolPairingBalancedAfter(session, end)) return null
    return { start, end }
  }

  async compactIfNeeded(agent, trigger, signal) {
    if (!agent?.session) return null
    signal?.throwIfAborted?.()
    const session = agent.session
    const measurement = this.ctx.tokenMeter.measure(session)
    if (trigger === 'pressure') {
      const pressure = Number.isFinite(measurement.totalTokens) ? measurement.totalTokens : (measurement.surfaceTokens ?? 0)
      if (pressure < this.store.config.autoThresholdTokens) return null
    }
    return this._takeover(agent, { trigger, manual: false, signal, measurement })
  }

  compactNow(agent, signal, sourceCommandId) {
    signal?.throwIfAborted?.()
    const task = async (agentSignal) => {
      const combined = signal ? AbortSignal.any([agentSignal, signal]) : agentSignal
      combined.throwIfAborted()
      try {
        return await this._takeover(agent, { trigger: 'manual', manual: true, signal: combined, sourceCommandId })
      } catch (error) {
        if (combined.aborted) throw error
        this._recordFailure(agent.session.id, error, { trigger: 'manual' })
        if (error instanceof ManualCompactionError) throw error
        if (error instanceof BudgetConflictError || error instanceof IntegrityError || error instanceof CcoError) {
          throw new ManualCompactionError('summary', errorMessage(error), { cause: error })
        }
        if (/active work|not idle|already|maintenance|taken/i.test(errorMessage(error))) throw new ManualCompactionError('busy', errorMessage(error), { cause: error })
        throw new ManualCompactionError('commit', `priority rebuild did not commit: ${errorMessage(error)}`, { cause: error })
      }
    }
    let promise
    try { promise = agent.runMaintenance(task) } catch (error) { return Promise.reject(new ManualCompactionError('busy', 'manual compaction requires an idle agent with no waking queued work', { cause: error })) }
    return Promise.resolve(promise).catch((error) => {
      if (signal?.aborted) throw new ManualCompactionError('cancelled', 'manual compaction was cancelled', { cause: error })
      if (error instanceof ManualCompactionError) throw error
      throw error
    })
  }

  compactRegion(start, end, agent, signal) {
    signal?.throwIfAborted?.()
    return this._takeover(agent, { trigger: 'region', manual: false, signal, range: { start, end } }).then((result) => {
      if (result === null) throw new Error('no priority rebuild was committed for the selected region')
      return result
    })
  }

  async _takeover(agent, { trigger, manual, signal, sourceCommandId, range, measurement, recordSnapshot = true }) {
    signal?.throwIfAborted?.()
    const session = agent.session
    const events = session.snapshotEvents(0, session.seq)
    assertNoCompactionLock(events)
    const currentMeasurement = measurement ?? this.ctx.tokenMeter.measure(session)
    const head = session.surface.nodes[0]
    const firstIdx = head !== undefined && session.eventAt(head)?.type === 'system/message' ? 1 : 0
    const chosen = range ?? this._selectRange(session, currentMeasurement, this.store.config.recentTailTokens)
    if (chosen === null || chosen === undefined) return null
    const { startIdx, endIdx, shadowedSeqs } = this._assertRange(session, chosen.start, chosen.end)
    const state = this.store.getSessionState(session.id)
    const raw = rawUserInputs(events)
    const analyzed = analyzeInputs(raw)
    const active = analyzed.filter(entry => isLogicallyActive(entry, state))
    if (active.length === 0) return null
    const card = buildPriorityCard({
      sessionId: session.id, entries: active, annotations: state.annotations,
      rawTextById: new Map(raw.map(e => [e.id, e.rawText])),
      budgetTokens: this.store.config.rebuildBudgetTokens, now: this.store.now(), reason: trigger,
      estimate: text => this._estimateCardText(text),
    })
    const compactionId = randomUUID()
    const checkpointMessage = createUserMessage({ content: [{ type: 'text', text: card.text }], source: compactCheckpointSource(compactionId, sourceCommandId) })
    let estimatedCardTokens = card.tokens
    let shadowedTokenCount = 0
    let shadowedRouteTokens = 0
    for (let i = startIdx; i <= endIdx; i++) {
      shadowedTokenCount += currentMeasurement.nodes[i]?.heuristicTokens ?? 0
      shadowedRouteTokens += currentMeasurement.nodes[i]?.tokens ?? 0
    }
    try {
      estimatedCardTokens = this.ctx.tokenMeter.estimateMessage(checkpointMessage)
      if (Number.isFinite(shadowedRouteTokens) && shadowedRouteTokens > 0 && estimatedCardTokens >= shadowedRouteTokens) {
        const e = new Error(`重建卡没有比所选范围更小（${estimatedCardTokens} >= ${shadowedRouteTokens} estimated tokens）；保留原上下文。请调整 recentTailTokens 或保留更多可替换范围。`)
        e.code = 'NO_USEFUL_SHRINK'
        throw e
      }
    } catch (error) {
      if (error?.code === 'NO_USEFUL_SHRINK') throw error
      // A third-party/custom token meter may not expose estimateMessage; our conservative local budget still applies.
    }

    let frozen = null
    try {
      if (recordSnapshot) {
        const titleEvent = [...events].reverse().find(e => e.type === 'session/title')
        frozen = this.store.freezeSnapshot({
          sessionId: session.id, kind: manual ? 'pre-manual-compaction' : 'pre-auto-compaction', trigger,
          compactionId, events, activeMessages: session.deriveMessages(), seq: session.seq,
          replaceGeneration: session.surface.replaceGeneration, title: titleEvent?.data?.title ?? null,
          cwd: session.header?.cwd ?? null,
          extra: { activeNodeSeqs: [...session.surface.nodes], userEntries: raw.filter(e => isLogicallyActive(e, state)), annotations: state.annotations },
        })
      }
      signal?.throwIfAborted?.()
      const turn = manual ? null : openTurnOf(events)
      if (!manual && turn === null) throw new Error('automatic priority takeover requires an open turn')
      const summary = [{ type: 'text', text: card.text }]
      const summaryData = {
        compactionId, ...(sourceCommandId ? { sourceCommandId } : {}), summary,
        shadowedRange: { start: chosen.start, end: chosen.end }, shadowedSeqs: [...shadowedSeqs], shadowedTokenCount,
        provider: PLUGIN_ID, model: MODEL_ID,
      }
      const lifecycle = { compactionId, ...(sourceCommandId ? { sourceCommandId } : {}), turn }
      // Batch positions are contiguous: start, summary, replacement, end. A replacement
      // must cite the two metering events and every shadowed surface node.
      const nextSeq = session.seq
      const committed = session.append([
        ['compaction/start', lifecycle],
        ['compaction/summary', summaryData],
        ['user/message', checkpointMessage, { surfaceOp: { op: 'replace', startSeq: chosen.start, endSeq: chosen.end }, sourceEventSeqs: [nextSeq, nextSeq + 1, ...shadowedSeqs] }],
        ['compaction/end', lifecycle],
      ])
      const result = {
        compactionId, ...(sourceCommandId ? { sourceCommandId } : {}), startSeq: committed[0].seq, summarySeq: committed[1].seq, endSeq: committed[3].seq,
        summary, shadowedRange: { start: chosen.start, end: chosen.end }, shadowedSeqs: [...shadowedSeqs], shadowedTokenCount,
      }
      if (manual) {
        try { await this.ctx.sessions.flush(session) } catch (error) { throw new ManualCompactionError('persistence', 'manual compaction committed but durability checkpoint failed', { cause: error }) }
      }
      if (frozen) this.store.markSnapshot(frozen.meta.id, { outcome: 'committed', compactionId })
      this.store.setEngineStatus(session.id, { status: 'committed', code: 'OK', message: '优先级重建已替换旧范围并进入模型上下文。', trigger, snapshotId: frozen?.meta.id ?? null, compactionId, stats: card.stats, estimatedCardTokens, shadowedTokenCount })
      return result
    } catch (error) {
      if (frozen) { try { this.store.markSnapshot(frozen.meta.id, { outcome: 'aborted', error: errorMessage(error) }) } catch {} }
      this._recordFailure(session.id, error, { trigger })
      throw error
    }
  }

  async rollbackPreview(sessionId, snapshotId) {
    if (!safeSessionId(sessionId) || !safeSnapshotId(snapshotId)) throw new CcoError('INVALID_ID', '会话或快照身份无效。')
    const live = this.ctx.sessions.get(sessionId)
    if (!live) throw new CcoError('SESSION_NOT_LIVE', '只能在当前打开且仍存活的会话中原位回退；归档会话保持只读。', undefined, 409)
    const snap = this.store.readSnapshot(snapshotId)
    if (snap.sessionId !== sessionId) throw new CcoError('SNAPSHOT_SESSION_MISMATCH', '该快照不属于当前会话，拒绝回退。')
    const agent = this.ctx.get('agents')?.get?.(sessionId)
    const running = agent?.status !== undefined && agent.status !== 'idle'
    const targetSeq = Number(snap.snapshot?.source?.seq ?? 0)
    const events = live.snapshotEvents(0, live.seq)
    const counts = summarizeEvents(events, targetSeq)
    let blocker = null
    if (!snap.rollbackAvailable) blocker = snap.rollbackBlockedReason || '快照不可恢复。'
    else if (!agent) blocker = '当前会话没有可用的实时 Agent，不能安全原位回退。'
    else if (running) blocker = '会话正在生成、执行工具或等待交互，禁止回退。'
    else {
      try { assertNoCompactionLock(events) } catch (error) { blocker = errorMessage(error) }
    }
    return {
      sessionId, snapshotId, allowed: blocker === null, blocker, currentSeq: live.seq,
      target: { id: snap.id, sequence: snap.sequence, createdAt: snap.createdAt, createdAtIso: snap.createdAtIso, targetSeq, messageCount: snap.messageCount, sizeBytes: snap.sizeBytes, sha256: snap.sha256 },
      willRemoveFromModel: counts,
      guarantees: { sameSession: true, noFork: true, rawLogRewritten: false, sideEffectsUndone: false, autoRerun: false },
      warning: '回退只把同一会话当前有效上下文换成所选快照的恢复卡。此后的输入/回复/工具记录不再进入模型上下文，但原始记录仍保留可见；写文件、命令、消息、Git 提交、发布等外部副作用不会撤销；不会自动重跑任务或重发被移出的输入。',
    }
  }

  async rollback(sessionId, snapshotId, options = {}) {
    const preview = await this.rollbackPreview(sessionId, snapshotId)
    if (!preview.allowed) throw new CcoError('ROLLBACK_BLOCKED', preview.blocker || '当前不能回退。', { preview }, 409)
    if (options.confirm !== true) throw new CcoError('CONFIRMATION_REQUIRED', '必须先确认警告与影响范围。', { preview }, 409)
    const snap = this.store.readSnapshot(snapshotId)
    const payload = snap.snapshot
    const agent = this.ctx.get('agents')?.get?.(sessionId)
    if (!agent?.runMaintenance) throw new CcoError('AGENT_UNAVAILABLE', '实时 Agent 不可用，未执行回退。', undefined, 409)
    const state = this.store.getSessionState(sessionId)
    const task = async (agentSignal) => {
      const signal = options.signal ? AbortSignal.any([agentSignal, options.signal]) : agentSignal
      signal.throwIfAborted()
      const session = agent.session
      if (agent.status !== 'idle') throw new CcoError('SESSION_BUSY', '会话正忙，禁止回退。', undefined, 409)
      const events = session.snapshotEvents(0, session.seq)
      if (options.expectedSeq !== undefined && Number(options.expectedSeq) !== session.seq) throw new CcoError('SESSION_CHANGED', '确认后会话又有新记录，回退取消；请重新检查影响范围。', undefined, 409)
      assertNoCompactionLock(events)
      const nodes = session.surface.nodes
      const firstIdx = nodes.length > 0 && session.eventAt(nodes[0])?.type === 'system/message' ? 1 : 0
      if (nodes.length <= firstIdx) throw new CcoError('NO_ACTIVE_CONTEXT', '当前没有可替换的活跃上下文。', undefined, 409)
      const start = nodes[firstIdx], end = nodes[nodes.length - 1]
      if (!toolPairingBalancedBefore(session, start) || !toolPairingBalancedAfter(session, end)) throw new CcoError('SESSION_NOT_QUIESCENT', '存在未配对的工具调用/结果，禁止回退。', undefined, 409)
      const card = buildRollbackCard({ meta: snap, payload })
      if (!card || card.length < 20) throw new CcoError('ROLLBACK_CARD_EMPTY', '恢复卡为空，未执行回退。', undefined, 409)
      // Freeze current state FIRST. If this fails, nothing below runs.
      let safety
      try {
        const raw = rawUserInputs(events)
        safety = this.store.freezeSnapshot({
          sessionId, kind: 'safety-rollback', trigger: 'before-rollback', compactionId: null, events,
          activeMessages: session.deriveMessages(), seq: session.seq, replaceGeneration: session.surface.replaceGeneration,
          cwd: session.header?.cwd ?? null,
          extra: { activeNodeSeqs: [...nodes], userEntries: raw.filter(e => isLogicallyActive(e, state)), annotations: state.annotations, rollbackTarget: snapshotId },
        })
      } catch (error) { throw new CcoError('SAFETY_FREEZE_FAILED', `回退前安全副本冻结失败，未改变当前状态：${errorMessage(error)}`, undefined, 500) }
      const compactionId = randomUUID()
      const checkpoint = createUserMessage({ content: [{ type: 'text', text: card }], source: compactCheckpointSource(compactionId) })
      let measurement
      try { measurement = this.ctx.tokenMeter.measure(session) } catch { measurement = null }
      let shadowedTokenCount = 0
      if (measurement?.nodes?.length === nodes.length) for (let i = firstIdx; i < nodes.length; i++) shadowedTokenCount += measurement.nodes[i]?.heuristicTokens ?? 0
      try {
        const lifecycle = { compactionId, turn: null }
        const summary = [{ type: 'text', text: card }]
        const nextSeq = session.seq
        const committed = session.append([
          ['compaction/start', lifecycle],
          ['compaction/summary', { compactionId, summary, shadowedRange: { start, end }, shadowedSeqs: nodes.slice(firstIdx), shadowedTokenCount, provider: PLUGIN_ID, model: ROLLBACK_MODEL_ID }],
          ['user/message', checkpoint, { surfaceOp: { op: 'replace', startSeq: start, endSeq: end }, sourceEventSeqs: [nextSeq, nextSeq + 1, ...nodes.slice(firstIdx)] }],
          ['compaction/end', lifecycle],
        ])
        await this.ctx.sessions.flush(session)
        const baselineUserIds = Array.isArray(payload.userEntries) ? payload.userEntries.filter(e => !e.queued && e.seq !== null).map(e => e.id) : []
        this.store.addRollback(sessionId, {
          snapshotId, at: nowIso(this.store.now()), replaceSeq: committed[3].seq, summarySeq: committed[1].seq,
          targetSeq: payload.source?.seq ?? null, baselineUserIds, safetySnapshotId: safety.meta.id,
        })
        this.store.markSnapshot(safety.meta.id, { outcome: 'safety-copy' })
        this.store.setEngineStatus(sessionId, { status: 'rolled-back', code: 'OK', message: `已原地恢复到快照 ${snapshotId}；安全副本 ${safety.meta.id} 可再次恢复。`, snapshotId, safetySnapshotId: safety.meta.id, compactionId })
        return {
          ok: true, sameSession: true, sessionId, restoredSnapshotId: snapshotId, safetySnapshotId: safety.meta.id,
          compactionId, summarySeq: committed[1].seq, replaceSeq: committed[3].seq,
          summary: '同一会话已追加恢复型替换；原始追加日志未改写，外部副作用未撤销。',
        }
      } catch (error) {
        try { this.store.markSnapshot(safety.meta.id, { outcome: 'safety-only-after-failed-rollback', error: errorMessage(error) }) } catch {}
        this._recordFailure(sessionId, error, { trigger: 'rollback', snapshotId })
        throw error
      }
    }
    try { return await agent.runMaintenance(task) } catch (error) {
      if (error instanceof CcoError) throw error
      if (options.signal?.aborted) throw new CcoError('ROLLBACK_CANCELLED', '回退已取消；原状态保留。', undefined, 409)
      if (/active work|not idle|already has/i.test(errorMessage(error))) throw new CcoError('SESSION_BUSY', '会话正在生成、执行工具或等待交互，禁止回退。', undefined, 409)
      throw new CcoError('ROLLBACK_FAILED', `回退失败，未完成切换：${errorMessage(error)}`, undefined, 500)
    }
  }

  async extendSnapshot(id, days) { return { snapshot: this.store.extendSnapshot(id, days ?? this.store.settings.defaultRetentionDays) } }
  snoozeSnapshot(id, hours) { return { snapshot: this.store.snoozeSnapshot(id, hours) } }
  deleteSnapshot(id, onlyIfExpired = false) { return this.store.deleteSnapshot(id, { onlyIfExpired }) }
  deleteSnapshots(options = {}) { return this.store.deleteSnapshots(options) }
  async disposeStore() { /* store writes are synchronous and durable; retained for test symmetry */ }
}

export { DAY, summarizeEvents, openTurnOf, assertNoCompactionLock }
