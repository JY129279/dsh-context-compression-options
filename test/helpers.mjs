/** Real DSH in-memory service stack for integration tests. No mock of Session, surface fold, or token meter. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Persisted from '@deepseek-ai/dsh-session-data-persisted'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionProjection from '@deepseek-ai/dsh-session-projection'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import Engine from '../src/engine.js'

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export async function createHarness(options = {}) {
  const home = options.home || fs.mkdtempSync(path.join(os.tmpdir(), 'cco-engine-test-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const ctx = new Context()
  for (const plugin of [Persisted, SessionStore, SessionProjection, TokenMeter]) await ctx.plugin(plugin)
  await sleep(20)
  const agents = options.agents || new Map()
  ctx.provide('agents', { get(id) { return agents.get(id) } })
  if (options.persistence) ctx.provide('sessionPersistence', options.persistence)
  const config = { autoCompaction: false, rebuildBudgetTokens: 700, recentTailTokens: 0, defaultRetentionDays: 7, reminderLeadHours: 24, hotUpdate: false, ...(options.config || {}) }
  await ctx.plugin(Engine, config)
  await sleep(20)
  const engine = ctx.compaction
  if (!engine || engine.constructor.name !== 'PriorityCompactionEngine') throw new Error('priority engine did not mount as ctx.compaction')
  return {
    ctx, engine, home, agents,
    async createSession(id = `session-test-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`) {
      const data = await ctx.sessionData.create(id, { cwd: 'E:\\Work\\controlled-fixture' })
      const session = ctx.sessions.prepare(data, { mode: 'create' })
      ctx.sessions.enter(session)
      ctx.sessions.announce(session)
      return session
    },
    async dispose(remove = true) {
      try { await ctx.fiber.dispose() } catch {}
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome
      if (remove) { try { fs.rmSync(home, { recursive: true, force: true }) } catch {} }
    },
  }
}

export function addUser(session, text) {
  return session.append('user/message', createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }), { surfaceOp: 'append' })
}

export function makeAgent(session, agents) {
  const agent = {
    id: session.id, session, options: {}, status: 'idle', busy: false,
    runMaintenance(task) {
      if (this.busy || this.status !== 'idle') throw new Error(`agent "${session.id}" already has active work`)
      this.busy = true
      const controller = new AbortController()
      return Promise.resolve().then(() => task(controller.signal)).finally(() => { this.busy = false })
    },
  }
  agents.set(session.id, agent)
  return agent
}

export const FIXTURE = [
  '你必须保留 E:\\Work\\dsh-generic-workflow，不得修改或删除它。',
  '请马上检查并修复构建，完成后把 release 报告发给我。',
  '仅供背景参考：' + '这是一段很长的样本资料，不包含任何行动项。'.repeat(55),
  '临时目录和旧截图不用了，忽略这条。',
  '近期原文：请继续整理最终结果。',
]

export function seed(session) { for (const text of FIXTURE) addUser(session, text) }
export function textOf(message) { return (message?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n') }
