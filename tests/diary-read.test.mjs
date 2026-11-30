/**
 * 只读日记（`dy_life_diary_read`）—— **E4 收口后的口径**。
 *
 * 收口前：autonomy 直接 `readdir/readFile` 日记目录（越界 #2）；
 * 收口后：走记忆层服务 `dyMemory.listDiary`，语义（limit 钳制 / maxChars 截断 / 日期校验 /
 * 跳非日期目录 / frontmatter / 错误码）全部由记忆层负责。
 *
 * ⇒ 本文件**不再**验证磁盘语义（那部分搬到 memory 的
 *   `tests/diary-list-parity.test.mjs`，在**真实日记目录**上与旧实现逐字段对拍），
 *   只钉三件事：
 *   ① 委托：参数原样透传、返回值原样返回（对外行为不变）；
 *   ② 降级：服务不可用 / 抛错 ⇒ `UNAVAILABLE` / `READ_FAILED`，不抛、不假成功；
 *   ③ 静态闸门：`lib/run/diary-read.js` **不许再 import 任何 fs 模块**（反向控制的判定点）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { listDiary } from '../lib/run/diary-read.js'

const SRC = readFileSync(fileURLToPath(new URL('../lib/run/diary-read.js', import.meta.url)), 'utf8')

test('diary-read / 参数原样透传、返回值原样返回（对外行为不变）', async () => {
  const calls = []
  const payload = { ok: true, count: 1, date: null, limit: 3, maxChars: 1200, entries: [{ id: 'x', text: '正文' }] }
  const memory = { readDiary: async (q) => { calls.push(q); return payload } }
  const r = await listDiary({ memory, date: '2026-11-08', limit: 5, maxChars: 400 })
  assert.deepEqual(calls, [{ date: '2026-11-08', limit: 5, maxChars: 400 }], '参数必须原样透传给记忆层')
  assert.deepEqual(r, payload, '返回必须与记忆层给的对象逐字段相同（不得加工）')
  assert.equal(JSON.stringify(r), JSON.stringify(payload), '连字段顺序都不许变')
})

test('diary-read / 默认参数也透传（date=null，limit/maxChars 交给记忆层钳制）', async () => {
  const calls = []
  const memory = { readDiary: async (q) => { calls.push(q); return { ok: false, code: 'NO_ENTRIES', limit: 3, maxChars: 1200 } } }
  const r = await listDiary({ memory })
  assert.deepEqual(calls, [{ date: null, limit: undefined, maxChars: undefined }])
  assert.equal(r.code, 'NO_ENTRIES')
})

test('diary-read / 服务不可用 → UNAVAILABLE（不抛、不假装成功）', async () => {
  assert.equal((await listDiary({ memory: null })).code, 'UNAVAILABLE')
  assert.equal((await listDiary({ memory: {} })).code, 'UNAVAILABLE')
})

test('diary-read / 服务抛错 → READ_FAILED（错误信息带上，且不抛到调用方）', async () => {
  const memory = { readDiary: async () => { throw Object.assign(new Error('E_PERMISSION: 不在读白名单'), { code: 'E_PERMISSION' }) } }
  const r = await listDiary({ memory })
  assert.equal(r.ok, false)
  assert.match(String(r.error ?? ''), /读白名单/, `应保留服务错误信息，实际：${JSON.stringify(r)}`)
})

// —— 静态闸门（RT-70 P2-1 升级版）——
// 旧写法只认单引号 `from 'node:fs'` + 三个同步调用名 ⇒ 下面两个真实绕过都全绿（RT-70 实测）：
//   M3 `import { promises as fsp } from "node:fs"` + `await fsp.readdir(...)`
//   M4 `import * as nodefs from 'fs'` + `nodefs.readdir(...)`
// 所以改成：① 说明符变体（单双引号 / 裸 fs / 动态 import / require / createRequire）；② 调用写法
// （*Sync 与 promises 形态、任何别名变量 `.read*`)；③ 闸门自带红样例自检（pitfalls §0.11）。
//
// ⚠ 与主控存档原文的一处必要偏差（实测驱动，非口味问题）：存档版 `CALL_RE` 里裸词分支写的
// `\b(?:readFileSync|…|readFile|readdir)\b` 会把**注释里的散文**判成读盘 —— `lib/run/diary-read.js`
// 头部本来就有「autonomy 直接 `readdir/readFile` 属于越界 #2」这句话，于是闸门**把自己判红**（实测见报告 §RC）。
// 修法：裸词必须带**调用括号**才算调用（`readdir(` / `readFileSync(`），同时补一条「散文不算调用」的反向自检，
// 免得有人为了让它变绿又退回"单词在不在"的写法（那正是 pitfalls §0.11 的口子）。
const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"](?:node:)?fs(?:\/promises)?['"]/
const REQUIRE_ESM_RE = /\bcreateRequire\b|\bmodule\s*\.\s*require\b/
const CALL_RE = /\b[A-Za-z_$][\w$]*\s*\.\s*(?:promises\s*\.\s*)?(?:readFile|readdir|stat|lstat|open|createReadStream)\b|\b(?:readFileSync|readdirSync|statSync|lstatSync|openSync)\s*\(|\b(?:readFile|readdir)\s*\(|\bchmodSync\s*\(/
const DIR_CONST_RE = /DIARY_APPEND_ROOT/

const violations = (src) => [
  ...(SPECIFIER_RE.test(src) ? ['fs 说明符（单双引号/裸 fs/动态 import/require）'] : []),
  ...(REQUIRE_ESM_RE.test(src) ? ['createRequire / module.require'] : []),
  ...(CALL_RE.test(src) ? ['读盘调用（*Sync / promises / 别名变量 .read*）'] : []),
  ...(DIR_CONST_RE.test(src) ? ['日记目录常量 DIARY_APPEND_ROOT'] : []),
]

test('静态闸门：本文件不再直接读盘（说明符变体 + 调用写法 + createRequire 全覆盖）', () => {
  assert.deepEqual(violations(SRC), [], `lib/run/diary-read.js 不许读盘：${JSON.stringify(violations(SRC))}`)
})

test('静态闸门自检：RT-70 抓到的两种真实绕过必须判红（防闸门自己写错）', () => {
  const M3 = `import { promises as fsp } from "node:fs"\nawait fsp.readdir('/x')`
  const M4 = `import * as nodefs from 'fs'\nnodefs.readdir('/x')`
  const M5 = `const { readdirSync: rd } = await import("node:fs")`
  const M6 = `const fsm = createRequire(import.meta.url)('node:fs')`
  for (const [name, src] of [['M3', M3], ['M4', M4], ['M5', M5], ['M6', M6]]) {
    assert.notDeepEqual(violations(src), [], `自检失败：${name} 必须被判红，实际没认出来（闸门是装饰）`)
  }
})

test('静态闸门自检（反向）：注释里提到 readdir/readFile 不算读盘（否则闸门会把自己判红）', () => {
  const prose = [
    '// autonomy 直接 `readdir/readFile` 属于越界 #2，现在只走记忆层服务',
    '* - 本文件不 import 任何 `node:fs`；只 readFile/readdir 语义由记忆层负责',
  ]
  for (const src of prose) {
    assert.deepEqual(violations(src), [], `散文被误判成读盘：${JSON.stringify(violations(src))}`)
  }
})
