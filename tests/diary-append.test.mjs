/**
 * 安全新建式日记（`dy_life_diary_append`）—— **P-DW 收口后的口径**。
 *
 * 收口前：autonomy 自己 `openSync(...,'wx')` 写 `记忆/数据/diary/YYYY-MM-DD/HHMMSS-SS.md`（越界 #1）；
 * 收口后：走记忆层服务 `dyMemory.saveDiary`，语义（trim / 20000 截断 / frontmatter / 撞名换 seq /
 * 永不覆盖）全部由记忆层负责。
 *
 * ⇒ 本文件**不**验证磁盘语义（那部分搬到 `tests/diary-append-parity.test.mjs`，
 *   在那里用**旧实现逐字副本**做差分对拍 + 文件内容逐字节比较），只钉这些事：
 *   ① 委托：参数原样透传、返回值原样映射（`path`→`file`，字段顺序不变）；
 *   ② 空文本：`EMPTY_TEXT`，**不调服务**（与收口前逐字节相同）；
 *   ③ 降级：服务不可用 ⇒ `UNAVAILABLE`；服务拒绝/抛错 ⇒ 原错误码透出，不假成功；
 *   ④ 静态闸门：`lib/run/diary-append.js` **不许再 import 任何 fs 模块 / 不许再写死日记目录**；
 *   ⑤ 真接缝（C2）：**真适配层**（`lib/io/memory.js`）+ 假 service ⇒ 服务错误码必须原样到调用方；
 *      3s 超时归 `SAVE_FAILED`（结果未知）。打在 mock 上的用例（③）证明不了接缝，这里补上；
 *   ⑥ 接线锁（C5）：工具层必须 `await`（否则 `pack` 包住 Promise ⇒ 静默成功），
 *      `lib/index.js` 的 `diaryAppend`/`diaryRead` 接线必须把 `memory` 放进实参（绑定级，不是"词在不在"）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { appendDiary, MAX_DIARY_CHARS } from '../lib/run/diary-append.js'
import { createMemoryAdapter } from '../lib/io/memory.js'

const SRC = readFileSync(fileURLToPath(new URL('../lib/run/diary-append.js', import.meta.url)), 'utf8')
const NOW = Date.parse('2026-11-08T18:00:00+08:00')
const OK_OUT = { ok: true, id: 'i', date: '2026-11-08', seq: 1, path: '/x/2026-11-08/180000-01.md', bytes: 42 }
const okMemory = (calls) => ({ saveDiary: async (q) => { calls.push(q); return { ...OK_OUT } } })

test('diary-append / 参数原样透传、返回原样映射（path→file，字段顺序不变）', async () => {
  const calls = []
  const r = await appendDiary({ memory: okMemory(calls), text: '  \r\n 今天很安静 ', title: '安静', mood: '平静', tags: ['生活'], now: NOW })
  assert.deepEqual(calls, [{ text: '今天很安静', at: NOW, title: '安静', mood: '平静', tags: ['生活'] }], '参数必须原样透传给记忆层')
  assert.deepEqual(r, { ok: true, file: OK_OUT.path, bytes: 42, date: '2026-11-08', seq: 1, id: 'i' }, 'file 必须由记忆层的 path 映回')
  assert.equal(JSON.stringify(r), JSON.stringify({ ok: true, file: OK_OUT.path, bytes: 42, date: '2026-11-08', seq: 1, id: 'i' }), '连字段顺序都不许变')
})

test('diary-append / 超长正文先截到 20000 再交记忆层（旧实现是截断，不是报错）', async () => {
  const calls = []
  await appendDiary({ memory: okMemory(calls), text: 'x'.repeat(25_000), now: NOW })
  assert.equal(MAX_DIARY_CHARS, 20_000)
  assert.equal(calls[0].text.length, 20_000, '交给记忆层的正文必须已截到 20000（记忆层对超长会 E_INVALID_ARG）')
  assert.equal(calls[0].text, 'x'.repeat(20_000))
})

test('diary-append / 空正文 → EMPTY_TEXT（不调服务、不建文件）', async () => {
  let called = 0
  const memory = { saveDiary: async () => { called += 1; return { ...OK_OUT } } }
  assert.deepEqual(await appendDiary({ memory, text: '  \n ', now: NOW }), { ok: false, code: 'EMPTY_TEXT' })
  assert.equal(called, 0, '空正文不许把请求打到记忆层')
  assert.deepEqual(await appendDiary({ memory: null, text: '' }), { ok: false, code: 'EMPTY_TEXT' }, '空正文优先于「服务不可用」')
})

test('diary-append / 服务不可用 → UNAVAILABLE（不抛、不假装写成功）', async () => {
  assert.equal((await appendDiary({ memory: null, text: 'x' })).code, 'UNAVAILABLE')
  assert.equal((await appendDiary({ memory: {}, text: 'x' })).code, 'UNAVAILABLE')
})

test('diary-append / 服务拒绝或抛错 → 原错误码与信息透出，不当成功', async () => {
  const denied = { saveDiary: async () => ({ ok: false, code: 'E_PERMISSION', error: 'saveDiary：后台插件 dsh-unknown 无该权限' }) }
  const a = await appendDiary({ memory: denied, text: 'x', now: NOW })
  assert.equal(a.ok, false)
  assert.equal(a.code, 'E_PERMISSION')
  assert.match(String(a.error ?? ''), /无该权限/)
  const boom = { saveDiary: async () => { throw Object.assign(new Error('E_BUSY: 写入失败'), { code: 'E_BUSY' }) } }
  const b = await appendDiary({ memory: boom, text: 'x', now: NOW })
  assert.equal(b.ok, false)
  assert.equal(b.code, 'E_BUSY')
  const empty = await appendDiary({ memory: { saveDiary: async () => null }, text: 'x', now: NOW })
  assert.equal(empty.code, 'WRITE_FAILED')
})

// —— 静态闸门（与 E4 的 `tests/diary-read.test.mjs:65-74` 同一套匹配口径）——
// 守的是「autonomy 不再自己写盘」：fs 说明符变体 / 写盘读盘调用 / createRequire / 日记目录常量，
// 任一命中即红；并自带红样例自检（pitfalls §0.11：否则匹配器写错时闸门永远绿）。
const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"](?:node:)?fs(?:\/promises)?['"]/
const REQUIRE_ESM_RE = /\bcreateRequire\b|\bmodule\s*\.\s*require\b/
const CALL_RE = /\b[A-Za-z_$][\w$]*\s*\.\s*(?:promises\s*\.\s*)?(?:readFile|readdir|stat|lstat|open|createReadStream|writeFile|appendFile|mkdir|rename|link|unlink|fsync|close|write)\b|\b(?:readFileSync|readdirSync|statSync|lstatSync|openSync|writeFileSync|appendFileSync|mkdirSync|renameSync|linkSync|unlinkSync|fsyncSync|closeSync|writeSync)\s*\(|\b(?:readFile|readdir|writeFile|appendFile|mkdir|rename)\s*\(/
const DIR_CONST_RE = /DIARY_APPEND_ROOT/

const violations = (src) => [
  ...(SPECIFIER_RE.test(src) ? ['fs 说明符（单双引号/裸 fs/动态 import/require）'] : []),
  ...(REQUIRE_ESM_RE.test(src) ? ['createRequire / module.require'] : []),
  ...(CALL_RE.test(src) ? ['写盘/读盘调用（*Sync / promises / 别名变量 .write*）'] : []),
  ...(DIR_CONST_RE.test(src) ? ['日记目录常量 DIARY_APPEND_ROOT'] : []),
]

test('静态闸门：这里不再自己写盘（说明符变体 + 调用写法 + createRequire + 目录常量）', () => {
  assert.deepEqual(violations(SRC), [], `lib/run/diary-append.js 不许碰 fs：${JSON.stringify(violations(SRC))}`)
})

test('静态闸门自检：真实绕过写法必须判红（防闸门自己写错）', () => {
  const M1 = `import { openSync } from 'node:fs'`
  const M2 = `import { promises as fsp } from "node:fs"\nawait fsp.writeFile('/x','y')`
  const M3 = `import * as nodefs from 'fs'\nnodefs.mkdirSync('/x')`
  const M4 = `const { writeFileSync: w } = await import("node:fs")`
  const M5 = `const fsm = createRequire(import.meta.url)('node:fs')`
  const M6 = `const root = DIARY_APPEND_ROOT`
  for (const [name, src] of [['M1', M1], ['M2', M2], ['M3', M3], ['M4', M4], ['M5', M5], ['M6', M6]]) {
    assert.notDeepEqual(violations(src), [], `自检失败：${name} 必须被判红，实际没认出来（闸门是装饰）`)
  }
})

test('静态闸门自检（反向）：注释里提到 fs / 旧直写不算写盘', () => {
  const prose = [
    '// 本文件不 import 任何 `node:fs`；写盘由记忆层负责',
    "* - 旧的 openSync + wx 直写已删除（越界 #1 收口）",
  ]
  for (const src of prose) {
    assert.deepEqual(violations(src), [], `散文被误判成写盘：${JSON.stringify(violations(src))}`)
  }
})

test('diary-append / 工具 owner 门禁；非 owner 拒绝（收口不改变门禁）', async (t) => {
  const { startPlugin, withServices, makeClock, makeTempDir, mockPersona, mockMemory } = await import('./helpers.mjs')
  const { join } = await import('node:path')
  const tmp = makeTempDir('autonomy-diary-')
  const homeDir = join(tmp.dir, 'home')
  const env = startPlugin({
    dir: tmp.dir,
    cfg: { enabled: true, dryRun: true, home: { enabled: true, cwd: homeDir } },
    services: withServices({ persona: mockPersona({ selfId: 'self:test-diary-append' }), memory: mockMemory() }),
    clock: makeClock('2026-11-08T18:00:00+08:00'),
  })
  t.after(() => { env.cleanup(); tmp.cleanup() })
  const tool = env.registered.find((r) => r.name === 'dy_life_diary_append')
  assert.ok(tool, '工具必须注册')
  const r = JSON.parse((await tool.execute({ text: 'x' }, { agent: { session: { header: { id: 'x', cwd: '/tmp/other' } } } })).detail)
  assert.equal(r.ok, false)
  assert.match(String(r.error ?? ''), /只有主人或她的家/)
})

// ─────────────── C2：真接缝（真适配层 + 假 service），不是打在 mock 上 ───────────────
// 为什么需要这一组：③ 的用例把「服务拒绝」模拟在 `memory.saveDiary` 上，而真实链路里
// 「服务 → 适配层 `lib/io/memory.js` → appendDiary」中间那一层曾经用 `.catch(() => fallback)`
// 把错误码吞成 null ⇒ 对外只剩 SAVE_FAILED。只测 mock 永远发现不了。

test('C2 真接缝：服务抛的 coded error 必须原样到 appendDiary（E_PERMISSION / E_INVALID_ARG / E_BUSY）', async () => {
  for (const code of ['E_PERMISSION', 'E_INVALID_ARG', 'E_BUSY']) {
    const svc = { saveDiary: async () => { throw Object.assign(new Error(`${code}: 假服务拒绝`), { code }) } }
    const memory = createMemoryAdapter({ getService: () => svc, log: null })
    const r = await appendDiary({ memory, text: 'x', now: NOW })
    assert.equal(r.ok, false)
    assert.equal(r.code, code, `服务抛的 ${code} 必须原样到调用方（实际 ${JSON.stringify(r)}）`)
    assert.match(String(r.error ?? ''), new RegExp(code))
  }
  // 返回体式拒绝也走同一条接缝：service 返回 {ok:false, code} ⇒ 适配层不许折成 SAVE_FAILED
  const refuse = { saveDiary: async () => ({ ok: false, code: 'E_INVALID_ARG', error: 'saveDiary：text 不能为空' }) }
  const r = await appendDiary({ memory: createMemoryAdapter({ getService: () => refuse, log: null }), text: 'x', now: NOW })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'E_INVALID_ARG', `返回体式拒绝的错误码也必须原样透出（实际 ${JSON.stringify(r)}）`)
})

test('C2 真接缝：3s 超时 ⇒ SAVE_FAILED（结果未知，不是"服务拒绝"）', async () => {
  const memory = createMemoryAdapter({ getService: () => ({ saveDiary: () => new Promise(() => {}) }), log: null })
  // 适配层的超时 timer 是 unref 的（不许把宿主进程吊住）⇒ 本测试要自己撑住事件循环
  const keep = setTimeout(() => {}, 6_000)
  const t0 = Date.now()
  let r
  try {
    r = await appendDiary({ memory, text: 'x', now: NOW })
  } finally {
    clearTimeout(keep)
  }
  const ms = Date.now() - t0
  assert.equal(r.ok, false)
  assert.equal(r.code, 'SAVE_FAILED', `超时必须归 SAVE_FAILED（实际 ${JSON.stringify(r)}）`)
  assert.match(String(r.error ?? ''), /超时/)
  assert.ok(ms >= 2_800 && ms < 6_000, `超时应在 ~3000ms 触发，实际 ${ms}ms`)
})

// ─────────────── C5：接线锁（本项目历史事故形态：E1 的 RC4）───────────────
// 实测过的两种「改了等于没改」：① 工具层去掉 `await` ⇒ 全量仍绿、工具层返回 {"ok":true,"detail":"{}"}；
// ② `lib/index.js` 接线去掉 `memory` ⇒ 全量仍绿、生产静默返回 UNAVAILABLE。

const LOCK_MARK = Object.freeze({ ok: true, id: 'LOCK-ID-x1', date: '2026-11-08', seq: 7, path: '/fake-diary/2026-11-08/180000-07.md', bytes: 4242 })

/** 起一个实例：memory 服务的 `saveDiary` 返回可辨识对象（走真适配层 + 真工具注册） */
async function openDiaryPlugin(prefix) {
  const { startPlugin, withServices, makeClock, makeTempDir, mockPersona, mockMemory } = await import('./helpers.mjs')
  const { join } = await import('node:path')
  const tmp = makeTempDir(prefix)
  const homeDir = join(tmp.dir, 'home')
  const env = startPlugin({
    dir: tmp.dir,
    cfg: { enabled: true, dryRun: true, home: { enabled: true, cwd: homeDir } },
    services: withServices({
      persona: mockPersona({ selfId: 'self:test-c5-lock' }),
      memory: { ...mockMemory(), saveDiary: async () => ({ ...LOCK_MARK }) },
    }),
    clock: makeClock('2026-11-08T18:00:00+08:00'),
  })
  return { env, tmp, homeDir }
}

