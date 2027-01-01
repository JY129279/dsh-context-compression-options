import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { EventEmitter } from 'node:events'
import {
  HotUpdater, UPDATE_SCHEMA, compareVersions, inspectPackageTarball, isNewerVersion,
  parseChecksums, parseStableVersion,
} from '../src/updater.js'
import { PLUGIN_VERSION, sha256 } from '../src/util.js'

const NAME = 'dsh-context-compression-options'
// Updater fixtures must always be newer than the checked-in release, otherwise a version bump silently turns update tests into "already current" checks.
const [CURRENT_MAJOR, CURRENT_MINOR] = PLUGIN_VERSION.split('.').map(Number)
const NEXT_VERSION = `${CURRENT_MAJOR}.${CURRENT_MINOR + 1}.0`
const AFTER_NEXT_VERSION = `${CURRENT_MAJOR}.${CURRENT_MINOR + 2}.0`

function octal(value, width) { return `${value.toString(8).padStart(width - 1, '0')}\0` }
function tarHeader(name, size, type = '0') {
  const header = Buffer.alloc(512, 0)
  header.write(name, 0, 100, 'utf8')
  header.write(octal(type === '5' ? 0o755 : 0o644, 8), 100, 8, 'ascii')
  header.write(octal(0, 8), 108, 8, 'ascii')
  header.write(octal(0, 8), 116, 8, 'ascii')
  header.write(octal(size, 12), 124, 12, 'ascii')
  header.write(octal(1800000000, 12), 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header.write(type, 156, 1, 'ascii')
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return header
}

function makePackage({ version = NEXT_VERSION, name = NAME, files = {}, manifestPatch = {}, extraEntries = [] } = {}) {
  const manifest = { name, version, type: 'module', dsh: { bundle: { patch: ['./cordis.patch.yml'] }, client: { platform: 'web' } }, ...manifestPatch }
  const entries = [
    ['package/package.json', Buffer.from(JSON.stringify(manifest))],
    ['package/index.js', Buffer.from('export default class Test {}\n')],
    ['package/client.js', Buffer.from('window.__ModuleLoader__.load({id:"test"})\n')],
    ['package/cordis.patch.yml', Buffer.from('- insert: []\n')],
    ...Object.entries(files).map(([key, value]) => [`package/${key}`, Buffer.from(value)]),
    ...extraEntries,
  ]
  const parts = []
  for (const [entryName, data, type = '0'] of entries) {
    parts.push(tarHeader(entryName, data.length, type), data)
    const padding = (512 - data.length % 512) % 512
    if (padding) parts.push(Buffer.alloc(padding, 0))
  }
  parts.push(Buffer.alloc(1024, 0))
  return zlib.gzipSync(Buffer.concat(parts))
}

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cco-update-test-'))
  return { root, updatesDirectory: path.join(root, 'updates'), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

function releaseFixture(tgz, version = NEXT_VERSION, { digestOverride = null, urlOverride = null } = {}) {
  const assetName = `${NAME}-${version}.tgz`
  const hash = sha256(tgz)
  const assetUrl = `https://github.com/JY129279/dsh-context-compression-options/releases/download/v${version}/${assetName}`
  const sumsUrl = `https://github.com/JY129279/dsh-context-compression-options/releases/download/v${version}/SHA256SUMS.txt`
  const release = {
    tag_name: `v${version}`, draft: false, prerelease: false, html_url: `https://github.com/JY129279/dsh-context-compression-options/releases/tag/v${version}`,
    assets: [
      { name: assetName, size: tgz.length, digest: digestOverride ?? `sha256:${hash}`, browser_download_url: urlOverride ?? assetUrl },
      { name: 'SHA256SUMS.txt', size: 90, digest: `sha256:${sha256(`${hash}  ${assetName}\n${hash}  ${NAME}-latest.tgz\n`)}`, browser_download_url: sumsUrl },
    ],
  }
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (url === 'https://api.github.com/repos/JY129279/dsh-context-compression-options/releases/latest') return new Response(JSON.stringify(release), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url === sumsUrl) return new Response(`${hash}  ${assetName}\n${hash}  ${NAME}-latest.tgz\n`, { status: 200 })
    if (url === assetUrl) return new Response(tgz, { status: 200 })
    return new Response('not found', { status: 404 })
  }
  return { release, calls, fetchImpl, assetUrl, assetName, hash }
}

function updaterFor(ws, fetchImpl, options = {}) {
  return new HotUpdater({
    updatesDirectory: ws.updatesDirectory, currentVersion: PLUGIN_VERSION, enabled: true, autoInstall: false,
    initialDelayMs: 3_600_000, fetchImpl, ...options,
  })
}

function installedFixture(ws, version = PLUGIN_VERSION) {
  const profile = path.join(ws.root, 'profile')
  const root = path.join(profile, 'node_modules', NAME)
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: NAME, version }) + '\n')
  fs.writeFileSync(path.join(root, 'index.js'), 'OLD_INSTALLED_CODE\n')
  fs.writeFileSync(path.join(root, 'src', 'old.js'), 'export const old = true\n')
  const manifestPath = path.join(profile, 'package.json')
  const originalManifest = `{\n  "name": "fixture-profile",\n  "dependencies": {\n    "${NAME}": "old-release-reference"\n  }\n}\n`
  fs.writeFileSync(manifestPath, originalManifest)
  return { profile, root, manifestPath, originalManifest }
}

