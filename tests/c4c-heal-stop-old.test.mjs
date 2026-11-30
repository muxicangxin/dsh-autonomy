/**
 * C4c · heal 新建接管后的收尾（2026-11-29 双会话叫醒事故回归）
 *
 * 事故：2026-11-29 01:23:12 heal（e869f6e6… → ae67bb99…）只写了 handoff + 建新家 +
 * 标 home_rooms.rotated_at，既没停旧 live agent，也没把旧会话的活跃提醒迁到新家。
 * 结果旧家每天 08:25/08:30/08:38/08:48/08:55 照旧被自己的 [SCHEDULE REMINDER] 叫醒，
 * 新家同期也在跑另一批闹钟 → 主人手机被两套「叫醒」重复轰炸。
 *
 * 本文件只测 heal 分支的两件收尾事：migrateSchedules(oldId → newId) 与 旧 agent dispose。
 * fake agents / fake schedule / 临时库（不碰生产 db、不联网）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { startPlugin, withServices, makeClock, makeTempDir, mockPersona, mockMemory } from './helpers.mjs'

const PERSONA = 'self:test-c4c'
const NOW_ISO = '2026-11-29T01:00:00+08:00'
const NOW = Date.parse(NOW_ISO)

function fakeSchedule({ records = [] } = {}) {
  const calls = { list: [], create: [], delete: [] }
  return {
    calls,
    async list(input) {
      calls.list.push(input)
      return records
    },
    async create(sessionId, request) {
      calls.create.push({ sessionId, request })
      return { id: `n-${request.title}` }
    },
    async delete(input) {
      calls.delete.push(input)
      return { deleted: true }
    },
  }
}

/**
 * fake agents：每个 handle 带 tag。**按真宿主形状造**：`agents.get()` 返回裸 Agent，
 * 裸 Agent 只有 `cancel`（没有 dispose）；`dispose` 只在 handle 上（且会删档，heal 不用它）。
 * 所以这里 agent 暴露 `cancel`，用 calls.cancel 断言「旧 live agent 恰好停 1 次」。
 * get() 第一次返回 null（模拟 ensureHomeInner 探测时注册表里查不到 → 走 resume→heal），
 * 之后返回 liveAgent（模拟事故现场：heal 时旧 agent 其实还活在注册表里）。
 */
function fakeAgents() {
  const calls = { get: [], create: [], resume: [], followup: [], cancel: [] }
  const agents = {
    calls,
    liveAgent: null,
    hideFirstGet: true,
    seq: 0,
    mkHandle(tag) {
      return {
        agent: {
          status: 'idle',
          tag,
          async followup(msg) {
            calls.followup.push(msg)
            return { ok: true }
          },
          cancel(cause) {
            calls.cancel.push({ tag, cause })
          },
        },
      }
    },
    get(id) {
      calls.get.push(id)
      if (agents.hideFirstGet && calls.get.length === 1) return null
      return agents.liveAgent
    },
    create() {
      agents.seq += 1
      return agents.mkHandle(`create#${agents.seq}`)
    },
    resume() {
      throw new Error('stored session failed validation: lacks an identified message')
    },
  }
  return agents
}

/** 造一个「旧 live agent」：cancel 可以被替换成抛错的版本 */
function makeLiveAgent(agents, { tag = 'old-live', cancelThrows = false } = {}) {
  const h = agents.mkHandle(tag)
  if (cancelThrows) {
    h.agent.cancel = () => {
      agents.calls.cancel.push({ tag, cause: 'boom' })
      throw new Error('cancel boom')
    }
  }
  agents.liveAgent = h.agent
  return h.agent
}

function makeLogger() {
  const lines = { info: [], warn: [] }
  const push = (k) => (msg) => lines[k].push(String(msg))
  return { lines, info: push('info'), warn: push('warn') }
}