test('C5 锁①：工具层必须 await —— 最终 detail 是已 resolve 的值，不是 Promise 包裹', async (t) => {
  const { env, tmp, homeDir } = await openDiaryPlugin('autonomy-c5-await-')
  t.after(() => { env.cleanup(); tmp.cleanup() })
  const tool = env.registered.find((r) => r.name === 'dy_life_diary_append')
  assert.ok(tool, '工具必须注册')
  const res = await tool.execute({ text: '探针正文' }, { agent: { session: { header: { id: 'home-1', cwd: homeDir } } } })
  assert.equal(res.ok, true)
  assert.notEqual(res.detail, '{}', 'detail 是 "{}" ⇒ pack 包住的是 Promise（工具层漏了 await，静默成功）')
  const body = JSON.parse(res.detail)
  assert.equal(body.id, LOCK_MARK.id, `detail 必须是记忆层已 resolve 的返回体（实际 ${res.detail}）`)
  assert.equal(body.file, LOCK_MARK.path, 'file 必须是 path 映射过来的真值')
  assert.equal(body.seq, LOCK_MARK.seq)
})

test('C5 锁②：api.diaryAppend 接线把 memory 传进去了（行为锁）', async (t) => {
  const { env, tmp } = await openDiaryPlugin('autonomy-c5-wire-')
  t.after(() => { env.cleanup(); tmp.cleanup() })
  const r = await env.api.diaryAppend({ text: '探针正文' })
  assert.equal(r.ok, true, `接线漏了 memory ⇒ appendDiary 直接返回 UNAVAILABLE（实际 ${JSON.stringify(r)}）`)
  assert.equal(r.id, LOCK_MARK.id, `返回体必须来自记忆层（实际 ${JSON.stringify(r)}）`)
  assert.equal(r.file, LOCK_MARK.path)
})

