/**
 * 出站闸门 shadow 接线（B-2）—— autonomy 邮件两条发送路径。
 *
 * 钉四件事：
 *   ① **feature-detect**：`dyOutboundGuard` 不存在时，邮件照发（不报错、不拦）；
 *   ② **shadow 不拦**：守卫判 `would-block` 时，`runner.send` 仍然只被调用一次；
 *   ③ **owner 跳过**：邮件收件人只会是主人（白名单 / E_NOT_OWNER）⇒ 检查调用 **0 次**；
 *   ④ 接线位真的在 `mail.send` / `mail.reply` 里（用注入 spy 证明它被调用，且 owner=true）。
 *
 * 反向控制：删掉 `lib/mail/service.js` 里两处 `outboundCheck?.(...)` → ④ 必红。
 */
import assert from 'node:assert'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const { createOutboundCheck } = await import('../lib/outbound-guard.js')
const { createMailService } = await import('../lib/mail/service.js')

const ROOT = mkdtempSync(join(tmpdir(), 'dy-autonomy-guard-'))
const ENV = join(ROOT, 'mail.env')
writeFileSync(ENV, 'MAIL_TO=owner@example.com\n')
const noopLog = { info() {}, warn() {} }
const out = { cases: {} }

/** 最小 fake db：只实现 getMeta/setMeta 需要的 meta 表 + action_log 插入 */
const makeDb = () => {
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER DEFAULT 0)')
  db.exec('CREATE TABLE action_log(at INTEGER, self_id TEXT, action_id TEXT, event TEXT, code TEXT, note TEXT, data_json TEXT)')
  return db
}
const { createRequire } = await import('node:module')
const require = createRequire(import.meta.url)

const makeRunner = () => {
  const rows = []
  return {
    rows,
    owners: () => ['owner@example.com'],
    async send(payload) { rows.push(payload); return { ok: true, messageId: 'x1' } },
  }
}

const ctxWith = (guard) => ({ get: (n) => (n === 'dyOutboundGuard' ? guard : null) })
const makeGuard = (result) => {
  const seen = []
  return { seen, checkOutbound(a) { seen.push(a); return result } }
}

const mkService = ({ guard = null, runner = makeRunner(), db = makeDb() } = {}) => createMailService({
  db,
  cfg: { mail: { enabled: true, envFile: ENV, maxBody: 8000, ownerAddresses: ['owner@example.com'] } },
  runner,
  log: noopLog,
  outboundCheck: createOutboundCheck({ ctx: ctxWith(guard), log: noopLog }),
})

// ── ① 守卫缺失：邮件照发 ──
{
  const runner = makeRunner()
  const mail = mkService({ guard: null, runner })
  const r = await mail.send({ subject: 's', body: '正文一句' })
  out.cases.noGuard = { ok: r.ok, sent: runner.rows.length }
  assert.equal(r.ok, true, '守卫缺失时邮件必须照发')
  assert.equal(runner.rows.length, 1)
}

// ── ② shadow 不拦 + ③ owner 跳过（收件人是主人）──
{
  const guard = makeGuard({ action: 'would-block', hits: [{ kind: 'verbatim' }], segments: 20 })
  const runner = makeRunner()
  const mail = mkService({ guard, runner })
  const r = await mail.send({ subject: 's', body: '我们周末去海边看日出然后吃烤鱼好不好呀' })
  out.cases.hitStillSends = { ok: r.ok, sent: runner.rows.length, checked: guard.seen.length }
  assert.equal(r.ok, true, 'would-block 也必须照发（shadow）')
  assert.equal(runner.rows.length, 1, 'runner.send 只被调用一次')
  assert.equal(guard.seen.length, 0, '邮件收件人是主人 ⇒ 检查 0 次（owner 硬规矩）')
}

// ── ④ 接线位存在（注入 spy 证明被调用，且 owner=true）──
{
  const calls = []
  const db = makeDb()
  const runner = makeRunner()
  const mail = createMailService({
    db,
    cfg: { mail: { enabled: true, envFile: ENV, maxBody: 8000, ownerAddresses: ['owner@example.com'] } },
    runner,
    log: noopLog,
    outboundCheck: (info) => { calls.push(info); return null },
  })
  await mail.send({ subject: 's', body: '接线位验证 send' })
  // 给 reply 造一封「最后一封主人邮件」
  const { setMeta } = await import('../lib/store/db.js')
  setMeta(db, 'mail.lastOwner', { from: 'owner@example.com', subject: '旧主题', messageId: '<m1@x>' }, Date.now())
  await mail.reply({ body: '接线位验证 reply' })
  out.cases.wired = calls.map((c) => ({ sessionId: c.sessionId, owner: c.owner, level: c.level, chars: [...String(c.text)].length }))
  assert.equal(calls.length, 2, 'send / reply 各有一个接线位')
  assert.ok(calls.every((c) => c.owner === true && c.level === 'owner'), `邮件两条路径都按 owner 级上报：${JSON.stringify(calls)}`)
}

rmSync(ROOT, { recursive: true, force: true })
console.log(JSON.stringify({ ok: true, test: 'autonomy-outbound-guard', ...out }))
process.exit(0)