test('stable semantic version comparison rejects down/partial/prerelease versions', () => {
  assert.deepEqual(parseStableVersion('v1.2.3'), { major: 1, minor: 2, patch: 3 })
  assert.equal(parseStableVersion('1.2'), null)
  assert.equal(parseStableVersion('1.2.3-beta.1'), null)
  assert.equal(parseStableVersion('01.2.3'), null)
  assert.equal(compareVersions('1.2.0', '1.1.9'), 1)
  assert.equal(compareVersions('1.2.0', '1.2.0'), 0)
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1)
  assert.equal(isNewerVersion(NEXT_VERSION, PLUGIN_VERSION), true)
  assert.equal(isNewerVersion(PLUGIN_VERSION, NEXT_VERSION), false)
  assert.equal(isNewerVersion('garbage', '1.1.0'), false)
    assert.equal(PLUGIN_VERSION, '1.4.0')
})

test('automatic update checking and installation are both opt-in defaults', () => {
  const ws = workspace()
  try {
    const off = new HotUpdater({ updatesDirectory: ws.updatesDirectory, currentVersion: PLUGIN_VERSION })
    assert.equal(off.snapshot().enabled, false)
    assert.equal(off.snapshot().autoInstall, false)
    const checkOnly = new HotUpdater({ updatesDirectory: ws.updatesDirectory, currentVersion: PLUGIN_VERSION, enabled: true })
    assert.equal(checkOnly.snapshot().enabled, true)
    assert.equal(checkOnly.snapshot().autoInstall, false, 'checking alone must not opt into automatic installation')
    const explicit = new HotUpdater({ updatesDirectory: ws.updatesDirectory, currentVersion: PLUGIN_VERSION, enabled: true, autoInstall: true })
    assert.equal(explicit.snapshot().autoInstall, true)
  } finally { ws.cleanup() }
})

test('a stale failed check from the previous installed version is cleared after takeover', () => {
  const ws = workspace()
  try {
    fs.mkdirSync(ws.updatesDirectory, { recursive: true })
    const stateFile = path.join(ws.updatesDirectory, 'state.json')
    // Exact shape left on disk when the previous generation's manual check failed, then the
    // verified v1.3.2 package loaded. The failed record has no targetVersion.
    fs.writeFileSync(stateFile, JSON.stringify({
      schema: UPDATE_SCHEMA, currentVersion: '1.3.1', status: 'failed',
      message: '检查更新失败：官方更新源返回 HTTP 403。GitHub API 限流；稍后重试即可。',
      latestVersion: '1.3.1', available: false, previousVersion: null, targetVersion: null,
      lastCheckAt: '2026-12-26T19:03:02.256Z', completedAt: null, updatedAt: '2026-12-26T19:03:02.540Z',
      releaseUrl: 'https://github.com/JY129279/dsh-context-compression-options/releases/tag/v1.3.1',
      assetName: null, sha256: null, sizeBytes: null,
      error: { code: 'UPDATE_HTTP_ERROR', message: '官方更新源返回 HTTP 403。GitHub API 限流；稍后重试即可。' },
      recovery: null, attemptId: 'old-attempt', processId: 13168,
    }))
    const restored = updaterFor(ws, async () => { throw new Error('restore must not touch the network') }).snapshot()
    assert.equal(restored.currentVersion, PLUGIN_VERSION)
    assert.equal(restored.status, 'idle')
    assert.equal(restored.message, '尚未检查更新。')
    assert.equal(restored.error, null)
    assert.equal(restored.available, false)
    assert.equal(restored.lastCheckAt, null)
    const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    assert.equal(persisted.currentVersion, PLUGIN_VERSION)
    assert.equal(persisted.status, 'idle')
    assert.equal(persisted.error, null)
  } finally { ws.cleanup() }
})

