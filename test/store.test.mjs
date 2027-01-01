import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ContextStore } from '../src/store.js'
import { sha256 } from '../src/util.js'

const DAY = 86_400_000, HOUR = 3_600_000
function fixture(clockStart = Date.UTC(2026, 11, 25, 0, 0, 0)) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cco-store-test-'))
  const clock = { t: clockStart }
  const store = new ContextStore({ home, config: { defaultRetentionDays: 7, reminderLeadHours: 24 }, clock: () => clock.t })
  return { home, clock, store, cleanup: () => fs.rmSync(home, { recursive: true, force: true }) }
}
function freeze(store, { sessionId = 'session-store-test', kind = 'pre-compaction', text = '请保留 E:\\Work\\project，绝不能删除。', extra = {} } = {}) {
  return store.freezeSnapshot({ sessionId, kind, trigger: 'manual', compactionId: 'comp-test', events: [{ seq: 0, type: 'user/message' }, { seq: 1, type: 'assistant/message' }], activeMessages: [{ role: 'user', id: 'u1', content: [{ type: 'text', text }] }], seq: 2, replaceGeneration: 0, extra: { userEntries: [{ id: 'u1', seq: 0, time: store.now(), rawText: text, queued: false }], activeNodeSeqs: [0], ...extra } })
}

test('freeze writes an independent readable snapshot atomically with size, SHA-256, version and sequence', () => {
  const f = fixture()
  try {
    const one = freeze(f.store)
    const m = one.meta
    assert.match(m.id, /^snap-/); assert.equal(m.sequence, 1); assert.equal(m.schemaVersion, 1)
    assert.equal(m.kind, 'pre-compaction'); assert.equal(m.recoverable, true); assert.equal(m.outcome, 'frozen')
    assert.equal(m.path, path.join(f.store.root, 'snapshots', `${m.id}.json`))
    const bytes = fs.readFileSync(m.path)
    assert.equal(m.sizeBytes, bytes.length); assert.equal(m.sha256, sha256(bytes))
    assert.equal(one.payload.schema, 'context-compression-options/snapshot/v1')
    assert.equal(one.payload.sessionId, 'session-store-test'); assert.equal(one.payload.sequence, 1)
    assert.equal(one.payload.activeMessages[0].content[0].text, '请保留 E:\\Work\\project，绝不能删除。')
    assert.equal(one.payload.originalEventCount, 2)
    assert.equal(one.payload.expiresAt, f.clock.t + 7 * DAY)
    f.clock.t += 1000
    const two = freeze(f.store, { text: '第二份' }); assert.equal(two.meta.sequence, 2)
    const desc = f.store.readSnapshot(m.id)
    assert.equal(desc.verification, 'ok'); assert.equal(desc.snapshot.activeMessages[0].content[0].text, one.payload.activeMessages[0].content[0].text)
    assert.equal(fs.readFileSync(m.path).equals(bytes), true, 'viewing must not change frozen bytes')
  } finally { f.cleanup() }
})

test('checksum verification rejects tampered or missing snapshots and disables rollback', () => {
  const f = fixture()
  try {
    const { meta } = freeze(f.store)
    const raw = fs.readFileSync(meta.path); raw[raw.length - 12] ^= 1; fs.writeFileSync(meta.path, raw)
    const listed = f.store.listSnapshots('session-store-test')[0]
    assert.equal(listed.verification, 'tampered'); assert.equal(listed.rollbackAvailable, false); assert.match(listed.verificationError, /校验值/)
    assert.throws(() => f.store.readSnapshotFile(meta.id), e => e.code === 'SNAPSHOT_UNAVAILABLE')
    fs.unlinkSync(meta.path)
    assert.equal(f.store.listSnapshots('session-store-test')[0].verification, 'missing')
  } finally { f.cleanup() }
})