// 绑定级匹配器：只认「是不是 appendDiary/listDiary 的实参」，不认"文件里有没有 memory 这个词"。
// （pitfalls §0.11：静态闸门只认词在不在 = 可被 null / '' / 注释空转）
const WIRING_CALL_RE = /\b(?:appendDiary|listDiary)\(\s*\{([^}]*)\}/
function wiringArgNames(line) {
  const m = String(line ?? '').match(WIRING_CALL_RE)
  if (!m) return null
  return m[1].split(',').map((s) => s.trim()).filter(Boolean)
}
function wiringLineOf(src, key) {
  const hits = String(src).split('\n').filter((l) => new RegExp(`^\\s*${key}\\s*:`).test(l))
  return { line: hits[0] ?? null, count: hits.length }
}

test('C5 锁②（绑定级）：lib/index.js 的两条日记接线实参里必须有裸标识符 memory', () => {
  const src = readFileSync(fileURLToPath(new URL('../lib/index.js', import.meta.url)), 'utf8')
  for (const [key, fn] of [['diaryAppend', 'appendDiary'], ['diaryRead', 'listDiary']]) {
    const { line, count } = wiringLineOf(src, key)
    assert.equal(count, 1, `lib/index.js 必须恰好一处 ${key} 接线（实际 ${count}）`)
    const args = wiringArgNames(line)
    assert.ok(args, `${key} 接线必须在本行把对象实参交给 ${fn}(...)：${line}`)
    assert.ok(args.includes('memory'), `${key} 的 ${fn} 实参里必须含 memory（实际实参：${JSON.stringify(args)}）`)
  }
})

test('C5 锁②自检：匹配器必须判红「memory 不在实参里」的写法（防闸门变装饰）', () => {
  const RED = [
    '    diaryAppend: (payload) => appendDiary({ ...payload }),',
    '    diaryAppend: (payload) => appendDiary({ ...payload }), // memory',
    '    diaryAppend: (payload) => { const memory = null; return appendDiary({ ...payload }) },',
    '    diaryAppend: (payload) => appendDiary({ memory: null, ...payload }),', // 传 null 等于没传（词在场，语义空转）
  ]
  const GREEN = [
    '    diaryAppend: (payload) => appendDiary({ memory, ...payload }),',
    '    diaryRead: (payload) => listDiary({ memory, ...payload }),',
  ]
  for (const l of RED) {
    const args = wiringArgNames(l)
    const hasBareMemory = Array.isArray(args) && args.some((a) => /^memory$/.test(a))
    assert.ok(!hasBareMemory, `自检失败：这行必须判红 —— ${l}`)
  }
  for (const l of GREEN) {
    const args = wiringArgNames(l)
    assert.ok(args && args.includes('memory'), `自检失败：这行必须判绿 —— ${l}`)
  }
})