test('a failed check from the still-running version remains visible until manually retried', () => {
  const ws = workspace()
  try {
    fs.mkdirSync(ws.updatesDirectory, { recursive: true })
    fs.writeFileSync(path.join(ws.updatesDirectory, 'state.json'), JSON.stringify({
      schema: UPDATE_SCHEMA, currentVersion: PLUGIN_VERSION, status: 'failed',
      message: '检查更新失败：官方更新源返回 HTTP 403。', latestVersion: PLUGIN_VERSION, available: false,
      targetVersion: null, error: { code: 'UPDATE_HTTP_ERROR', message: 'HTTP 403' },
    }))
    const restored = updaterFor(ws, async () => { throw new Error('restore must not touch the network') }).snapshot()
    assert.equal(restored.status, 'failed')
    assert.equal(restored.error.code, 'UPDATE_HTTP_ERROR')
  } finally { ws.cleanup() }
})

test('checksum parser and tarball inspection validate package identity and reject unsafe archives', () => {
  const tgz = makePackage()
  const inspected = inspectPackageTarball(tgz)
  assert.equal(inspected.manifest.name, NAME)
  assert.equal(inspected.count, 4)
  assert.ok(inspected.files.includes('package/client.js'))
  const sums = parseChecksums(`${'A'.repeat(64)}  ${NAME}-1.2.0.tgz\n${'b'.repeat(64)} *other.tgz\n`)
  assert.equal(sums.get(`${NAME}-1.2.0.tgz`), 'a'.repeat(64))
  assert.equal(sums.get('other.tgz'), 'b'.repeat(64))
  assert.throws(() => parseChecksums('not a checksum'), /无法识别/)
  assert.throws(() => inspectPackageTarball(makePackage({ name: 'other-plugin' })), /名称不是/)
  assert.throws(() => inspectPackageTarball(makePackage({ manifestPatch: { dsh: { client: { platform: 'web' } } } })), /不是同时带有 Host 与 Client/)
  assert.throws(() => inspectPackageTarball(makePackage({ extraEntries: [['package/../outside.txt', Buffer.from('x')]] })), /越界|不允许/)
  assert.throws(() => inspectPackageTarball(makePackage({ extraEntries: [['/absolute.txt', Buffer.from('x')]] })), /越界|不允许/)
  assert.throws(() => inspectPackageTarball(makePackage({ extraEntries: [['package/link', Buffer.from('target'), '2']] })), /链接或特殊条目/)
  assert.throws(() => inspectPackageTarball(Buffer.from('not gzip')), /不是有效/)
})

test('update check reports up-to-date without downloading an asset', async () => {
  const ws = workspace()
  try {
    const tgz = makePackage()
    const { fetchImpl, calls } = releaseFixture(tgz, PLUGIN_VERSION)
    const updater = updaterFor(ws, fetchImpl)
    const state = await updater.check({ force: true })
    assert.equal(state.status, 'up-to-date')
    assert.equal(state.available, false)
    assert.equal(state.latestVersion, PLUGIN_VERSION)
    assert.equal(calls.length, 1)
  } finally { ws.cleanup() }
})

