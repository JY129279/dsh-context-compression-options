#!/usr/bin/env node
/**
 * Isolated real-browser acceptance driver for 上下文压缩选项.
 * Usage: node scripts/verify-e2e.mjs http://127.0.0.1:54831/?token=... <fixture-session-id> <fixture-message-map.json> [--rollback-session-id ID]
 * This script only controls the temporary DSH_HOME and fake local provider created by the operator.
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const [url, sid, mapFile, ...extra] = process.argv.slice(2)
if (!url || !sid || !mapFile) { console.error('usage: verify-e2e.mjs URL SID MESSAGE_MAP_JSON [--rollback-session-id ID --rollback-map FILE]'); process.exit(2) }
const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'))
const idList = map.messageIds.map(x => typeof x === 'string' ? x : x.id)
const rollbackSid = extra && extra[0] === '--rollback-session-id' ? extra[1] : null
const rollbackMap = extra && extra[0] === '--rollback-session-id' ? JSON.parse(fs.readFileSync(extra[2], 'utf8')) : null
const shots = path.resolve('screenshots'); fs.mkdirSync(shots, { recursive: true })
const outDir = path.resolve('.verify'); fs.mkdirSync(outDir, { recursive: true })
const executablePath = process.env.CCO_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const report = { startedAt: new Date().toISOString(), sessionId: sid, checks: {}, screenshots: [], uiLogs: [] }
const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-first-run'] })
const context = await browser.newContext({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1, locale: 'zh-CN' })
const page = await context.newPage()
const uiLogs = []
page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('favicon')) uiLogs.push(`${m.type()}: ${m.text().slice(0, 500)}`) })
page.on('pageerror', e => uiLogs.push(`PAGEERROR: ${e.message.slice(0, 600)}`))
const shot = async (name) => { const file = path.join(shots, name); await page.screenshot({ path: file }); report.screenshots.push(`screenshots/${name}`) }
const api = async (suffix, options = {}) => page.evaluate(async ({ suffix, options }) => {
  const r = await fetch('/api/context-compression-options' + suffix, { method: options.method || 'GET', headers: options.body ? { 'content-type': 'application/json' } : undefined, body: options.body ? JSON.stringify(options.body) : undefined, cache: 'no-store' })
  return { status: r.status, body: await r.json() }
}, { suffix, options })
const waitFor = async (fn, timeout = 20000, label = 'condition') => { const end = Date.now() + timeout; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last } catch (e) { last = e } await page.waitForTimeout(200) } throw new Error(`timeout waiting for ${label}: ${String(last)}`) }

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(2400)
  for (const label of ['继续', '跳过']) { const b = page.getByRole('button', { name: label }); if (await b.count()) { await b.first().click(); await page.waitForTimeout(350) } }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(900)
  // Hide one-time host coachmark if present (not part of the plugin).
  const tip = page.getByText('开始对话前可以切换模式', { exact: false })
  if (await tip.count()) { try { await page.keyboard.press('Escape'); await page.waitForTimeout(300) } catch {} }
  const row = page.locator(`[data-row-key="session:${sid}"]`)
  await row.waitFor({ state: 'visible', timeout: 15000 })
  await row.click()
  await page.waitForTimeout(2400)
  const tabs = await page.locator('[data-conversation-tabs] [role="tab"]').allTextContents()
  assert.ok(tabs.includes('上下文压缩选项'), `top session tab row missing plugin: ${tabs}`)
  report.checks.tabTitle = tabs
  await page.getByRole('tab', { name: '上下文压缩选项' }).click()
  await page.locator('.cco-root').waitFor({ state: 'visible', timeout: 12000 })
  await waitFor(async () => (await page.locator('.cco-row').count()) === map.messageIds.length, 12000, 'all leaderboard rows')
  await page.waitForTimeout(500)
  // Dismiss host mode coachmark by clicking its close sibling if it remains.
  const tip2 = page.getByText('开始对话前可以切换模式', { exact: false })
  if (await tip2.count()) { try { await tip2.locator('xpath=ancestor::*[.//button][1]').locator('button').first().click({ timeout: 2000 }) } catch {} }

  const metrics = await page.evaluate(() => {
    const root = document.querySelector('.cco-root')
    const rows = [...document.querySelectorAll('.cco-row')]
    return {
      viewport: [innerWidth, innerHeight], root: { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth },
      rows: rows.map(r => { const p = r.querySelector('.cco-row-preview'); const cs = getComputedStyle(p); const sel = r.querySelector('.cco-row-controls select'); const loc = r.querySelector('.cco-row-controls button[aria-label]'); const rb = r.getBoundingClientRect(), sb = sel.getBoundingClientRect(), lb = loc.getBoundingClientRect(); return { seq: Number(r.dataset.ccoSeq), clamp: cs.webkitLineClamp, overflow: cs.overflow, lineHeight: parseFloat(cs.lineHeight), clientHeight: p.clientHeight, scrollHeight: p.scrollHeight, selectVisible: sb.width > 0 && sb.left >= rb.left - 1 && sb.right <= rb.right + 1 && sb.right <= innerWidth, locateVisible: lb.width > 0 && lb.left >= rb.left - 1 && lb.right <= rb.right + 1 && lb.right <= innerWidth, meta: r.querySelector('.cco-row-meta').innerText.replace(/\n+/g, ' ') } }),
    }
  })
  report.checks.boardMetrics = metrics
  assert.equal(metrics.rows.length, map.messageIds.length)
  assert.ok(metrics.root.scrollWidth <= metrics.root.clientWidth + 1, 'plugin page has no horizontal overflow')
  for (const r of metrics.rows) { assert.equal(r.clamp, '2'); assert.equal(r.overflow, 'hidden'); assert.ok(r.clientHeight <= r.lineHeight * 2 + 1.5); assert.equal(r.selectVisible, true); assert.equal(r.locateVisible, true) }
  const longRow = metrics.rows[1]
  assert.ok(longRow.scrollHeight > longRow.clientHeight * 3, 'long code/link row actually overflowed and was clamped to two lines')
  const countsText = await page.locator('.cco-toolbar .cco-chips').innerText()
  report.checks.autoCounts = countsText.replace(/\n+/g, ' ')
  for (const token of ['S 4', 'A 4', 'B 3', 'C 1', 'D 1']) assert.ok(report.checks.autoCounts.includes(token), `expected auto count ${token}, got ${report.checks.autoCounts}`)
  const board = (await api(`/board?sessionId=${sid}`)).body.board
  assert.ok(!JSON.stringify(board).includes('sk-0123456789abcdefghijklmnop'), 'secret-shaped value never appears in live leaderboard API')
  assert.equal(board.rows[9].sensitive, true)
  assert.equal(board.rows[6].auto.historical, true)
  assert.equal(board.rows[6].auto.supersededBy.value, '9090')
  report.checks.userInputsOnly = board.rows.length
  report.checks.supersededOldDecision = { seq: board.rows[6].seq, historical: board.rows[6].auto.historical, supersededBy: board.rows[6].auto.supersededBy.value }
  await shot('01-priority-board.png')

  // Expand long row, inspect full original and automatic reasons.
  const longSeq = 8, longId = idList[1]
  await page.locator(`[data-cco-row="${longId}"] .cco-row-main`).click()
  await page.locator(`[data-cco-row="${longId}"] .cco-expanded`).waitFor({ timeout: 5000 })
  const expanded = page.locator(`[data-cco-row="${longId}"] .cco-expanded`)
  const expandedText = await expanded.innerText()
  assert.ok(expandedText.includes('完整原文（已脱敏显示）'))
  assert.ok(expandedText.includes('背景资料/样本/报告/参考材料'))
  assert.ok(expandedText.includes('veryLongIdentifier'.repeat(10)))
  assert.ok(await expanded.locator('textarea').count() === 1)
  assert.ok(expandedText.includes('只影响下一次压缩重建'))
  await page.waitForTimeout(500)
  await shot('02-row-expanded.png')

  // Manual override auto-D row to S, optional note auto-saves with timestamp; then verify API + UI.
  const discardId = idList[8]
  const discardRow = page.locator(`[data-cco-row="${discardId}"]`)
  await discardRow.locator('.cco-row-main').click()
  await discardRow.locator('.cco-expanded').waitFor({ timeout: 5000 })
  let r = await api('/annotation', { method: 'POST', body: { sessionId: sid, id: discardId, patch: { grade: 'S' } } })
  assert.equal(r.status, 200); assert.equal(r.body.annotation.grade, 'S'); assert.ok(r.body.annotation.updatedAt)
  // UI polls board; also the expanded select can trigger the same API. Use the visible select to exercise UI path.
  await discardRow.locator('.cco-expanded select').first().selectOption('D')
  await waitFor(async () => (await api(`/board?sessionId=${sid}`)).body.board.rows.find(x => x.id === discardId).effective.grade === 'D', 8000, 'manual grade save from UI')
  await discardRow.locator('.cco-expanded select').first().selectOption('S')
  const note = '用户手额：这条临时信息是唯一线索，下一次重建必须原文保留。'
  await discardRow.locator('.cco-expanded textarea').fill(note)
  await page.waitForTimeout(900)
  // Blur commits immediately if the debounce has not fired yet.
  await discardRow.locator('.cco-expanded textarea').press('Control+Enter').catch(() => {})
  await discardRow.locator('.cco-row-main').click().catch(() => {})
  const annotated = await waitFor(async () => { const rr = (await api(`/board?sessionId=${sid}`)).body.board.rows.find(x => x.id === discardId); return rr.effective.source === 'manual' && rr.effective.grade === 'S' && rr.effective.note === note ? rr : null }, 8000, 'manual note auto save')
  assert.equal(annotated.auto.grade, 'D'); assert.equal(annotated.effective.grade, 'S'); assert.equal(annotated.effective.source, 'manual'); assert.ok(annotated.effective.updatedAt)
  // Keep expanded and scroll it into view for screenshot.
  if (!(await discardRow.locator('.cco-expanded').count())) await discardRow.locator('.cco-row-main').click()
  await discardRow.scrollIntoViewIfNeeded(); await page.waitForTimeout(500)
  await shot('03-manual-override.png')
  report.checks.manualOverride = { auto: annotated.auto.grade, effective: annotated.effective.grade, source: annotated.effective.source, updatedAt: annotated.effective.updatedAt, noteSaved: true }

  // Locate an earlier input: switches to Chat, loads history, highlights exact stable node, shows explicit return entry.
  const targetIndex = 11, targetId = idList[targetIndex]
  const locateRow = page.locator(`[data-cco-row="${targetId}"]`)
  await locateRow.scrollIntoViewIfNeeded()
  await locateRow.locator('button[aria-label="定位该输入并转跳到该轮对话"]').click()
  const highlighted = await waitFor(async () => await page.locator('[data-chat-node-key][data-cco-locate-highlight="on"]').count() > 0, 12000, 'exact message highlight')
  const locInfo = await page.evaluate(({ id }) => { const el = document.querySelector('[data-chat-node-key][data-cco-locate-highlight="on"]'); return { key: el?.getAttribute('data-chat-node-key'), text: el?.innerText.slice(0, 140), overlay: document.querySelector('.cco-locator')?.innerText, inViewport: el ? (() => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })() : false } }, { id: targetId })
  assert.equal(locInfo.key, `13:input-message${targetId}`, 'located by stable message context key, not by text matching')
  assert.ok(locInfo.text.includes('现在进度如何'))
  assert.ok(locInfo.overlay.includes('返回重要等级榜'))
  assert.ok(locInfo.inViewport)
  report.checks.locate = { highlighted, key: locInfo.key, overlay: locInfo.overlay.replace(/\n+/g, ' '), inViewport: locInfo.inViewport }
  await shot('04-locate-highlight.png')
  await page.getByRole('button', { name: '返回重要等级榜' }).click()
  await page.locator('.cco-root').waitFor({ state: 'visible', timeout: 6000 })
  await waitFor(async () => await page.locator('.cco-expanded').count() >= 1, 6000, 'expanded state preserved')
  assert.equal(await page.locator('.cco-subtab.active').innerText().then(t => t.includes('重要等级榜')), true)
  assert.ok(await page.locator(`[data-cco-row="${discardId}"] .cco-expanded`).count() === 1, 'expanded row state survives locate round trip')
  report.checks.returnPreservesBoardState = true

  // Real /compact through the DSH composer. The root command is mounted from our bundle; its backend is our engine.
  await page.getByRole('tab', { name: '对话', exact: true }).click()
  await page.waitForTimeout(1000)
  const editor = page.locator('[contenteditable="true"]').first()
  await editor.waitFor({ state: 'visible', timeout: 8000 })
  await editor.click()
  await page.keyboard.type('/compact', { delay: 35 })
  await page.waitForTimeout(500)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(700)
  // If the slash menu only completed the command, a second Enter submits the command line.
  let status = null
  for (let i = 0; i < 2 && !status; i++) { status = (await api(`/board?sessionId=${sid}`)).body.board.lastEngine; if (!status) { await page.keyboard.press('Enter'); await page.waitForTimeout(900); status = (await api(`/board?sessionId=${sid}`)).body.board.lastEngine } }
  const finalStatus = await waitFor(async () => { const le = (await api(`/board?sessionId=${sid}`)).body.board.lastEngine; return le && le.status === 'committed' ? le : null }, 17000, 'real /compact commit')
  report.checks.compaction = finalStatus
  const afterBoard = (await api(`/board?sessionId=${sid}`)).body.board
  assert.equal(afterBoard.rows.length, map.messageIds.length, 'all raw user inputs remain on leaderboard after compaction')
  assert.ok(afterBoard.rows.every(r => r.activeForRebuild && r.contextStatus === 'compacted'), 'old raw user messages hidden from active surface but still indexed')
  const snaps = (await api(`/snapshots?sessionId=${sid}`)).body.snapshots
  assert.equal(snaps.length, 1); assert.equal(snaps[0].outcome, 'committed'); assert.equal(snaps[0].rollbackAvailable, false, 'snapshot with redacted secret-like value is honestly read-only')
  report.checks.snapshotAfterCompact = { id: snaps[0].id, sequence: snaps[0].sequence, sizeBytes: snaps[0].sizeBytes, sha256: snaps[0].sha256, redacted: snaps[0].redacted, rollbackAvailable: snaps[0].rollbackAvailable, outcome: snaps[0].outcome }
  // Switch to plugin and capture updated board + archive.
  await page.getByRole('tab', { name: '上下文压缩选项' }).click()
  await page.locator('.cco-root').waitFor({ state: 'visible' }); await page.waitForTimeout(1100)
  const locatorOverlay = await page.locator('.cco-locator').count()
  report.checks.locatorOverlayAfterReturn = locatorOverlay
  await shot('05-after-compaction-board.png')
  await page.getByRole('tab', { name: '压缩前存档' }).click()
  await page.locator(`[data-cco-snapshot="${snaps[0].id}"]`).waitFor({ state: 'visible', timeout: 5000 })
  const archiveText = await page.locator(`[data-cco-snapshot="${snaps[0].id}"]`).innerText()
  for (const part of ['#1 · snap-', '校验通过', '含脱敏 · 只读', '仅只读（不可回退）', 'SHA-256', '只读查看原文', '下载原件', '延期 7 天']) assert.ok(archiveText.includes(part), `archive card missing ${part}: ${archiveText.slice(0, 500)}`)
  const rollbackBtn = page.locator(`[data-cco-snapshot="${snaps[0].id}"] button`).filter({ hasText: '原地回退' })
  assert.equal(await rollbackBtn.isDisabled(), true, 'redacted snapshot must not offer rollback')
  await page.waitForTimeout(400)
  await shot('06-archive-redacted-readonly.png')
  await page.locator(`[data-cco-snapshot="${snaps[0].id}"] button`).filter({ hasText: '只读查看原文' }).click()
  await page.locator('.cco-modal.wide').waitFor({ state: 'visible' })
  const viewer = await page.locator('.cco-modal.wide .cco-full-json').innerText()
  assert.ok(viewer.includes('context-compression-options/snapshot/v1'))
  assert.ok(viewer.includes('你必须保留 E:\\\\Work\\\\dsh-generic-workflow') || viewer.includes('你必须保留 E:\\Work\\dsh-generic-workflow'))
  assert.ok(!viewer.includes('sk-0123456789abcdefghijklmnop'), 'snapshot original viewer is redacted')
  assert.ok(viewer.includes('[REDACTED:credential]'))
  report.checks.snapshotReadOnlyViewer = { containsRedactedMarker: true, noRawSecret: true }
  await page.waitForTimeout(300)
  await shot('07-snapshot-readonly-viewer.png')
  await page.locator('.cco-modal.wide').getByRole('button', { name: '关闭' }).click()

  // Send a real follow-up. DSH must call our isolated fake provider; capture the actual outgoing request.
  await page.getByRole('tab', { name: '对话', exact: true }).click()
  await page.waitForTimeout(900)
  const editor2 = page.locator('[contenteditable="true"]').first()
  await editor2.click()
  await page.keyboard.type('请确认下一步并继续。', { delay: 20 })
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  // Some composer builds require a second Enter after choosing a slash suggestion only; plain text sends immediately.
  const capturedPath = path.resolve('.verify/captured-llm-requests.jsonl')
  const captures = await waitFor(async () => { if (!fs.existsSync(capturedPath)) return null; const lines = fs.readFileSync(capturedPath, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); return lines.length ? lines : null }, 20000, 'captured actual provider request')
  fs.writeFileSync(path.resolve('.verify/captured-llm-request.pretty.json'), JSON.stringify(captures[0], null, 2))
  const body = captures[0].body
  fs.writeFileSync(path.resolve('.verify/captured-messages-text.txt'), (body.messages || []).map((m, i) => `--- message ${i} role=${m.role} ---\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content, null, 2)}`).join('\n\n'))
  const sections = (body.messages || []).map(m => typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.map(b => b.text || '').join('') : ''))
  const joined = sections.join('\n')
  assert.ok(joined.includes('上下文保留优先级重建卡 v1'), 'actual outgoing model request contains our rebuilt checkpoint')
  assert.ok(joined.includes('你必须保留 E:\\Work\\dsh-generic-workflow'), 'S original is verbatim in actual provider request')
  assert.ok(joined.includes('用户手额：这条临时信息是唯一线索'), 'manual note influences next rebuild')
  assert.ok(joined.includes('临时目录里的旧截图和试错方案不用了，忽略这条。'), 'manual S promotes original verbatim')
  assert.ok(joined.includes('好的，继续整理并保留原始记录。'), 'recent raw tail is carried as the untouched native assistant message')
  assert.ok(!joined.includes('sk-0123456789abcdefghijklmnop'), 'secret-shaped value is not sent in cleared/redacted rebuilt content')
  assert.ok(!joined.includes('## D｜不保留\n1 条'), 'card D text is only in log, not provider request?')
  const userIdx = (body.messages || []).map((m, i) => ({ i, role: m.role, s: sections[i] })).filter(x => x.role === 'user' && x.s.includes('上下文保留优先级重建卡 v1'))
  assert.equal(userIdx.length, 1, 'exactly one rebuilt checkpoint user message')
  assert.ok(body.messages.some(m => m.role === 'assistant' && sections[(body.messages || []).indexOf(m)]?.includes('好的，继续整理并保留原始记录')), 'retained raw assistant tail remains a native assistant message after checkpoint')
  report.checks.actualProviderRequest = { url: captures[0].url, messageCount: body.messages.length, roles: body.messages.map(m => m.role), model: body.model, stream: body.stream, checkpointIndex: userIdx[0].i, containsVerbatimS: true, containsManualNote: true, containsRecentTail: true, rawSecretAbsent: true, capturedFile: '.verify/captured-llm-request.pretty.json' }

  // Wait for local stub reply to render; real next request/answer round trip completed.
  await waitFor(async () => (await page.locator('body').innerText()).includes('LOCAL_STUB_OK'), 12000, 'fake provider reply visible')
  report.checks.actualRoundTrip = { replyRendered: true }
  await page.waitForTimeout(500)
  await shot('08-next-model-request-roundtrip.png')

  if (rollbackSid && rollbackMap) {
    // Clean-session in-place rollback using a recoverable plugin snapshot.
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1900)
    await page.keyboard.press('Escape'); await page.waitForTimeout(500)
    const rr = page.locator(`[data-row-key="session:${rollbackSid}"]`); await rr.waitFor({ state: 'visible', timeout: 12000 }); await rr.click(); await page.waitForTimeout(1600)
    await page.getByRole('tab', { name: '上下文压缩选项' }).click(); await page.locator('.cco-root').waitFor({ state: 'visible' })
    await waitFor(async () => (await page.locator('.cco-row').count()) === rollbackMap.messageIds.length, 10000, 'clean session rows')
    await page.getByRole('tab', { name: '对话', exact: true }).click(); await page.waitForTimeout(800)
    const ed = page.locator('[contenteditable="true"]').first(); await ed.click(); await page.keyboard.type('/compact', { delay: 35 }); await page.waitForTimeout(400); await page.keyboard.press('Enter'); await page.waitForTimeout(800)
    const st = await waitFor(async () => { const le = (await api(`/board?sessionId=${rollbackSid}`)).body.board.lastEngine; return le && le.status === 'committed' ? le : null }, 17000, 'clean session compact commit')
    const s1 = (await api(`/snapshots?sessionId=${rollbackSid}`)).body.snapshots
    assert.equal(s1.length, 1); assert.equal(s1[0].rollbackAvailable, true); assert.equal(s1[0].redacted, false)
    // Append a post-snapshot input through the real UI composer (provider stub will answer it).
    const ed2 = page.locator('[contenteditable="true"]').first(); await ed2.click(); await page.keyboard.type('回退之后的输入不应再进入模型：这是压缩后的新指令。', { delay: 12 }); await page.keyboard.press('Enter')
    await waitFor(async () => (await page.locator('body').innerText()).includes('LOCAL_STUB_OK'), 15000, 'post-snapshot reply')
    await page.waitForTimeout(600)
    // Plugin page reflect new input; archive list still one pre-compaction snapshot.
    await page.getByRole('tab', { name: '上下文压缩选项' }).click(); await page.locator('.cco-root').waitFor({ state: 'visible' }); await page.waitForTimeout(700)
    await page.getByRole('tab', { name: '压缩前存档' }).click(); await page.locator(`[data-cco-snapshot="${s1[0].id}"]`).waitFor({ state: 'visible' })
    const rb = page.locator(`[data-cco-snapshot="${s1[0].id}"] button`).filter({ hasText: '原地回退' }); assert.equal(await rb.isDisabled(), false)
    await shot('09-rollback-archive.png')
    await rb.click(); await page.locator('.cco-modal [role="dialog"]').or(page.locator('.cco-modal')).first().waitFor({ state: 'visible' }); await page.waitForTimeout(300)
    const modal = await page.locator('.cco-modal').innerText()
    assert.ok(modal.includes('确认原地回退')); assert.ok(modal.includes('外部副作用')); assert.ok(modal.includes('不会撤销')); assert.ok(modal.includes('先冻结当前状态为独立安全副本')); assert.ok(modal.includes('用户输入')); assert.ok(modal.includes('助手回复'))
    report.checks.rollbackWarningModal = modal.replace(/\n+/g, ' ').slice(0, 800)
    await shot('10-rollback-confirmation.png')
    await page.locator('.cco-modal').getByRole('button', { name: /确认回退/ }).click()
    await waitFor(async () => { const ss = (await api(`/snapshots?sessionId=${rollbackSid}`)).body.snapshots; return ss.some(x => x.kind === 'safety-rollback' && x.outcome === 'safety-copy') }, 15000, 'rollback and safety copy')
    const after = (await api(`/board?sessionId=${rollbackSid}`)).body.board
    assert.equal(after.rows.length, rollbackMap.messageIds.length + 1, 'removed raw input still listed')
    assert.equal(after.rows.at(-1).contextStatus, 'rolled-back'); assert.equal(after.rows.at(-1).activeForRebuild, false)
    assert.equal(after.lastEngine.status, 'rolled-back')
    const ss = (await api(`/snapshots?sessionId=${rollbackSid}`)).body.snapshots
    assert.equal(ss.length, 2); assert.ok(ss.some(x => x.kind === 'pre-auto-compaction' || x.kind === 'pre-manual-compaction'))
    const safety = ss.find(x => x.kind === 'safety-rollback'); assert.equal(safety.rollbackAvailable, true)
    // Raw log still exists; inspect via new persisted file in isolated home for integrity and model-visible checkpoint.
    const sessionFile = path.resolve('.verify/home/sessions/--C-Users-Administrator-Documents-deepseek-harness-default-workspace--', rollbackSid, 'session.v4.jsonl.zstd')
    report.checks.rollback = { sessionId: rollbackSid, sameSession: true, snapshotId: s1[0].id, safetySnapshotId: safety.id, postInputStatus: after.rows.at(-1).contextStatus, rawSessionFile: sessionFile, engine: after.lastEngine }
    await page.locator('.cco-root').waitFor({ state: 'visible' }); await page.waitForTimeout(1000); await shot('11-after-rollback.png')
  }
  report.finishedAt = new Date().toISOString(); report.uiLogs = uiLogs
  fs.writeFileSync(path.join(outDir, 'ui-e2e-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ ok: true, checks: Object.keys(report.checks), screenshots: report.screenshots, uiLogs }, null, 2))
} catch (error) {
  report.error = String(error?.stack || error); report.uiLogs = uiLogs; report.finishedAt = new Date().toISOString()
  try { await shot('99-failure.png') } catch {}
  fs.writeFileSync(path.join(outDir, 'ui-e2e-report.json'), JSON.stringify(report, null, 2))
  console.error(error?.stack || error); console.error('UI LOGS', uiLogs.slice(-15)); process.exitCode = 1
} finally { await browser.close() }