test('secret-shaped values are scrubbed from snapshot copies; such copies are honestly read-only', () => {
  const f = fixture()
  try {
    const secret = 'sk-0123456789abcdefghijklmnop'
    const { meta, payload } = freeze(f.store, { text: `api_key=${secret} 请保留此配置` })
    assert.equal(meta.redacted, true); assert.equal(meta.recoverable, false); assert.match(meta.rollbackBlockedReason, /脱敏/)
    const raw = fs.readFileSync(meta.path, 'utf8')
    assert.ok(!raw.includes(secret)); assert.match(raw, /REDACTED:credential/)
    assert.ok(!JSON.stringify(payload).includes(secret))
    assert.equal(f.store.listSnapshots()[0].rollbackAvailable, false)
  } finally { f.cleanup() }
})

test('expiry reminders: due before expiry, merged notices, snooze, expired next startup, extend from now, view never renews', () => {
  const f = fixture()
  try {
    const t0 = f.clock.t
    const a = freeze(f.store).meta
    f.clock.t = t0 + 2 * DAY
    const b = freeze(f.store, { sessionId: 'session-store-other' }).meta
    f.clock.t = t0 + 6 * DAY + 2 * HOUR // A: 22h before expiry; B: ~3d before
    let n = f.store.notices(); assert.equal(n.due.length, 1); assert.equal(n.due[0].id, a.id); assert.equal(n.expired.length, 0)
    const before = f.store.readSnapshot(a.id).expiresAt
    assert.equal(before, a.expiresAt, 'viewing never extends')
    f.store.snoozeSnapshot(a.id, 24)
    assert.equal(f.store.notices().due.length, 0, 'snoozed due item is hidden for 24h')
    assert.throws(() => f.store.extendSnapshot(a.id, 0), e => e.code === 'INVALID_EXTENSION')
    // App closed across expiry: next startup still returns expired, never deletes it.
    f.clock.t = a.expiresAt + 3 * HOUR
    n = f.store.notices(); assert.equal(n.expired.length, 1); assert.equal(n.expired[0].id, a.id); assert.equal(n.due.length, 0)
    assert.equal(fs.existsSync(a.path), true, 'expired snapshot is retained until explicit cleanup')
    assert.throws(() => f.store.snoozeSnapshot(a.id), e => e.code === 'ALREADY_EXPIRED')
    const ext = f.store.extendSnapshot(a.id, 3)
    assert.equal(ext.expiresAt, f.clock.t + 3 * DAY, 'expired item extends from now, not the stale expiry')
    n = f.store.notices(); assert.equal(n.expired.length, 0); assert.equal(n.count, 0)
    const later = f.store.extendSnapshot(a.id, 2)
    assert.equal(later.expiresAt, ext.expiresAt + 2 * DAY, 'before expiry extends from existing expiry')
    assert.equal(b.expiresAt, t0 + 2 * DAY + 7 * DAY, 'extending A does not touch B')
  } finally { f.cleanup() }
})

test('cleanup boundary deletes only the selected expired external copy and index entry', () => {
  const f = fixture()
  try {
    const t0 = f.clock.t
    const a = freeze(f.store).meta
    f.clock.t = t0 + 2 * DAY
    const b = freeze(f.store, { text: '第二份不要动' }).meta
    const originalLog = path.join(f.home, 'original-session.log'); fs.writeFileSync(originalLog, 'append-only original')
    f.clock.t = t0 + 8 * DAY
    const notices = f.store.notices(); assert.deepEqual(notices.expired.map(x => x.id), [a.id]); assert.equal(notices.expired.some(x => x.id === b.id), false)
    assert.throws(() => f.store.deleteSnapshot(b.id, { onlyIfExpired: true }), e => e.code === 'NOT_EXPIRED')
    fs.mkdirSync(path.dirname(b.path), { recursive: true }); assert.equal(fs.existsSync(b.path), true)
    const removed = f.store.deleteSnapshot(a.id, { onlyIfExpired: true })
    assert.equal(removed.originalSessionUntouched, true)
    assert.equal(fs.existsSync(a.path), false); assert.equal(fs.existsSync(b.path), true)
    assert.deepEqual(f.store.listSnapshots().map(x => x.id), [b.id]); assert.equal(fs.readFileSync(originalLog, 'utf8'), 'append-only original')
  } finally { f.cleanup() }
})