test('newer stable release is checked against both checksum sources; auto throttle and no downgrade', async () => {
  const ws = workspace()
  try {
    const tgz = makePackage()
    const f = releaseFixture(tgz)
    let now = Date.parse('2026-12-25T10:00:00Z')
    const updater = updaterFor(ws, f.fetchImpl, { clock: () => now })
    const state = await updater.check({ force: true })
    assert.equal(state.status, 'available')
    assert.equal(state.available, true)
    assert.equal(state.latestVersion, NEXT_VERSION)
    assert.equal(state.sha256, f.hash)
    assert.equal(updater.hasPendingUpdate, true)
    assert.equal(f.calls.length, 2)
    assert.equal(f.calls[0].init.headers['user-agent'], `dsh-context-compression-options/${PLUGIN_VERSION}`)
    // Inside six hours an automatic tick reuses persisted check result.
    await updater.check({ auto: true })
    assert.equal(f.calls.length, 2)
    now += 7 * 3_600_000
    await updater.check({ auto: true })
    assert.equal(f.calls.length, 4)
    const fresh = new HotUpdater({ updatesDirectory: ws.updatesDirectory, currentVersion: AFTER_NEXT_VERSION, enabled: true, autoInstall: false, fetchImpl: f.fetchImpl })
    const newerCurrent = await fresh.check({ force: true })
    assert.equal(newerCurrent.status, 'up-to-date')
    assert.equal(fresh.hasPendingUpdate, false)
  } finally { ws.cleanup() }
})

test('release metadata from another host is refused before any download', async () => {
  const ws = workspace()
  try {
    const f = releaseFixture(makePackage(), NEXT_VERSION, { urlOverride: 'https://evil.example/plugin.tgz' })
    const updater = updaterFor(ws, f.fetchImpl)
    const state = await updater.check({ force: true })
    assert.equal(state.status, 'failed')
    assert.equal(state.error.code, 'RELEASE_METADATA_INVALID')
    assert.equal(f.calls.some(c => c.url.includes('evil.example')), false)
  } finally { ws.cleanup() }
})

test('HMR hot swap: verified files replace installed copy atomically, profile ref persists, new generation confirms takeover and cleans backup', async () => {
  const ws = workspace()
  try {
    const tgz = makePackage()
    const f = releaseFixture(tgz)
    const installed = installedFixture(ws)
    const calls = []
    let newGeneration = null
    const hmr = {
      runExclusive: async operation => operation(),
      async reconcileProfile() {
        // DSH HMR starts the fresh module from the installed path while the old closure is still running.
        calls.push('reconcile')
        const onDisk = JSON.parse(fs.readFileSync(path.join(installed.root, 'package.json'), 'utf8'))
        assert.equal(onDisk.version, NEXT_VERSION)
        assert.equal(fs.readFileSync(path.join(installed.root, 'index.js'), 'utf8'), 'export default class Test {}\n')
        newGeneration = new HotUpdater({ updatesDirectory: ws.updatesDirectory, currentVersion: onDisk.version, enabled: true, autoInstall: false, installedRoot: installed.root })
        return { warnings: [], pending: [] }
      },
    }
    const updater = updaterFor(ws, f.fetchImpl, { installedRoot: installed.root, hmrProvider: () => hmr })
    await updater.check({ force: true })
    updater.requestInstall()
    assert.equal(updater.snapshot().status, 'downloading')
    await updater.whenIdle()
    assert.deepEqual(calls, ['reconcile'])
    assert.equal(sha256(fs.readFileSync(path.join(ws.updatesDirectory, `${NAME}-${NEXT_VERSION}.tgz`))), f.hash)
    const after = newGeneration.snapshot()
    assert.equal(after.status, 'updated')
    assert.equal(after.previousVersion, PLUGIN_VERSION)
    assert.equal(after.currentVersion, NEXT_VERSION)
    assert.equal(after.available, false)
    assert.equal(after.error, null)
    assert.ok(after.message.includes(`已热更新至 v${NEXT_VERSION}`))
    const profileManifest = JSON.parse(fs.readFileSync(installed.manifestPath, 'utf8'))
    assert.equal(profileManifest.name, 'fixture-profile')
    assert.equal(profileManifest.dependencies[NAME], `https://github.com/JY129279/dsh-context-compression-options/releases/download/v${NEXT_VERSION}/${NAME}-${NEXT_VERSION}.tgz`)
    const siblings = fs.readdirSync(path.join(installed.profile, 'node_modules'))
    assert.deepEqual(siblings, [NAME], 'stage and backup siblings are cleaned after confirmed takeover')
    assert.equal(after.recovery.cleaned, true)
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws.updatesDirectory, 'state.json'), 'utf8')).schema, UPDATE_SCHEMA)
  } finally { ws.cleanup() }
})