function open({ schedule = fakeSchedule(), logger = null } = {}) {
  const tmp = makeTempDir('autonomy-c4c-')
  const homeDir = join(tmp.dir, 'home')
  const agents = fakeAgents()
  const persistence = { path: null, locate: () => (persistence.path ? { path: persistence.path } : null) }
  const env = startPlugin({
    dir: tmp.dir,
    cfg: {
      enabled: true,
      dryRun: false,
      home: { enabled: true, cwd: homeDir, minIntervalMin: 60, maxIntervalMin: 60 },
    },
    services: {
      ...withServices({ persona: mockPersona({ selfId: PERSONA }), memory: mockMemory() }),
      agents,
      agentDefaultModel: { currentSelection: () => ({ provider: 'fake-provider', model: 'fake-model' }) },
      sessionPersistence: persistence,
      ...(schedule ? { schedule } : {}),
    },
    clock: makeClock(NOW_ISO),
    logger,
  })
  const cleanup = () => {
    env.cleanup()
    tmp.cleanup()
  }
  const lastHeal = () => JSON.parse(env.api.db.prepare("SELECT value FROM meta WHERE key='home.lastHeal'").get().value)
  return { env, agents, schedule, homeDir, logger, lastHeal, cleanup }
}

/** 第一次叫醒：正常建家（这一步不涉及 heal），返回旧 sessionId */
async function firstHome(ctx) {
  const r = await ctx.env.api.home.awake({ personaId: PERSONA })
  assert.equal(r.code, 'AWAKENED')
  assert.ok(r.sessionId)
  // 清掉模块级 handle，否则下一次 awake 会直接命中 EXISTING、走不到 resume/heal
  ctx.env.api.home.dispose()
  return r
}

const future = (ms) => new Date(NOW + ms).toISOString()
const activeRecords = () => [
  { id: 'a1', kind: 'at', title: '早上的闹钟', prompt: '该起了', scheduledAt: future(3_600_000) },
  { id: 'a2', kind: 'every', title: '每小时提醒', prompt: '喝水', everySeconds: 3600, scheduledAt: future(1_800_000) },
  { id: 'a3', kind: 'at', title: '过期了', prompt: 'old', scheduledAt: future(-1000) },
]

test('C4c / heal 新建后：旧 live agent 的 cancel 恰好调用 1 次（stopped=cancelled）', async (t) => {
  const ctx = open()
  t.after(ctx.cleanup)
  const first = await firstHome(ctx)
  makeLiveAgent(ctx.agents)

  const r = await ctx.env.api.home.awake({ personaId: PERSONA })
  assert.equal(r.ok, true)
  assert.equal(r.code, 'AWAKENED')
  assert.equal(r.healed, true)
  assert.notEqual(r.sessionId, first.sessionId, 'heal 后要换到新家')

  const oldStops = ctx.agents.calls.cancel.filter((c) => c.tag === 'old-live')
  assert.equal(oldStops.length, 1, '旧 live agent 必须被停，且只停 1 次')
  assert.equal(oldStops[0].cause?.kind, 'hook', 'cancel 原因要标明是轮换/自愈，不是用户取消')
  assert.equal(ctx.agents.calls.cancel.length, 2, '另一个是 test 里 home.dispose() 停的当前 handle')

  const heal = ctx.lastHeal()
  assert.equal(heal.code, 'HEALED')
  assert.equal(heal.stopped, 'cancelled')
  assert.equal(heal.from, first.sessionId)
  assert.equal(heal.to, r.sessionId)
})

test('C4c / heal 新建后：旧会话的活跃提醒迁到新 sessionId（list 旧 id、create 新 id）', async (t) => {
  const sched = fakeSchedule({ records: activeRecords() })
  const ctx = open({ schedule: sched })
  t.after(ctx.cleanup)
  const first = await firstHome(ctx)
  makeLiveAgent(ctx.agents)

  const r = await ctx.env.api.home.awake({ personaId: PERSONA })
  assert.equal(r.healed, true)

  assert.deepEqual(sched.calls.list, [{ sessionId: first.sessionId }], '要按旧 sessionId 读提醒列表')
  assert.equal(sched.calls.create.length, 2, '只有未到期的 2 条被重建')
  for (const c of sched.calls.create) assert.equal(c.sessionId, r.sessionId, '重建到新家')
  assert.ok(sched.calls.create.some((c) => c.request.title === '早上的闹钟'))
  assert.ok(sched.calls.create.some((c) => c.request.title === '每小时提醒'))
  assert.equal(sched.calls.create.some((c) => c.request.title === '过期了'), false)
  const deleted = sched.calls.delete.map((x) => x.id)
  assert.deepEqual(deleted.sort(), ['a1', 'a2'], '迁走的旧提醒要删掉，避免双份叫醒')

  const heal = ctx.lastHeal()
  assert.deepEqual(heal.schedules, { moved: 2, failed: 0, skipped: 1, code: null })
  const audit = JSON.parse(
    ctx.env.api.db.prepare("SELECT data_json FROM action_log WHERE event='schedule_migrate' ORDER BY id DESC LIMIT 1").get().data_json,
  )
  assert.deepEqual({ moved: audit.moved, failed: audit.failed, skipped: audit.skipped }, { moved: 2, failed: 0, skipped: 1 })
})