test('delete-all-past backups removes every indexed copy for the selected scope, including unexpired copies, and leaves session logs intact', () => {
  const f = fixture()
  try {
    const a = freeze(f.store).meta
    const b = freeze(f.store, { text: '第二份未到期' }).meta
    const c = freeze(f.store, { sessionId: 'session-other' }).meta
    const originalLog = path.join(f.home, 'original-session.log'); fs.writeFileSync(originalLog, 'append-only original')
    assert.throws(() => f.store.deleteSnapshots({ sessionId: 'session-store-test' }), e => e.code === 'CONFIRM_REQUIRED')
    assert.equal(fs.existsSync(a.path), true)

    const scoped = f.store.deleteSnapshots({ sessionId: 'session-store-test', confirm: true })
    assert.equal(scoped.complete, true)
    assert.equal(scoped.deletedCount, 2)
    assert.deepEqual(scoped.deletedIds.sort(), [a.id, b.id].sort())
    assert.equal(fs.existsSync(a.path), false)
    assert.equal(fs.existsSync(b.path), false)
    assert.equal(fs.existsSync(c.path), true, 'another conversation is untouched')
    assert.equal(f.store.listSnapshots('session-store-test').length, 0)
    assert.deepEqual(f.store.listSnapshots().map(x => x.id), [c.id])

    const all = f.store.deleteSnapshots({ confirm: true })
    assert.equal(all.scope, 'all')
    assert.equal(all.deletedCount, 1)
    assert.equal(fs.existsSync(c.path), false)
    assert.equal(f.store.listSnapshots().length, 0)
    assert.equal(fs.readFileSync(originalLog, 'utf8'), 'append-only original')
  } finally { f.cleanup() }
})

test('annotations save immediately, preserve timestamps/history, redact notes, and reset restores automatic', () => {
  const f = fixture()
  try {
    const id = 'message-123'
    const first = f.store.annotate('session-store-test', id, { grade: 'S', note: '负责人：我；token=supersecret123' })
    assert.equal(first.grade, 'S'); assert.equal(first.updatedAt, new Date(f.clock.t).toISOString()); assert.ok(!first.note.includes('supersecret123'))
    assert.equal(first.history.length, 1)
    f.clock.t += 5000
    const second = f.store.annotate('session-store-test', id, { note: '仅改备注，等级仍手动 S' })
    assert.equal(second.grade, 'S'); assert.equal(second.note, '仅改备注，等级仍手动 S'); assert.equal(second.history.length, 2); assert.notEqual(second.updatedAt, first.updatedAt)
    f.clock.t += 5000
    const reset = f.store.annotate('session-store-test', id, { resetAuto: true })
    assert.equal(reset.grade, null); assert.equal(reset.note, ''); assert.equal(reset.history.at(-1).action, 'reset-auto'); assert.equal(reset.updatedAt, new Date(f.clock.t).toISOString())
    assert.throws(() => f.store.annotate('session-store-test', id, { grade: 'Z' }), e => e.code === 'INVALID_GRADE')
    assert.throws(() => f.store.annotate('../escape', id, { grade: 'A' }), e => e.code === 'INVALID_SESSION_ID')
    const reread = new ContextStore({ home: f.home, clock: () => f.clock.t }).getAnnotation('session-store-test', id)
    assert.equal(reread.history.length, 3)
  } finally { f.cleanup() }
})