test('without HMR the official manager installs for next start and reports restart-required honestly', async () => {
  const ws = workspace()
  try {
    const f = releaseFixture(makePackage())
    const calls = []
    const manager = {
      async removeBundle() { calls.push('remove'); return { application: 'applied' } },
      async installBundle(spec, options) { calls.push(['install', spec, options]); return { application: 'restart-required', changed: true, stage: 'enable', restartReason: 'no-hmr' } },
    }
    const updater = updaterFor(ws, f.fetchImpl, { managerProvider: () => manager, hmrProvider: () => null })
    await updater.check({ force: true })
    updater.requestInstall(); await updater.whenIdle()
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], 'install')
    assert.equal(calls[0][2].expected.version, NEXT_VERSION)
    const state = updater.snapshot()
    assert.equal(state.status, 'restart-required')
    assert.equal(state.targetVersion, NEXT_VERSION)
    assert.match(state.message, /请重启 DSH 后生效/)
  } finally { ws.cleanup() }
})

test('a later hot update clears the previous completion time and records its own takeover time', async () => {
  const ws = workspace()
  try {
    const oldCompletedAt = '2020-01-01T00:00:00.000Z'
    const takeoverAt = Date.parse('2026-12-25T11:00:03.000Z')
    fs.mkdirSync(ws.updatesDirectory, { recursive: true })
    fs.writeFileSync(path.join(ws.updatesDirectory, 'state.json'), JSON.stringify({
      schema: UPDATE_SCHEMA, currentVersion: PLUGIN_VERSION, status: 'updated', completedAt: oldCompletedAt,
      previousVersion: '1.2.1', targetVersion: PLUGIN_VERSION, processId: process.pid, available: false, error: null, recovery: null,
    }))
    const tgz = makePackage()
    const f = releaseFixture(tgz)
    const installed = installedFixture(ws)
    let now = Date.parse('2026-12-25T11:00:00.000Z')
    let seen
    const hmr = {
      runExclusive: async operation => operation(),
      async reconcileProfile() {
        const onDisk = JSON.parse(fs.readFileSync(path.join(installed.root, 'package.json'), 'utf8'))
        now = takeoverAt
        seen = new HotUpdater({ updatesDirectory: ws.updatesDirectory, currentVersion: onDisk.version, enabled: true, autoInstall: false, installedRoot: installed.root, clock: () => now }).snapshot()
        return { warnings: [], pending: [] }
      },
    }
    const updater = updaterFor(ws, f.fetchImpl, { installedRoot: installed.root, hmrProvider: () => hmr, clock: () => now })
    assert.equal(updater.snapshot().completedAt, oldCompletedAt, 'precondition: the restored state still carries the previous completion time')
    now += 500
    await updater.check({ force: true })
    assert.equal(updater.snapshot().status, 'available')
    assert.equal(updater.snapshot().completedAt, null, 'a check for a newer release does not inherit the previous completion time')
    now += 500
    updater.requestInstall()
    assert.equal(updater.snapshot().completedAt, null)
    await updater.whenIdle()
    assert.equal(seen.status, 'updated')
    assert.equal(seen.targetVersion, NEXT_VERSION)
    assert.equal(seen.completedAt, new Date(takeoverAt).toISOString())
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws.updatesDirectory, 'state.json'), 'utf8')).completedAt, new Date(takeoverAt).toISOString())
  } finally { ws.cleanup() }
})

test('takeover ignores a stale completion time carried in the installing record written by an older release', async () => {
  const ws = workspace()
  try {
    const oldCompletedAt = '2026-12-25T10:24:21.276Z'
    const takeoverAt = Date.parse('2026-12-25T10:33:02.270Z')
    fs.mkdirSync(ws.updatesDirectory, { recursive: true })
    // Exact shape produced by v1.2.2 while handing off to v1.2.4: the old generation wrote
    // `installing`, but had no reason to erase its own previous completion timestamp.
    fs.writeFileSync(path.join(ws.updatesDirectory, 'state.json'), JSON.stringify({
      schema: UPDATE_SCHEMA, currentVersion: '1.2.2', status: 'installing', completedAt: oldCompletedAt,
      previousVersion: '1.2.2', targetVersion: PLUGIN_VERSION, processId: process.pid,
      available: false, error: null, recovery: { strategy: 'hmr-file-swap', backupPath: path.join(ws.root, 'absent-backup') },
    }))
    const next = updaterFor(ws, async () => { throw new Error('takeover must not touch the network') }, { clock: () => takeoverAt })
    assert.equal(next.snapshot().status, 'updated')
    assert.equal(next.snapshot().currentVersion, PLUGIN_VERSION)
    assert.equal(next.snapshot().previousVersion, '1.2.2')
    assert.equal(next.snapshot().completedAt, new Date(takeoverAt).toISOString())
    assert.notEqual(next.snapshot().completedAt, oldCompletedAt)
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws.updatesDirectory, 'state.json'), 'utf8')).completedAt, new Date(takeoverAt).toISOString())
  } finally { ws.cleanup() }
})

