/** Pure priority-rebuild and restoration-card logic. No filesystem, no model/network calls. */
import { GRADE_RISK, GRADES } from './util.js'
import { effectiveEntry } from './analyzer.js'

export class BudgetConflictError extends Error {
  constructor(message, details) {
    super(message)
    this.name = 'BudgetConflictError'
    this.code = 'BUDGET_CONFLICT'
    this.details = details
  }
}
export class IntegrityError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'IntegrityError'
    this.code = 'INTEGRITY_FAILED'
    this.details = details
  }
}

/**
 * Independent post-build gate. A future renderer change that drops/rewrites an S item,
 * loses an A anchor, emits a D block, or exceeds budget must fail here before mutation.
 */
export function checkCardIntegrity({ text, S, A, D, budgetTokens, estimate = estimateTokens }) {
  const missingS = S.filter(e => e.rawText.length > 0 && !text.includes(e.rawText)).map(e => e.id)
  const missingA = A.filter(e => !text.includes(`### A#${e.seq ?? 'queued'}`)).map(e => e.id)
  const forbiddenD = D.filter(e => text.includes(`### D#${e.seq ?? 'queued'}`)).map(e => e.id)
  const withinBudget = estimate(text) <= budgetTokens
  return {
    ok: missingS.length === 0 && missingA.length === 0 && forbiddenD.length === 0 && withinBudget,
    checks: { sVerbatim: missingS.length === 0, aAnchored: missingA.length === 0, dExcluded: forbiddenD.length === 0, withinBudget },
    missingS, missingA, forbiddenD,
  }
}

/**
 * Offline fallback when no host token meter is available. It deliberately charges every
 * non-ASCII scalar as a full token, so CJK-heavy cards are not underestimated. The engine
 * injects DSH's real estimateMessage() instead; this fallback is not a tokenizer claim.
 */
export function estimateTokens(text) {
  let units = 0
  for (const ch of String(text ?? '')) units += ch.codePointAt(0) <= 0x7f ? 1 / 3 : 1
  return Math.ceil(units) + 4
}
const charCount = (text) => [...String(text ?? '')].length

/** Readable plain text of one message/content-block array. It does not execute or follow anything. */
export function renderContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    switch (block.type) {
      case 'text': parts.push(String(block.text ?? '')); break
      case 'reasoning': break
      case 'image': parts.push(`[图片附件：${block.attachment?.name ?? block.attachment?.attachmentId ?? 'image'}${block.attachment?.bytes ? `，${block.attachment.bytes} bytes` : ''}${block.offloaded ? '，已卸载' : ''}]`); break
      case 'file': parts.push(`[文件附件：${block.attachment?.name ?? 'file'}${block.attachment?.bytes ? `，${block.attachment.bytes} bytes` : ''}；仅引用，不嵌入字节]`); break
      case 'tool-call': parts.push(`[工具调用 ${block.name ?? 'unknown'} id=${block.id ?? ''}]\n${String(block.arguments ?? '')}`); break
      case 'tool-result': parts.push(`[工具结果]\n${renderContent(block.content)}`); break
      case 'tool-addition': parts.push(`[工具新增：${block.toolName ?? ''}]`); break
      case 'tool-removal': parts.push(`[工具移除：${block.toolName ?? ''}]`); break
      default: parts.push(`[${String(block.type ?? '未知内容块')}]`)
    }
  }
  return parts.join('\n')
}

export function messageText(message) {
  return renderContent(message?.content).trim()
}

export function attachmentSummary(content) {
  if (!Array.isArray(content)) return []
  const out = []
  for (const b of content) {
    if (b?.type === 'image') out.push({ kind: 'image', name: b.attachment?.name ?? '图片', bytes: b.attachment?.bytes ?? null, mediaType: b.attachment?.mediaType ?? null })
    if (b?.type === 'file') out.push({ kind: 'file', name: b.attachment?.name ?? '文件', bytes: b.attachment?.bytes ?? null, mediaType: null })
  }
  return out
}

function clip(text, max) {
  const s = String(text ?? '')
  const arr = [...s]
  return arr.length > max ? `${arr.slice(0, max).join('')}…〔截短，完整原文在会话日志，可按归档位置查阅〕` : s
}
function oneLine(text, max = 180) {
  const s = String(text ?? '').replace(/```[\s\S]*?```/g, '〔代码块〕').replace(/\s+/g, ' ').trim()
  return [...s].length > max ? `${[...s].slice(0, max).join('')}…` : s
}
function anchor(sessionId, entry) {
  return entry.seq === null || entry.seq === undefined ? `session://${sessionId}/queued/${entry.id}` : `session://${sessionId}/event/${entry.seq}`
}

/**
 * Build the card that replaces the old range. Only S/A/B/C are considered; D is never emitted.
 * S and A are mandatory: if S alone or S+A do not fit, throw a visible conflict and never truncate S.
 */
