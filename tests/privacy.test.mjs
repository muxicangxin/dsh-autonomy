/**
 * 隐私守卫：本插件目录里不允许出现真实账号标识（QQ 号 / 手机号 / 抖音号）。
 *
 * 为什么改成 sha256（本轮脱敏）：上一版把真号拆成两段再 `join('')`，注释写「磁盘上不会出现
 * 连续的完整号码」——**那句话是错的**：拆两段再 join，读者一眼就能拼回来，
 * 仓库一旦公开，守卫自己就是最后一个泄露源（项目 pitfalls §1：为检测泄漏把真值写进仓库）。
 * 现在守卫里只留 sha256，扫描方式是「抽候选数字 token → 算 sha256 → 比对」，
 * 报错只给 `路径 → sha256:前 12 位`，**不回显号码**；判据（哪 4 类号）一条没少。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const sha = (token) => createHash('sha256').update(String(token), 'utf8').digest('hex')

/** 只存 sha256：主人 QQ / 绑定手机 / 主人抖音号 / 她的抖音号。 */
const FORBIDDEN_SHA256 = [
  '2fc202dc8ce1d098abc9ffaca4fd4cae62feb314596c93e6a5f523d3abfb4877', // 主人 QQ
  'c8839710169f6078e6f5c461a63283c4bd0f9c06f2f64033dc8ffdd11d0dd15a', // 绑定手机
  '816be7be2db8c155b0acd55cc54463f8a9b24c470f8f13d430cd82a655d08934', // 主人抖音号
  'f78f2d0225c209408dbc3033d6e24fb7b7b74d5aa3ea147bc10c6e0c121af68c', // 她的抖音号
]

/** 抽候选：≥9 位数字串的全长与 9~12 位子串（真号被拼进更长的串里也能命中）。 */
function* digitTokens(text) {
  for (const m of String(text).matchAll(/\d{9,}/g)) {
    const run = m[0]
    for (let len = 9; len <= Math.min(run.length, 12); len += 1) {
      for (let i = 0; i + len <= run.length; i += 1) yield run.slice(i, i + len)
    }
  }
}

/** 命中只回 `sha256:前 12 位`（不打印号码）。 */
function scanText(text, banned) {
  const s = String(text)
  const hits = []
  const seen = new Set()
  for (const token of digitTokens(s)) {
    const h = sha(token)
    if (!banned.has(h)) continue
    if (seen.has(h)) continue
    seen.add(h)
    hits.push(`sha256:${h.slice(0, 12)}…`)
  }
  return hits
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (/\.(js|mjs|cjs|json|md|yml|yaml|txt)$/.test(name)) out.push(p)
  }
  return out
}

const BANNED = new Set(FORBIDDEN_SHA256.map((h) => String(h).toLowerCase()))

test('隐私：插件目录内没有真实 QQ / 手机 / 抖音号', () => {
  const files = walk(ROOT)
  assert.ok(files.length > 10, '应该扫到代码与文档')

  const hit = []
  for (const f of files) {
    for (const h of scanText(readFileSync(f, 'utf8'), BANNED)) hit.push(`${f.replace(ROOT, '')} → ${h}`)
  }
  assert.deepEqual(hit, [], `发现真实账号标识（脱敏输出，按路径去原文看）：\n${hit.join('\n')}`)
})

test('装置自检：假号码必须被本守卫判红，正常内容零误伤（防匹配器写错 → 守卫永远绿）', () => {
  const FAKE = ['456', '789012'].join('')
  const fakeBanned = new Set([sha(FAKE)])
  for (const src of [`const qq = '${FAKE}'`, `const d = '/sdcard/DSHA/渠道/qq-群/${FAKE}'`, `person:contact:qq:group:${FAKE}`]) {
    assert.ok(scanText(src, fakeBanned).length >= 1, `假号码必须被判红：${src.replace(/\d/g, '#')}`)
  }
  for (const src of ["const qq = '10000000101'", 'const at = 1795826993359', "const ok = '123' + '456789'"]) {
    assert.deepEqual(scanText(src, fakeBanned), [], `正常内容被误伤：${src}`)
  }
  for (const h of FORBIDDEN_SHA256) assert.match(h, /^[0-9a-f]{64}$/, `黑名单条目必须是 sha256：${h}`)
  assert.equal(new Set(FORBIDDEN_SHA256).size, FORBIDDEN_SHA256.length, '黑名单不许有重复条目')
})

test('隐私：契约要求用占位符，不用真实号', () => {
  const cfg = readFileSync(join(ROOT, 'lib/config.js'), 'utf8')
  // 插件不硬编码任何 owner 标识；owner 相关内容只应出现在测试/文档的占位形式里
  assert.ok(!/ownerQQ|ownerPhone|QQ号\s*[:：]\s*\d{6,}/.test(cfg), 'config.js 不该硬编码 owner 号码')
})