test('a completed record observed again in the same process keeps its original takeover time', () => {
  const ws = workspace()
  try {
    const completedAt = '2026-12-25T10:33:02.270Z'
    const later = Date.parse('2026-12-25T10:34:00.000Z')
    fs.mkdirSync(ws.updatesDirectory, { recursive: true })
    fs.writeFileSync(path.join(ws.updatesDirectory, 'state.json'), JSON.stringify({
      schema: UPDATE_SCHEMA, currentVersion: PLUGIN_VERSION, status: 'updated', completedAt,
      previousVersion: '1.2.3', targetVersion: PLUGIN_VERSION, processId: process.pid,
      available: false, error: null, recovery: null,
    }))
    const observedAgain = updaterFor(ws, async () => { throw new Error('restore must not touch the network') }, { clock: () => later })
    assert.equal(observedAgain.snapshot().status, 'updated')
    assert.equal(observedAgain.snapshot().completedAt, completedAt)
  } finally { ws.cleanup() }
})

test('tampered tarball or contradictory GitHub digest stops before Plugin Manager is touched', async () => {
  for (const kind of ['tampered-bytes', 'digest-conflict']) {
    const ws = workspace()
    try {
      const tgz = makePackage()
    const f = releaseFixture(tgz, NEXT_VERSION, kind === 'digest-conflict' ? { digestOverride: `sha256:${'0'.repeat(64)}` } : {})
      if (kind === 'tampered-bytes') {
        const original = f.fetchImpl
        const tampered = Buffer.from(tgz); tampered[tampered.length - 1] ^= 1
        f.fetchImpl = async (url, init) => url === f.assetUrl ? new Response(tampered, { status: 200 }) : original(url, init)
      }
      let touched = false
      const manager = { async removeBundle() { touched = true; return { application: 'applied' } }, async installBundle() { touched = true; return { application: 'applied' } } }
      const updater = updaterFor(ws, f.fetchImpl, { managerProvider: () => manager, hmrProvider: () => ({}) })
      await updater.check({ force: true })
      if (kind === 'digest-conflict') {
        assert.equal(updater.snapshot().error.code, 'CHECKSUM_CONFLICT')
        assert.equal(updater.hasPendingUpdate, false)
      } else {
        updater.requestInstall(); await updater.whenIdle()
        assert.equal(updater.snapshot().error.code, 'CHECKSUM_MISMATCH')
      }
      assert.equal(touched, false)
    assert.equal(fs.existsSync(path.join(ws.updatesDirectory, `${NAME}-${NEXT_VERSION}.tgz`)), false)
    } finally { ws.cleanup() }
  }
})

test('package version mismatch is rejected even when its transport checksum is valid', async () => {
  const ws = workspace()
  try {
    const wrong = makePackage({ version: '9.9.9' })
    const f = releaseFixture(wrong, NEXT_VERSION)
    let touched = false
    const manager = { async removeBundle() { touched = true; return {} }, async installBundle() { touched = true; return {} } }
    const updater = updaterFor(ws, f.fetchImpl, { managerProvider: () => manager, hmrProvider: () => ({}) })
    await updater.check({ force: true }); updater.requestInstall(); await updater.whenIdle()
    assert.equal(updater.snapshot().status, 'failed')
    assert.equal(updater.snapshot().error.code, 'PACKAGE_VERSION_MISMATCH')
    assert.equal(touched, false)
  } finally { ws.cleanup() }
})