export function buildPriorityCard({ sessionId, entries, annotations = {}, rawTextById = new Map(), budgetTokens = 12000, now = Date.now(), reason = 'compaction', estimate = estimateTokens }) {
  const all = entries.map(entry => {
    const ann = annotations[entry.id] ?? null
    const effective = effectiveEntry(entry, ann)
    const raw = rawTextById.get(entry.id) ?? entry.rawText ?? entry.displayText ?? ''
    return { ...entry, effective, rawText: String(raw) }
  })
  const by = g => all.filter(e => e.effective.grade === g)
  const S = by('S')
  const A = all.filter(e => e.effective.grade === 'A' && !e.effective.historical)
  const Bactive = all.filter(e => e.effective.grade === 'B' && !e.effective.historical)
  const Bhistory = all.filter(e => e.effective.grade === 'B' && e.effective.historical)
  const C = by('C')
  const D = by('D')
  const lines = []
  lines.push('# 上下文压缩选项 · 上下文保留优先级重建卡 v1')
  lines.push(`会话：${sessionId}　生成：${new Date(now).toISOString()}　模式：${reason}`)
  lines.push('这不是模型写的摘要，而是按「丢失后的损失」排序重建的活跃上下文：S 必须逐字保留；A 保留当前行动的原文摘录与用户备注，不做自动状态推断；B 只留结论和归档位置；C 仅留检索线索；D 不进入本卡。归档位置是插件回到原始会话日志的标记，模型不能直接打开；近期原文窗口与未决工具配对由 DSH surface 保留在本卡之后。')
  lines.push('')
  const sections = { S: [], A: [], B: [], C: [], history: [] }

  for (const e of S) {
    const block = []
    block.push(`### S#${e.seq ?? 'queued'} · 输入 ${e.id} · ${new Date(e.time).toISOString()} · ${e.effective.source === 'manual' ? '用户手额定为 S' : '自动 S'}`)
    if (e.effective.note) block.push(`〔用户备注，不替换原文〕${e.effective.note}`)
    block.push('〔S 原文开始，逐字直通〕')
    block.push(e.rawText)
    block.push('〔S 原文结束〕')
    sections.S.push(block.join('\n'))
  }
  for (const e of A) {
    const block = []
    block.push(`### A#${e.seq ?? 'queued'} · 输入 ${e.id} · ${e.effective.source === 'manual' ? '用户手额定为 A' : '自动 A'}`)
    block.push('- 保留内容：当前行动原文摘录与用户备注（不自动推断状态、触发条件、负责人或下一步）')
    if (e.effective.note) block.push(`- 用户备注：${e.effective.note}`)
    block.push(`- 原文摘录（最多 1200 字符，供核对；归档位置 ${anchor(sessionId, e)}）：${clip(e.displayText, 1200)}`)
    sections.A.push(block.join('\n'))
  }
  for (const e of Bactive) {
    const block = `- B#${e.seq ?? 'queued'} · 结论：${oneLine(e.displayText, 180)}${e.effective.note ? `　备注：${clip(e.effective.note, 400)}` : ''}　归档位置：${anchor(sessionId, e)}`
    sections.B.push(block)
  }
  for (const e of Bhistory) {
    const sup = e.effective.supersededBy
    const block = `- B历史#${e.seq ?? 'queued'} · 已被输入 ${sup?.id ?? sup?.seq ?? '?'} 取代${sup?.cancelled ? '（取消）' : sup?.value ? `（新值：${sup.value}）` : ''}，不再生效：${oneLine(e.displayText, 140)}　归档位置：${anchor(sessionId, e)}`
    sections.history.push(block)
  }
  for (const e of C) sections.C.push(`- C#${e.seq ?? 'queued'} · 线索：${oneLine(e.displayText, 72)}　归档位置：${anchor(sessionId, e)}`)

  const headerText = lines.join('\n')
  const requiredText = [
    headerText,
    '## S｜必须留下（可信用户原文）',
    sections.S.length ? sections.S.join('\n\n') : '（无）',
    '',
    '## A｜当前要行动',
    sections.A.length ? sections.A.join('\n\n') : '（无）',
    '',
  ].join('\n')
  const sTokens = estimate([headerText, ...sections.S].join('\n'))
  if (sTokens > budgetTokens) {
    throw new BudgetConflictError(`S 级硬约束需要约 ${sTokens} tokens，超过重建预算 ${budgetTokens}；不会截断 S 原文，已拒绝接管。`, { kind: 'S', requiredTokens: sTokens, budgetTokens, entries: S.map(e => ({ seq: e.seq, id: e.id })) })
  }
  const ending = ({ b = 0, h = 0, c = 0 } = {}) => {
    let suffix = ''
    if (D.length > 0) suffix += `\n## D｜不保留\n${D.length} 条临时/过期/失效内容已移出重建上下文；原始 DSH 会话日志和归档不受本插件删除。\n`
    suffix += `\n## 统计\nS=${S.length}　A=${A.length}　B有效=${Bactive.length}（写入 ${b}）　B历史=${Bhistory.length}　C=${C.length}　D=${D.length}　预算上限 ${budgetTokens} tokens（实际估算用量见插件元数据）。\n`
    return suffix
  }
  // The footer is part of the committed card, so budget it with the same estimator as the
  // final gate. Deliberately do not print the used-token count here: a self-referential count
  // changes its own token length, which made exact-boundary decisions oscillate.
  const finalize = (body, counts) => {
    const result = body + ending(counts)
    return { text: result, tokens: estimate(result) }
  }
  const minimum = finalize(requiredText, {})
  const requiredTokens = minimum.tokens
  if (requiredTokens > budgetTokens) {
    throw new BudgetConflictError(`S + A 及必要页脚需要约 ${requiredTokens} tokens，超过重建预算 ${budgetTokens}；不会静默丢弃行动或截断硬约束，已拒绝接管。`, { kind: 'S+A', requiredTokens, budgetTokens, entries: [...S, ...A].map(e => ({ seq: e.seq, id: e.id, grade: e.effective.grade })) })
  }
  let text = requiredText
  const omitted = []
  // Reserve the widest possible footer while testing optional entries: every written count
  // has at most this many digits. The final smaller footer cannot then push a previously
  // accepted card over budget.
  const widest = n => '9'.repeat(Math.max(1, String(n).length))
  const footerReserve = ending({ b: widest(Bactive.length), h: widest(Bhistory.length), c: widest(C.length) })
  const tryAppend = (heading, prefix, items) => {
    const included = []
    let section = ''
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      const addition = `${section ? '' : heading}${prefix}${item}\n`
      // Measure the whole candidate card with the same estimator used for the mandatory
      // budget gate. Per-line deltas with a fixed overhead are invalid for a real tokenizer.
      const candidate = text + section + addition
      if (estimate(candidate + footerReserve) > budgetTokens) { omitted.push(item); continue }
      section += addition
      included.push({ index, item })
    }
    if (section) text += section
    return included
  }
  let activeBIncluded = [], historyIncluded = [], cIncluded = []
  if (Bactive.length > 0) {
    activeBIncluded = tryAppend('\n## B｜可查结论（一句结论 + 归档位置，模型不能直接读取）\n', '- ', sections.B.map(s => s.slice(2)))
  } else text += '\n## B｜可查结论\n（无）\n'
  if (Bhistory.length > 0) {
    historyIncluded = tryAppend('\n## B历史｜已被取代（不再生效，仅留结论）\n', '- ', sections.history.map(s => s.slice(2)))
  }
  if (C.length > 0) {
    cIncluded = tryAppend('\n## C｜背景情报（已移出活跃正文，仅留检索线索）\n', '- ', sections.C.map(s => s.slice(2)))
  }
  const finished = finalize(text, { b: activeBIncluded.length, h: historyIncluded.length, c: cIncluded.length })
  text = finished.text
  // Integrity gate: every effective S must occur byte-for-byte, A anchors must exist, D must not be emitted.
  const integrity = checkCardIntegrity({ text, S, A, D, budgetTokens, estimate })
  if (!integrity.ok) throw new IntegrityError('重建卡完整性检查失败，未替换原上下文。', integrity)
  // Safe, per-entry projection of the card just built. It powers read-only hover previews:
  // it never contains raw (unredacted) input, and it is not part of the model-facing card.
  const activeBIds = new Set(activeBIncluded.map(({ index }) => Bactive[index].id))
  const historyIds = new Set(historyIncluded.map(({ index }) => Bhistory[index].id))
  const cIds = new Set(cIncluded.map(({ index }) => C[index].id))
  const items = all.map((e) => {
    const grade = e.effective.grade
    const common = {
      id: e.id, seq: e.seq ?? null, queued: Boolean(e.queued), grade,
      originalChars: charCount(e.displayText), redacted: e.sensitive === true,
      anchor: anchor(sessionId, e),
    }
    if (grade === 'S') return {
      ...common, bucket: 'S', included: true, retainedOriginalChars: charCount(e.displayText),
      retainedText: e.displayText || '（无正文）', note: e.effective.note || '',
    }
    if (grade === 'A') {
      const excerpt = clip(e.displayText, 1200)
      const fields = ['保留内容：当前行动原文摘录与用户备注（不自动推断状态、触发条件、负责人或下一步）']
      if (e.effective.note) fields.push(`用户备注：${e.effective.note}`)
      fields.push(`原文摘录：${excerpt}`)
      return {
        ...common, bucket: 'A', included: true, retainedOriginalChars: Math.min(charCount(e.displayText), 1200),
        retainedText: fields.join('\n'), note: e.effective.note || '',
      }
    }
    if (grade === 'B' && e.effective.historical) {
      const sup = e.effective.supersededBy
      const supBy = sup?.id ?? sup?.seq ?? '?'
      const change = sup?.cancelled ? '（取消）' : sup?.value ? `（新值：${sup.value}）` : ''
      const conclusion = oneLine(e.displayText, 140)
      return {
        ...common, bucket: 'B-history', included: historyIds.has(e.id), inactive: true,
        supersededBy: sup ? { id: sup.id ?? null, seq: sup.seq ?? null, cancelled: sup.cancelled === true, value: sup.value ?? null } : null,
        retainedOriginalChars: Math.min(charCount(e.displayText), 140),
        retainedText: [`已被输入 ${supBy} 取代${change}，不再生效`, `降级结论：${conclusion}`].join('\n'),
      }
    }
    if (grade === 'B') {
      const conclusion = oneLine(e.displayText, 180)
      const lines = [`结论：${conclusion}`]
      if (e.effective.note) lines.push(`备注：${clip(e.effective.note, 400)}`)
      return {
        ...common, bucket: 'B', included: activeBIds.has(e.id),
        retainedOriginalChars: Math.min(charCount(e.displayText), 180), retainedText: lines.join('\n'), note: e.effective.note || '',
      }
    }
    if (grade === 'C') return {
      ...common, bucket: 'C', included: cIds.has(e.id),
      retainedOriginalChars: Math.min(charCount(e.displayText), 72), retainedText: `线索：${oneLine(e.displayText, 72)}`,
    }
    return {
      ...common, bucket: 'D', included: false, retainedOriginalChars: 0,
      retainedText: '', identifyText: oneLine(e.displayText, 120),
    }
  })
  const retention = {
    schemaVersion: 1, items,
    omitted: { B: Bactive.length - activeBIncluded.length, Bhistory: Bhistory.length - historyIncluded.length, C: C.length - cIncluded.length },
    stats: { S: S.length, A: A.length, B: Bactive.length, Bwritten: activeBIncluded.length, Bhistory: Bhistory.length, BhistoryWritten: historyIncluded.length, C: C.length, Cwritten: cIncluded.length, D: D.length },
    tokens: estimate(text),
  }
  return {
    text, tokens: estimate(text), requiredTokens, retention,
    stats: { S: S.length, A: A.length, B: Bactive.length, Bwritten: activeBIncluded.length, Bhistory: Bhistory.length, C: C.length, D: D.length, omittedOptional: omitted.length },
    omitted: { B: Bactive.length - activeBIncluded.length },
    integrity,
  }
}

