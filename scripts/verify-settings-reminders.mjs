#!/usr/bin/env node
/** Real isolated DSH UI verification for plugin settings path migration and merged expiry reminders. Usage: node scripts/verify-settings-reminders.mjs URL */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const url = process.argv[2]
if (!url) { console.error('missing URL'); process.exit(2) }
const verify = path.resolve('.verify'), home = path.join(verify, 'home')
const shots = path.resolve('screenshots')
const report = { startedAt: new Date().toISOString(), checks: {}, screenshots: [] }
const browser = await chromium.launch({ headless: true, executablePath: process.env.CCO_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' })
const ctx = await browser.newContext({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1, locale: 'zh-CN' })
const page = await ctx.newPage()
const logs = []
page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('favicon')) logs.push(m.text().slice(0, 500)) })
page.on('pageerror', e => logs.push('PAGEERROR ' + e.message))
const shot = async n => { await page.screenshot({ path: path.join(shots, n) }); report.screenshots.push('screenshots/' + n) }
const api = async (suffix, options = {}) => page.evaluate(async ({ suffix, options }) => { const r = await fetch('/api/context-compression-options' + suffix, { method: options.method || 'GET', headers: options.body ? { 'content-type': 'application/json' } : undefined, body: options.body ? JSON.stringify(options.body) : undefined, cache: 'no-store' }); return { status: r.status, body: await r.json() } }, { suffix, options })
const waitFor = async (fn, timeout = 20000, label = 'condition') => { const end = Date.now() + timeout; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last } catch (e) { last = e } await page.waitForTimeout(200) } throw new Error(`timeout ${label}: ${last}`) }
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); await page.waitForTimeout(2000); await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  const beforeSettings = (await api('/settings')).body.settings
  const beforeSnaps = (await api('/snapshots')).body.snapshots
  assert.ok(beforeSnaps.length >= 3, 'expected real snapshots from E2E'); assert.ok(beforeSnaps.every(s => s.verification === 'ok'))
  report.checks.initial = { directory: beforeSettings.snapshotDirectory, writable: beforeSettings.writable, snapshotIds: beforeSnaps.map(s => s.id) }
  await page.getByRole('button', { name: '插件', exact: true }).click(); await page.waitForTimeout(1400)
  await page.getByText('上下文压缩选项', { exact: true }).first().click(); await page.locator('.cco-settings').waitFor({ state: 'visible', timeout: 6000 })
  assert.ok((await page.locator('.cco-settings').innerText()).includes(beforeSettings.snapshotDirectory))
  // Invalid path: existing file, not a directory. UI must show failure and keep persisted settings.
  const bad = path.join(verify, 'not-a-directory.txt'); fs.writeFileSync(bad, 'not a directory')
  await page.locator('#cco-set-path').fill(bad); await page.locator('#cco-set-mode').selectOption('migrate'); await page.getByRole('button', { name: '验证并保存设置' }).click()
  const err = page.locator('.cco-settings .cco-banner.error'); await err.waitFor({ state: 'visible', timeout: 6000 })
  const errText = await err.innerText(); assert.ok(errText.includes('保留原设置'))
  const afterBad = (await api('/settings')).body.settings; assert.equal(afterBad.snapshotDirectory, beforeSettings.snapshotDirectory)
  const snapsAfterBad = (await api('/snapshots')).body.snapshots; assert.deepEqual(snapsAfterBad.map(s => s.path).sort(), beforeSnaps.map(s => s.path).sort())
  report.checks.invalidPath = { message: errText.replace(/\n+/g, ' '), directoryUnchanged: true, refsUnchanged: true }
  await page.waitForTimeout(250); await shot('13-settings-invalid-path.png')
  // Valid path: verified copy migration, references updated, old copies retained.
  const newDir = path.join(verify, 'relocated-snapshots'); if (fs.existsSync(newDir)) fs.rmSync(newDir, { recursive: true, force: true })
  await page.locator('#cco-set-path').fill(newDir); await page.locator('#cco-set-mode').selectOption('migrate'); await page.locator('#cco-set-days').fill('9'); await page.locator('#cco-set-hours').fill('12'); await page.getByRole('button', { name: '验证并保存设置' }).click()
  const ok = page.locator('.cco-settings .cco-banner.ok'); await ok.waitFor({ state: 'visible', timeout: 10000 }); const okText = await ok.innerText(); assert.ok(okText.includes('旧目录副本') || okText.includes('已复制并校验'))
  const saved = (await api('/settings')).body.settings; const realNew = fs.realpathSync.native(newDir); assert.equal(saved.snapshotDirectory, realNew); assert.equal(saved.writable, true); assert.equal(saved.defaultRetentionDays, 9); assert.equal(saved.reminderLeadHours, 12)
  const moved = (await api('/snapshots')).body.snapshots
  for (const old of beforeSnaps) { const now = moved.find(x => x.id === old.id); assert.ok(now); assert.equal(now.path, path.join(realNew, `${old.id}.json`)); assert.equal(now.sha256, old.sha256); assert.equal(now.verification, 'ok'); assert.equal(fs.existsSync(old.path), true, 'old copy retained as backup') }
  report.checks.migrate = { message: okText.replace(/\n+/g, ' '), newDirectory: saved.snapshotDirectory, migrated: moved.length, oldCopiesRetained: true, defaultDays: saved.defaultRetentionDays, leadHours: saved.reminderLeadHours }
  await page.waitForTimeout(350); await shot('14-settings-migrated.png')
  // Time-travel only the isolated plugin index to exercise due/expired reminders. No production or user data touched.
  const indexFile = path.join(home, 'dsh-context-compression-options', 'index.json'); const idx = JSON.parse(fs.readFileSync(indexFile, 'utf8')); assert.ok(idx.snapshots.length >= 3)
  const now = Date.now(); const ids = idx.snapshots.map(s => s.id)
  idx.snapshots[0].expiresAt = now - 2 * 3600000; idx.snapshots[0].snoozedUntil = 0
  idx.snapshots[1].expiresAt = now - 3600000; idx.snapshots[1].snoozedUntil = 0
  idx.snapshots[2].expiresAt = now + 3600000; idx.snapshots[2].snoozedUntil = 0
  for (let i = 3; i < idx.snapshots.length; i++) idx.snapshots[i].expiresAt = now + 6 * 86400000
  fs.writeFileSync(indexFile, JSON.stringify(idx, null, 2)); report.checks.timeTravelFixture = { expired: ids.slice(0, 2), due: ids[2], note: 'only isolated .verify plugin index changed for UI reminder acceptance' }
  const notices = (await api('/notices')).body; assert.equal(notices.expired.length, 2); assert.equal(notices.due.length, 1)
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1600); await page.keyboard.press('Escape')
  const modal = page.getByRole('dialog', { name: '快照到期提醒' }); await modal.waitFor({ state: 'visible', timeout: 9000 })
  const modalText = await modal.innerText();
  for (const id of ids.slice(0, 3)) assert.ok(modalText.includes(id), `merged reminder missing ${id}`)
  assert.ok(modalText.includes('已到期（应用关闭期间错过的提醒也在这里列出）')); assert.ok(modalText.includes('即将到期')); assert.ok(modalText.includes('到期不会静默删除'))
  report.checks.reminderModal = { expiredIds: ids.slice(0, 2), dueIds: [ids[2]], textHead: modalText.replace(/\n+/g, ' ').slice(0, 600) }
  await page.waitForTimeout(300); await shot('15-expiry-reminders-merged.png')
  // Cleanup one explicit expired snapshot via UI; original session files and other snapshots must remain.
  const sessionDirsBefore = fs.readdirSync(path.join(home, 'sessions', '--C-Users-Administrator-Documents-deepseek-harness-default-workspace--')).sort()
  const expiredItem = modal.locator('.cco-notice-item').filter({ hasText: ids[0] }); await expiredItem.getByRole('button', { name: /清理副本/ }).click()
  await waitFor(async () => !(await page.locator('.cco-modal .cco-notice-item').allInnerTexts()).some(t => t.includes(ids[0])), 8000, 'expired copy cleaned from modal')
  assert.equal(fs.existsSync(moved.find(s => s.id === ids[0]).path), false); assert.equal(fs.existsSync(moved.find(s => s.id === ids[1]).path), true)
  assert.deepEqual(fs.readdirSync(path.join(home, 'sessions', '--C-Users-Administrator-Documents-deepseek-harness-default-workspace--')).sort(), sessionDirsBefore)
  report.checks.cleanupBoundary = { cleaned: ids[0], otherExpiredStillPresent: ids[1], originalSessionDirsUnchanged: true }
  // Extend the due item from the modal by default 7 days; it leaves the due list without viewing/rollback.
  const dueItem = modal.locator('.cco-notice-item').filter({ hasText: ids[2] }); await dueItem.getByRole('button', { name: /延期 7 天/ }).click()
  await waitFor(async () => { const ns = (await api('/notices')).body; return ns.expired.length === 1 && ns.due.length === 0 && ns.expired[0].id === ids[1] }, 8000, 'due item extended, second expired retained')
  const ext = (await api('/snapshots')).body.snapshots.find(s => s.id === ids[2]); assert.ok(ext.expiresAt > now + 6.9 * 86400000)
  report.checks.extendDue = { id: ids[2], oldExpiresAt: now + 3600000, newExpiresAt: ext.expiresAt, daysAddedFromExistingExpiry: 7 }
  // Extend the remaining expired entry. The batch action is offered only when more than one
  // expired item remains; after cleaning one of two, the per-item explicit action is used.
  const batch = modal.getByRole('button', { name: '到期项全部延期' })
  if (await batch.count()) await batch.click()
  else await modal.locator('.cco-notice-item').filter({ hasText: ids[1] }).getByRole('button', { name: /延期 7 天/ }).click()
  const finalNotices = await waitFor(async () => { const ns = (await api('/notices')).body; return ns.expired.length === 0 && ns.due.length === 0 ? ns : null }, 10000, 'expired items extended via batch UI')
  const finalSnaps = (await api('/snapshots')).body.snapshots; assert.equal(finalSnaps.length, beforeSnaps.length - 1)
  for (const s of finalSnaps) assert.equal(s.verification, 'ok')
  report.checks.afterExplicitActions = { remainingSnapshots: finalSnaps.map(s => s.id), noticeCount: finalNotices.count, originalsUntouched: true }
  await page.waitForTimeout(800); await shot('16-reminders-resolved.png')
  report.finishedAt = new Date().toISOString(); report.logs = logs; fs.writeFileSync(path.join(verify, 'settings-reminders-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ok: true, checks: Object.keys(report.checks), screenshots: report.screenshots, logs }, null, 2))
} catch (error) { report.error = String(error?.stack || error); report.logs = logs; try { await shot('97-settings-reminders-failure.png') } catch {} fs.writeFileSync(path.join(verify, 'settings-reminders-report.json'), JSON.stringify(report, null, 2)); console.error(error?.stack || error); console.error(logs.slice(-10)); process.exitCode = 1 } finally { await browser.close() }