test('failed HMR activation restores exact previous installed files and manifest, then reports failure without claiming success', async () => {
  const ws = workspace()
  try {
    const f = releaseFixture(makePackage())
    const installed = installedFixture(ws)
    const calls = []
    const hmr = {
      runExclusive: async operation => operation(),
      async reconcileProfile() {
        calls.push('reconcile')
        if (calls.length === 1) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(installed.root, 'package.json'), 'utf8')).version, NEXT_VERSION)
          throw new Error('simulated activation failure')
        }
        // Second reconcile is the rollback: the original installed tree is back in place.
        assert.equal(JSON.parse(fs.readFileSync(path.join(installed.root, 'package.json'), 'utf8')).version, PLUGIN_VERSION)
        return { warnings: [], pending: [] }
      },
    }
    const updater = updaterFor(ws, f.fetchImpl, { installedRoot: installed.root, hmrProvider: () => hmr })
    await updater.check({ force: true }); updater.requestInstall(); await updater.whenIdle()
    const state = updater.snapshot()
    assert.equal(state.status, 'failed')
    assert.equal(state.error.code, 'UPDATE_ERROR')
    assert.match(state.message, /simulated activation failure/)
    assert.match(state.message, new RegExp(`已原子恢复 v${PLUGIN_VERSION.replaceAll('.', '\\.')}`))
    assert.deepEqual(calls, ['reconcile', 'reconcile'])
    assert.equal(state.recovery.restored, true)
    assert.equal(state.recovery.backupPath, undefined)
    assert.equal(fs.readFileSync(path.join(installed.root, 'index.js'), 'utf8'), 'OLD_INSTALLED_CODE\n')
    assert.equal(fs.existsSync(path.join(installed.root, 'src', 'old.js')), true)
    assert.equal(fs.readFileSync(installed.manifestPath, 'utf8'), installed.originalManifest)
    assert.deepEqual(fs.readdirSync(path.join(installed.profile, 'node_modules')), [NAME])
  } finally { ws.cleanup() }
})

test('source checkout or missing installed package is never destructively replaced by the hot-swap path', async () => {
  const ws = workspace()
  try {
    const f = releaseFixture(makePackage())
    let reconciled = false
    const hmr = { runExclusive: async fn => fn(), async reconcileProfile() { reconciled = true; return {} } }
    // This points at a source-style directory whose parent is not node_modules.
    const sourceRoot = path.join(ws.root, 'checkout', 'plugin')
    fs.mkdirSync(sourceRoot, { recursive: true })
    fs.writeFileSync(path.join(sourceRoot, 'package.json'), '{"name":"source-checkout","version":"1.1.0"}\n')
    const updater = updaterFor(ws, f.fetchImpl, { installedRoot: sourceRoot, hmrProvider: () => hmr })
    await updater.check({ force: true }); updater.requestInstall(); await updater.whenIdle()
    const state = updater.snapshot()
    assert.equal(state.status, 'failed')
    assert.equal(state.error.code, 'UPDATE_NOT_INSTALLED')
    assert.equal(reconciled, false)
    assert.equal(fs.readFileSync(path.join(sourceRoot, 'package.json'), 'utf8'), '{"name":"source-checkout","version":"1.1.0"}\n')
    assert.deepEqual(fs.readdirSync(path.join(ws.root, 'checkout')), ['plugin'])
  } finally { ws.cleanup() }
})

test('a restart after an update is not mislabeled as a just-completed hot update', async () => {
  const ws = workspace()
  try {
    const f = releaseFixture(makePackage())
    const updater = updaterFor(ws, f.fetchImpl, { hmrProvider: () => null, managerProvider: () => ({ async removeBundle() { return {} }, async installBundle() { return { application: 'restart-required' } } }) })
    await updater.check({ force: true }); updater.requestInstall(); await updater.whenIdle()
    const saved = JSON.parse(fs.readFileSync(path.join(ws.updatesDirectory, 'state.json'), 'utf8'))
    saved.processId = -1 // a new process reads the same durable state
    fs.writeFileSync(path.join(ws.updatesDirectory, 'state.json'), JSON.stringify(saved))
    const afterRestart = new HotUpdater({ updatesDirectory: ws.updatesDirectory, currentVersion: NEXT_VERSION, enabled: true, autoInstall: false })
    assert.equal(afterRestart.snapshot().status, 'idle')
    assert.ok(afterRestart.snapshot().message.includes(`当前运行 v${NEXT_VERSION}`))
  } finally { ws.cleanup() }
})