test('C4c / cancel 抛错：heal 仍成功（HEALED），审计 stopped=failed', async (t) => {
  const logger = makeLogger()
  const ctx = open({ logger })
  t.after(ctx.cleanup)
  const first = await firstHome(ctx)
  makeLiveAgent(ctx.agents, { cancelThrows: true })

  const r = await ctx.env.api.home.awake({ personaId: PERSONA })
  assert.equal(r.ok, true, '停旧 agent 失败不能把 heal 变成失败')
  assert.equal(r.code, 'AWAKENED')
  assert.equal(r.healed, true)
  assert.notEqual(r.sessionId, first.sessionId)
  assert.equal(ctx.agents.calls.cancel.filter((c) => c.tag === 'old-live').length, 1, '尝试过停')

  const heal = ctx.lastHeal()
  assert.equal(heal.ok, true)
  assert.equal(heal.code, 'HEALED')
  assert.equal(heal.stopped, 'failed')
  assert.ok(
    logger.lines.warn.some((l) => l.includes('停旧 agent 失败') && l.includes('cancel boom')),
    `要 warn 一行方便排查，实际：${JSON.stringify(logger.lines.warn)}`,
  )
})

test('C4c / 没有旧 live agent：stopped=no-agent，heal 不抛错', async (t) => {
  const ctx = open({ schedule: null })
  t.after(ctx.cleanup)
  const first = await firstHome(ctx)
  // 不给 liveAgent：注册表与模块 handle 都拿不到旧 agent
  assert.equal(ctx.agents.liveAgent, null)

  const r = await ctx.env.api.home.awake({ personaId: PERSONA })
  assert.equal(r.ok, true)
  assert.equal(r.healed, true)
  assert.notEqual(r.sessionId, first.sessionId)
  assert.equal(ctx.agents.calls.cancel.filter((c) => c.tag === 'old-live').length, 0, '不该无中生有去停一个不存在的旧 agent')

  const heal = ctx.lastHeal()
  assert.equal(heal.code, 'HEALED')
  assert.equal(heal.stopped, 'no-agent')
  assert.deepEqual(heal.schedules, { moved: 0, failed: 0, skipped: 0, code: 'UNAVAILABLE' }, '没注入 schedule 时如实记 UNAVAILABLE')
})

test('C4c / schedule 服务异常：heal 仍成功，审计如实写（LIST_FAILED）', async (t) => {
  const logger = makeLogger()
  const boom = {
    async list() {
      throw new Error('schedule list boom')
    },
    async create() {
      throw new Error('never')
    },
  }
  const ctx = open({ schedule: boom, logger })
  t.after(ctx.cleanup)
  const first = await firstHome(ctx)
  makeLiveAgent(ctx.agents, { tag: 'old-live-2' })

  const r = await ctx.env.api.home.awake({ personaId: PERSONA })
  assert.equal(r.ok, true)
  assert.equal(r.healed, true)
  const heal = ctx.lastHeal()
  assert.equal(heal.code, 'HEALED')
  assert.equal(heal.schedules.code, 'LIST_FAILED', 'migrateSchedules 内部已兜住 list 失败')
  assert.equal(heal.stopped, 'cancelled')
  assert.equal(ctx.agents.calls.cancel.filter((c) => c.tag === 'old-live-2').length, 1)
  assert.ok(
    logger.lines.warn.some((l) => l.includes('schedule.list 失败')),
    `schedule 失败要 warn，实际：${JSON.stringify(logger.lines.warn)}`,
  )
})
