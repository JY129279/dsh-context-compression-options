import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeInputs } from '../src/analyzer.js'
import { BudgetConflictError, IntegrityError, buildPriorityCard, buildRollbackCard, checkCardIntegrity, estimateTokens } from '../src/rebuild.js'

const raw = (id, seq, text) => ({ id, seq, time: 1_800_000_000_000 + seq, rawText: text })
function make(rows, annotations = {}, budgetTokens = 6000, estimate = undefined) {
  const raws = rows.map(([id, text], seq) => raw(id, seq, text))
  const entries = analyzeInputs(raws)
  const card = buildPriorityCard({ sessionId: 'session-unit-card', entries, annotations, rawTextById: new Map(raws.map(r => [r.id, r.rawText])), budgetTokens, now: 1_800_000_000_000, reason: 'manual', estimate })
  return { card, entries }
}

test('priority card reconstructs S verbatim, keeps A excerpt and note without inferred fields, gives B conclusion and archive location, C clue only, D omitted', () => {
  const S = '你必须保留 E:\\Work\\dsh-generic-workflow，绝不能修改、删除或重写它！'
  const A = '请马上检查构建并修复测试，完成后把 release 报告发给我。'
  const B = '版本 v2.1.0 已通过校验，报告路径 E:\\Work\\release.md。'
  const C = '仅供背景参考：' + '这是一段没有行动项的样本推导。'.repeat(12)
  const D = '临时目录里的旧截图和试错过程不用了，忽略这条。'
  const { card } = make([['s', S], ['a', A], ['b', B], ['c', C], ['d', D]])
  assert.match(card.text, /上下文保留优先级重建卡 v1/)
  assert.ok(card.text.includes(S), 'S 原句必须原样成为子串，包括全角标点与否定词')
  assert.match(card.text, /## S｜必须留下[\s\S]*你必须保留 E:\\Work\\dsh-generic-workflow/)
  assert.match(card.text, /### A#1[\s\S]*?保留内容：当前行动原文摘录与用户备注[\s\S]*?原文摘录（最多 1200 字符，供核对；归档位置 session:\/\/session-unit-card\/event\/1）：请马上检查构建并修复测试/)
  assert.ok(!card.text.includes('负责人：助手'), 'A must not be assigned an inferred owner')
  assert.ok(!/^\- (?:状态|触发条件|下一步|负责人)：/m.test(card.text), 'A must not invent status/trigger/next step/owner bullets')
  assert.match(card.text, /- B#2 · 结论：.*版本 v2\.1\.0.*归档位置：session:\/\/session-unit-card\/event\/2/)
  assert.ok(card.text.includes('归档位置是插件回到原始会话日志的标记，模型不能直接打开'))
  assert.match(card.text, /## C｜背景情报（已移出活跃正文，仅留检索线索）[\s\S]*?- C#3 · 线索：/)
  assert.ok(!card.text.includes(D), 'D 原文不得进入重建卡')
  assert.match(card.text, /D=1/)
  assert.deepEqual(card.integrity.checks, { sVerbatim: true, aAnchored: true, dExcluded: true, withinBudget: true })
  assert.ok(card.tokens <= 6000)
})

test('S+A exceeding rebuild budget raises a visible conflict; S is never truncated', () => {
  const rows = [['s', '绝不能删除归档。'], ['a', '请马上运行测试并修复这个问题，然后把详细结果发给我。'.repeat(5)], ['c', '仅供背景参考的长报告。'.repeat(20)]]
  const baseline = make(rows, {}, 6000).card
  assert.throws(() => make(rows, {}, baseline.requiredTokens - 1), (error) => {
    assert.ok(error instanceof BudgetConflictError)
    assert.equal(error.code, 'BUDGET_CONFLICT')
    assert.equal(error.details.kind, 'S+A')
    assert.equal(error.details.budgetTokens, baseline.requiredTokens - 1)
    assert.ok(error.details.requiredTokens > error.details.budgetTokens)
    return true
  })
  assert.throws(() => make(rows, {}, 30), (error) => {
    assert.ok(error instanceof BudgetConflictError)
    assert.equal(error.details.kind, 'S')
    return true
  })
})

test('optional B entries are omitted before mandatory S/A; omission is reported, not silent truncation', () => {
  const rows = [['s', '必须保留这个硬约束。'], ['a', '请马上测试并提交结果。']]
  for (let i = 0; i < 80; i++) rows.push([`b${i}`, `结论 ${i}：产物路径 E:\\Work\\artifact-${i}.md，版本 v1.${i} 已完成校验。`])
  const baseline = make(rows, {}, 30000).card
  const tight = make(rows, {}, baseline.requiredTokens + 15).card
  assert.deepEqual(tight.integrity.checks, { sVerbatim: true, aAnchored: true, dExcluded: true, withinBudget: true })
  assert.ok(tight.omitted.B > 0)
  assert.equal(tight.stats.Bwritten + tight.omitted.B, tight.stats.B)
  const projectedB = tight.retention.items.filter(item => item.bucket === 'B')
  assert.equal(projectedB.length, tight.stats.B)
  assert.equal(projectedB.filter(item => item.included).length, tight.stats.Bwritten)
  assert.equal(projectedB.filter(item => !item.included).length, tight.omitted.B)
  assert.equal(tight.retention.omitted.B, tight.omitted.B)
  assert.ok(tight.text.includes('必须保留这个硬约束。'))
  assert.ok(tight.tokens <= baseline.requiredTokens + 15)
})

test('the injected token estimator drives optional admission, reported tokens, and the final integrity gate', () => {
  const rows = [['s', '必须保留这个硬约束。'], ['a', '请马上测试并提交结果。']]
  for (let i = 0; i < 40; i++) rows.push([`b${i}`, `结论 ${i}：产物路径 E:\\Work\\artifact-${i}.md，版本 v1.${i} 已完成校验。`])
  // Deliberately different from the offline heuristic: one "token" per emitted character.
  // Card construction must ask this estimator, not silently substitute estimateTokens().
  const meter = text => [...String(text)].length
  const baseline = make(rows, {}, 50_000, meter).card
  assert.equal(baseline.tokens, meter(baseline.text))
  assert.ok(baseline.tokens > estimateTokens(baseline.text), 'fixture estimator produces a different count from the offline fallback')
  assert.equal(baseline.retention.tokens, baseline.tokens)
  const budget = baseline.requiredTokens + 300
  const tight = make(rows, {}, budget, meter).card
  assert.equal(tight.tokens, meter(tight.text))
  assert.ok(tight.tokens <= budget, 'full card including footer stays inside the injected meter budget')
  assert.equal(tight.integrity.checks.withinBudget, true)
  assert.ok(tight.stats.Bwritten > 0 && tight.omitted.B > 0, 'budget includes some optional B entries and omits the rest')
  assert.equal(tight.retention.tokens, tight.tokens)
  const denied = checkCardIntegrity({ text: tight.text, S: [], A: [], D: [], budgetTokens: tight.tokens - 1, estimate: meter })
  assert.equal(denied.checks.withinBudget, false, 'the same estimator is used by the post-build gate')
})

test('retention projection reports the concrete scrubbed fragments and actual budget status, never raw secrets', () => {
  const secret = 'sk-0123456789abcdefghijklmnopqrstuvwxyz'
  const S = `必须原样保留凭证 ${secret}，绝不能外传。`
  const A = '请马上检查构建并修复测试，完成后把 release 报告发给我。'
  const B = '版本 v2.1.0 已通过校验，报告路径 E:\\Work\\release.md。'
  const C = '仅供背景参考：' + '这是一段没有行动项的样本推导。'.repeat(12)
  const D = '临时目录里的旧截图和试错过程不用了，忽略这条。'
  const { card } = make([['s', S], ['a', A], ['b', B], ['c', C], ['d', D]], { a: { grade: 'A', note: '负责人：用户自己；请勿自动发布。' } })
  const byGrade = Object.fromEntries(card.retention.items.map(item => [item.grade, item]))
  assert.deepEqual(Object.keys(byGrade), ['S', 'A', 'B', 'C', 'D'], 'projection keeps original input order')
  assert.equal(byGrade.S.bucket, 'S'); assert.equal(byGrade.S.included, true); assert.equal(byGrade.S.redacted, true)
  assert.ok(!byGrade.S.retainedText.includes(secret), 'hover data never exposes the raw S secret')
  assert.match(byGrade.S.retainedText, /必须原样保留凭证 \[REDACTED:.*\]，绝不能外传。/)
  assert.equal(byGrade.S.retainedOriginalChars, [...byGrade.S.retainedText].length)
  assert.ok(card.text.includes(secret), 'the real rebuild card still keeps the raw S input verbatim')
  assert.equal(byGrade.A.bucket, 'A'); assert.equal(byGrade.A.included, true)
  assert.match(byGrade.A.retainedText, /^保留内容：当前行动原文摘录与用户备注/); assert.ok(!byGrade.A.retainedText.includes('负责人：助手')); assert.match(byGrade.A.retainedText, /用户备注：负责人：用户自己；请勿自动发布。/); assert.match(byGrade.A.retainedText, /原文摘录：请马上检查构建/)
  assert.equal(byGrade.A.action, undefined, 'preview no longer carries inferred action fields'); assert.equal(byGrade.A.anchor, 'session://session-unit-card/event/1')
  assert.equal(byGrade.B.bucket, 'B'); assert.equal(byGrade.B.included, true); assert.match(byGrade.B.retainedText, /^结论：版本 v2\.1\.0/); assert.equal(byGrade.B.anchor, 'session://session-unit-card/event/2')
  assert.equal(byGrade.C.bucket, 'C'); assert.equal(byGrade.C.included, true); assert.match(byGrade.C.retainedText, /^线索：仅供背景参考：/); assert.ok([...byGrade.C.retainedText].length < [...C].length)
  assert.equal(byGrade.D.bucket, 'D'); assert.equal(byGrade.D.included, false); assert.equal(byGrade.D.retainedText, ''); assert.equal(byGrade.D.retainedOriginalChars, 0); assert.match(byGrade.D.identifyText, /^临时目录里的旧截图/)
  assert.deepEqual(card.retention.stats, { S: 1, A: 1, B: 1, Bwritten: 1, Bhistory: 0, BhistoryWritten: 0, C: 1, Cwritten: 1, D: 1 })
  assert.deepEqual(card.retention.omitted, { B: 0, Bhistory: 0, C: 0 })
  for (const item of card.retention.items) assert.ok(!JSON.stringify(item).includes(secret), `${item.grade} preview is scrubbed`)
})

test('manual grades override automatic grades for card reconstruction; notes are included', () => {
  const rows = [['s', '必须保留的原始约束。'], ['d', '临时目录和旧截图不用了，忽略这条。'], ['a', '请马上修复测试。']]
  const annotations = {
    s: { grade: 'D', note: '这条由用户降为不保留' },
    d: { grade: 'S', note: '这条临时信息被用户升为硬约束，原文要留下' },
    a: { grade: 'C', note: '仅留检索线索' },
  }
  const { card } = make(rows, annotations)
  assert.ok(!card.text.includes('必须保留的原始约束。'))
  assert.match(card.text, /用户手额定为 S/)
  assert.ok(card.text.includes('临时目录和旧截图不用了，忽略这条。'))
  assert.match(card.text, /这条临时信息被用户升为硬约束/)
  assert.match(card.text, /仅留检索线索/)
  assert.match(card.text, /S=1　A=0　B有效=0/)
})

test('superseded old decision appears only as historical B and is marked inactive', () => {
  const { card } = make([['old', '端口定为 8080。'], ['new', '端口改为 9090，请测试。']])
  assert.match(card.text, /## B历史｜已被取代（不再生效，仅留结论）/)
  assert.match(card.text, /B历史#0 · 已被输入 new 取代（新值：9090），不再生效/)
  assert.match(card.text, /A#1[\s\S]*端口改为 9090，请测试。/)
  assert.match(card.text, /B历史=1/)
  const old = card.retention.items.find(item => item.id === 'old')
  assert.equal(old.bucket, 'B-history'); assert.equal(old.inactive, true); assert.equal(old.included, true); assert.equal(old.grade, 'B')
  assert.match(old.retainedText, /^已被输入 new 取代（新值：9090），不再生效\n降级结论：端口定为 8080。/)
  assert.deepEqual(old.supersededBy, { id: 'new', seq: 1, cancelled: false, value: '9090' })
  assert.equal(card.retention.omitted.Bhistory, 0)
})

test('integrity gate rejects a card that would lose an effective S item', () => {
  const entries = analyzeInputs([raw('s', 0, '必须完整出现'), raw('a', 1, '请马上测试。'), raw('d', 2, '临时目录不用了，忽略。')])
  const S = [{ ...entries[0], rawText: '必须完整出现', effective: { ...entries[0].auto, grade: 'S' } }]
  const A = [{ ...entries[1], rawText: '请马上测试。', effective: { ...entries[1].auto, grade: 'A' } }]
  const D = [{ ...entries[2], rawText: '临时目录不用了，忽略。', effective: { ...entries[2].auto, grade: 'D' } }]
  const rewritten = checkCardIntegrity({ text: '### S#0\n必须完整出…（被错误改写）\n### A#1', S, A, D, budgetTokens: 1000 })
  assert.equal(rewritten.ok, false)
  assert.deepEqual(rewritten.missingS, ['s'])
  assert.equal(rewritten.checks.sVerbatim, false)
  const leaked = checkCardIntegrity({ text: '### S#0\n必须完整出现\n### A#1\n### D#2\n临时目录不用了，忽略。', S, A, D, budgetTokens: 1000 })
  assert.deepEqual(leaked.forbiddenD, ['d']); assert.equal(leaked.checks.dExcluded, false)
  assert.equal(new IntegrityError('x').name, 'IntegrityError')
})

test('rollback restoration card transcribes all non-system active roles and states side-effect boundary', () => {
  const payload = {
    createdAtIso: '2026-12-25T00:00:00.000Z',
    activeMessages: [
      { role: 'system', content: [{ type: 'text', text: 'CURRENT SYSTEM SHOULD NOT BE COPIED' }] },
      { role: 'user', id: 'u1', content: [{ type: 'text', text: '必须保留用户原话：不要删除。' }] },
      { role: 'assistant', id: 'a1', content: [{ type: 'text', text: '收到，我会保留。' }, { type: 'tool-call', id: 't1', name: 'read', arguments: '{"path":"x"}' }] },
      { role: 'tool', source: { kind: 'tool', callId: 't1' }, content: [{ type: 'text', text: 'file body' }] },
      { role: 'user', id: 'u2', content: [{ type: 'image', attachment: { attachmentId: 'img', mediaType: 'image/png', bytes: 42, width: 10, height: 10, name: 'x.png' } }] },
    ],
  }
  const meta = { id: 'snap-1', sessionId: 'session-unit-rollback', sequence: 3, createdAt: 1, sha256: 'a'.repeat(64) }
  const text = buildRollbackCard({ meta, payload })
  assert.match(text, /原地回退恢复卡 v1/)
  assert.match(text, /role=user · id=u1[\s\S]*不要删除/)
  assert.match(text, /role=assistant · id=a1[\s\S]*\[工具调用 read id=t1\]/)
  assert.match(text, /role=tool[\s\S]*file body/)
  assert.match(text, /\[图片附件：x\.png，42 bytes\]/)
  assert.ok(!text.includes('CURRENT SYSTEM SHOULD NOT BE COPIED'))
  assert.match(text, /外部副作用不会撤销/)
  assert.match(text, /不声称恢复为原生多条/)
  assert.ok(text.length > 100)
})
