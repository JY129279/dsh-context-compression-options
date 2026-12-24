/** Derive the leaderboard from committed DSH events; never writes to the session log. */
import { analyzeInputs, effectiveEntry, splitAtomic } from './analyzer.js'
import { attachmentSummary, messageText, renderContent } from './rebuild.js'

/**
 * Only messages whose origin is the trusted human `user` source are inputs.
 * Runtime context, time notices, tool results, assistant output and other agents are excluded.
 */
export function rawUserInputs(events) {
  const admitted = []
  const queued = []
  const seenAdmitted = new Set()
  const seenQueued = new Set()
  for (const event of events) {
    if (event?.type === 'user/message' && event.data?.source?.kind === 'user') {
      const id = String(event.data.id ?? `event-${event.seq}`)
      if (seenAdmitted.has(id)) continue
      seenAdmitted.add(id)
      admitted.push({
        id, seq: event.seq, time: event.time ?? 0,
        rawText: renderContent(event.data.content), attachments: attachmentSummary(event.data.content),
        queued: false, source: 'user/message',
      })
    }
  }
  for (const event of events) {
    if (event?.type !== 'agent/inbox/spliced') continue
    const inserted = event.data?.inserted
    if (!Array.isArray(inserted)) continue
    for (const message of inserted) {
      if (message?.role !== 'user' || message?.source?.kind !== 'user') continue
      const id = String(message.id ?? `queued-${event.seq}`)
      if (seenAdmitted.has(id) || seenQueued.has(id)) continue
      seenQueued.add(id)
      queued.push({
        id, seq: null, splicedSeq: event.seq, time: event.time ?? 0,
        rawText: renderContent(message.content), attachments: attachmentSummary(message.content),
        queued: true, source: 'agent/inbox/spliced', target: event.data.target ?? null,
      })
    }
  }
  return [...admitted, ...queued].sort((a, b) => {
    const at = a.seq ?? a.splicedSeq ?? Number.MAX_SAFE_INTEGER
    const bt = b.seq ?? b.splicedSeq ?? Number.MAX_SAFE_INTEGER
    return at - bt
  })
}

function lastRollback(state) { return state?.rollbacks?.length ? state.rollbacks[state.rollbacks.length - 1] : null }

/** Whether one admitted raw input still belongs to the active logical timeline that future rebuilds may use. */
export function isLogicallyActive(entry, state) {
  if (entry.queued) return true
  const rb = lastRollback(state)
  if (!rb) return true
  if (Array.isArray(rb.baselineUserIds) && rb.baselineUserIds.includes(entry.id)) return true
  return entry.seq !== null && entry.seq > rb.replaceSeq
}

export function buildBoard({ sessionId, events, surfaceNodes = [], state = {}, now = Date.now() }) {
  const raw = rawUserInputs(events)
  const analyzed = analyzeInputs(raw)
  const surface = new Set(surfaceNodes)
  const rb = lastRollback(state)
  const rows = analyzed.map((entry) => {
    const annotation = state.annotations?.[entry.id] ?? null
    const effective = effectiveEntry(entry, annotation)
    let contextStatus = 'active'
    if (entry.queued) contextStatus = 'queued'
    else if (!isLogicallyActive(entry, state)) contextStatus = 'rolled-back'
    else if (!surface.has(entry.seq)) contextStatus = 'compacted'
    return {
      id: entry.id, seq: entry.seq, splicedSeq: entry.splicedSeq ?? null, time: entry.time,
      text: entry.displayText,
      lines: splitAtomic(entry.displayText).slice(0, 3),
      attachments: entry.attachments,
      queued: entry.queued,
      sensitive: entry.sensitive,
      contextStatus,
      activeForRebuild: isLogicallyActive(entry, state),
      auto: {
        grade: entry.auto.grade, originalGrade: entry.auto.originalGrade ?? null, reason: entry.auto.reason, reasons: entry.auto.reasons,
        counts: entry.auto.counts, subitems: entry.auto.subitems, historical: entry.auto.historical,
        supersededBy: entry.auto.supersededBy, decisions: entry.auto.decisions,
      },
      effective,
      hasAnnotation: annotation !== null,
    }
  })
  const counts = { total: rows.length, S: 0, A: 0, B: 0, C: 0, D: 0 }
  for (const r of rows) counts[r.effective.grade] += 1
  return {
    sessionId, generatedAt: now, generatedAtIso: new Date(now).toISOString(),
    rows, counts,
    activeForRebuildCount: rows.filter(r => r.activeForRebuild).length,
    lastEngine: state.lastEngine ?? null,
    lastRollback: rb ? { id: rb.snapshotId ?? null, atSeq: rb.replaceSeq ?? null, at: rb.at ?? null } : null,
  }
}

export { messageText }