test('settings keep old refs intact, new snapshots use new directory; real directory probe required', () => {
  const f = fixture()
  try {
    const old = freeze(f.store).meta
    const newDir = path.join(f.home, 'relocated-snapshots')
    assert.throws(() => f.store.updateSettings({ snapshotDirectory: newDir }), e => e.code === 'DIRECTORY_MODE_REQUIRED')
    assert.throws(() => f.store.updateSettings({ snapshotDirectory: 'relative\\dir', directoryMode: 'keep' }), e => e.code === 'SNAPSHOT_DIR_INVALID')
    const file = path.join(f.home, 'not-a-dir.txt'); fs.writeFileSync(file, 'x')
    assert.throws(() => f.store.updateSettings({ snapshotDirectory: file, directoryMode: 'keep' }), e => e.code === 'SNAPSHOT_DIR_INVALID')
    assert.equal(f.store.getSettings().snapshotDirectory, f.store.defaultSnapshotDirectory, 'failed validation leaves old setting')
    const kept = f.store.updateSettings({ snapshotDirectory: newDir, directoryMode: 'keep', defaultRetentionDays: 9, reminderLeadHours: 12 })
    assert.equal(kept.mode, 'keep'); assert.equal(kept.settings.snapshotDirectory, fs.realpathSync.native(newDir)); assert.equal(kept.settings.writable, true)
    assert.equal(kept.settings.defaultRetentionDays, 9); assert.equal(kept.settings.reminderLeadHours, 12)
    assert.equal(f.store.readSnapshot(old.id).path, old.path, 'old absolute reference preserved')
    const second = freeze(f.store).meta
    assert.equal(path.dirname(second.path), fs.realpathSync.native(newDir))
    assert.equal(second.expiresAt, f.clock.t + 9 * DAY)
    const reloaded = new ContextStore({ home: f.home, config: { defaultRetentionDays: 7 }, clock: () => f.clock.t })
    assert.equal(reloaded.getSettings().snapshotDirectory, kept.settings.snapshotDirectory)
    assert.equal(reloaded.getSettings().defaultRetentionDays, 9)
  } finally { f.cleanup() }
})

test('migration verifies copies, updates refs atomically, keeps old backups, and rolls back on any failure', () => {
  const f = fixture()
  try {
    const a = freeze(f.store).meta
    const dir1 = path.join(f.home, 'snapshots-1')
    f.store.updateSettings({ snapshotDirectory: dir1, directoryMode: 'keep' })
    const b = freeze(f.store, { text: '第二份迁移' }).meta
    const dir2 = path.join(f.home, 'deep', 'snapshots-2')
    const migrated = f.store.updateSettings({ snapshotDirectory: dir2, directoryMode: 'migrate' })
    assert.equal(migrated.mode, 'migrate'); assert.equal(migrated.migratedCount, 2)
    const real2 = fs.realpathSync.native(dir2)
    for (const old of [a, b]) {
      const now = f.store.listSnapshots().find(x => x.id === old.id)
      assert.equal(now.path, path.join(real2, `${old.id}.json`)); assert.equal(now.sha256, old.sha256); assert.equal(now.migratedFrom, old.path)
      assert.equal(fs.existsSync(old.path), true, 'old copy retained as backup')
      assert.equal(sha256(fs.readFileSync(now.path)), old.sha256)
    }
    const c = freeze(f.store, { text: '迁移后的新快照' }).meta
    assert.equal(path.dirname(c.path), real2)
    // Tamper one snapshot, then attempt a migration to dir3: must fail, old setting + all refs unchanged, no orphan copy left.
    const target = f.store.listSnapshots().find(x => x.id === a.id).path
    const originalBytes = fs.readFileSync(target); const bad = Buffer.from(originalBytes); bad[bad.length - 5] ^= 1; fs.writeFileSync(target, bad)
    const dir3 = path.join(f.home, 'snapshots-3')
    assert.throws(() => f.store.updateSettings({ snapshotDirectory: dir3, directoryMode: 'migrate' }), e => e.code === 'SNAPSHOT_CHECKSUM_MISMATCH')
    assert.equal(f.store.getSettings().snapshotDirectory, real2)
    assert.deepEqual(f.store.listSnapshots().map(x => x.path).sort(), [path.join(real2, `${a.id}.json`), path.join(real2, `${b.id}.json`), path.join(real2, `${c.id}.json`)].sort())
    assert.equal(fs.existsSync(dir3), false, 'failed migration cleans copied files and never creates/leaves target copies')
    fs.writeFileSync(target, originalBytes)
    assert.equal(f.store.listSnapshots().find(x => x.id === a.id).verification, 'ok')
  } finally { f.cleanup() }
})