const ROLE = { user: 'user', assistant: 'assistant', tool: 'tool', developer: 'developer', system: 'system' }
/** Complete, readable snapshot transcript in one card. Role fidelity is textual (the service contract inserts one user message). */
export function buildRollbackCard({ meta, payload }) {
  const msgs = Array.isArray(payload.activeMessages) ? payload.activeMessages : []
  const lines = []
  lines.push('# 上下文压缩选项 · 原地回退恢复卡 v1')
  lines.push(`会话：${meta.sessionId}　恢复目标：${meta.id}（该会话第 ${meta.sequence} 份快照，冻结于 ${payload.createdAtIso ?? new Date(meta.createdAt).toISOString()}）`)
  lines.push(`快照校验：SHA-256 ${meta.sha256}`)
  lines.push('本卡由插件从校验通过的独立外置快照重建，表示该时点的活跃上下文。原始追加日志没有被改写或删除；已移出的后续输入、回复、工具记录仍保留在历史中，但不会因本卡而继续进入模型上下文。外部副作用不会撤销，也不会自动重跑任务或重发已移出的输入。')
  lines.push('说明：DSH 压缩契约每次只插入一个新 user 消息；下方以带角色标注的原文转录恢复语义与内容，不声称恢复为原生多条 assistant/tool 角色。')
  lines.push('')
  let n = 0
  for (const m of msgs) {
    const role = ROLE[m?.role] ?? 'unknown'
    if (role === 'system') continue // current system head stays at surface node 0; never overwrite it with a stale snapshot
    const body = messageText(m)
    if (!body) continue
    n += 1
    lines.push(`--- BEGIN RESTORED MESSAGE ${n} · role=${role}${m?.id ? ` · id=${m.id}` : ''} ---`)
    lines.push(body)
    lines.push(`--- END RESTORED MESSAGE ${n} ---`)
    lines.push('')
  }
  if (n === 0) lines.push('（快照活跃上下文中没有可转录的非 system 消息；仍保留当前系统指令。）')
  return lines.join('\n').trimEnd() + '\n'
}
