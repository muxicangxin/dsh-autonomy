/**
 * 脱敏静态闸门（本轮新建）
 *
 * 为什么非有不可：autonomy 之前**完全没有脱敏闸门**——真值（主人/她自己的抖音昵称、
 * 一个真人昵称、几个真实 QQ 号）在 lib 注释、README 与测试夹具里裸奔也没人管。
 *
 * 四层判据：
 *   ① **候选 token**：≥9 位数字串的全长 + 9~12 位子串；uuid 裸形 + `self:` 形。
 *   ② **分片重建**：相邻数字片（窗口 200 字符）相拼 / 相加 —— 专治「把真值拆两段写」。
 *   ③ **sha256 黑名单**：固定表（HISTORICAL，源已脱敏 / 已不可推导的历史真值）
 *      ∪ **真源推导**（profile 的 owner 身份 + selfId、/root/.dsh/sessions、/sdcard/DSHA/渠道/*）。
 *   ④ **中文显示名**：2~6 字中文子串算 sha256 比对（抓昵称；数字/邮箱/uuid 三类 token 看不见它）。
 *
 * 两条纪律（照项目 pitfalls §1 / §0.14）：
 *   · 黑名单**只存 sha256**，报错只打印 `file:line + 哈希前 12 位`，绝不回显命中词；
 *   · **fail-closed**：真源不可读默认红，唯一逃生口 `DY_DESENSITIZE_ALLOW_MISSING_TRUTH=1`
 *     （先打印原因再跳过）。不许把「推导为空」当通过。
 *
 * 写法与 `dsh-memory-core/tests/desensitize.test.mjs` 的升级版一致（纯脚本、无 node:test），
 * 这样它作为一个测试文件只算 1 条用例，不改变既有用例计数口径。
 */
import assert from 'node:assert'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const sha = (token) => createHash('sha256').update(String(token), 'utf8').digest('hex')

/** 固定黑名单：`[sha256, 类别]`。类别只描述「是哪一类」，不写值、不写能反推值的提示。 */
const HISTORICAL_SHA256 = [
  ['2fc202dc8ce1d098abc9ffaca4fd4cae62feb314596c93e6a5f523d3abfb4877', 'owner.qq'], // 主人 QQ（profile owner.identities.qq，当前真源仍在）
  ['4ba626100ce6bf4a121584b909a241790cb4d18f0c59db07ce81c839e3a758c0', 'self.qq'], // 她自己的 QQ（桥登录号；桥源已脱敏 ⇒ 已无当前真源，HISTORICAL）
  ['62d79ebf51e5a22728c39544ca36a3f85ba96972f7428b75e5951e7961cbebe2', 'group.qq'], // 一个真实 QQ 群号（HISTORICAL）
  ['0bf4ec6f00b5d5eddfa9b3eb768a2ea72b9fc4fb86bd407bb3a554d7970e1017', 'group.member.qq'], // 一个真实群成员 QQ（HISTORICAL）
  ['d6164c630e5140ab65d56e78cb9e229f6f86b6a5dc91b78f24743f1e8458e6cb', 'self.uuid'], // selfId 的 uuid 段（裸形）
  ['ed8a149de0cacb2f73f294a6f3aca1432822f6089fedee4f534a879b29ea3d59', 'self.uuid.self:'], // 同一 uuid 的 `self:` 形态
  ['ce9ad0d7295fd309b60f42e9bda4ab082696c01d3013724fc9ee64f0b309c9d5', 'private.qq'], // 一个真人好友的 QQ（本机有他的私聊房）
  ['1271bf925b18a80e88dcf182a223404d8722a10cccf4a24405099305eb120412', 'private.qq'], // 一个私聊房号，同时也是某邮箱前缀
  ['26d39a3c9bdff9a0159ef696285226f96a5f1cf2875dc3cc6fcc1b69b6d07f11', 'group.qq'], // 一个真实 QQ 群号（HISTORICAL）
  ['816be7be2db8c155b0acd55cc54463f8a9b24c470f8f13d430cd82a655d08934', 'owner.douyin'], // 主人抖音号
  ['f2b4439a1319cc98159ddbe35b92821b21823c3d6d75a5970ad432a8bf0d22d0', 'email'], // 一个真实邮箱（私聊房号拼出来的）
  ['866893375e9710a4e7989f91a7be9b1aa2d8a24ca424c7737f24fb41b65b49fa', 'email'], // 主人邮箱（由 QQ 拼出来的那个）
  ['3804ce035a8a6e8c81b85ba071c6d4a2834f8c5b06442507d56904850c67f371', 'email'], // 主人邮箱（另一个地址）
]

/** 中文显示名黑名单（sha256；明文不落仓库）。 */
const DISPLAY_NAME_SHA256 = [
  '8588b83db3029a1f769f4ee9e2469834f76f19f1d6b6f0561d087a7e1df03936', // 真·主人抖音昵称（3 字）
  '1f70438dfd578f63aa03377386067a8c132519542b025d33d2abc6109163373d', // 真·她自己的抖音昵称（2 字）
  '4e90448e828ef7d1828c7ee86618fa041c5e3d6ab6d0a871245505734fa85e84', // 真·一个真人昵称（2 字）
]
const DISPLAY_NAME_BLACKLIST = new Set(DISPLAY_NAME_SHA256.map((h) => String(h).toLowerCase()))

/* ── 真源推导（默认读生产真源；路径可被 env 覆盖，方便端到端造「源不可读」）────── */

const PROFILE_YML = process.env.DY_DESENSITIZE_PROFILE ?? '/root/.dsh/profiles/web/cordis.patch.yml'
const SESSIONS_DIR = process.env.DY_DESENSITIZE_SESSIONS ?? '/root/.dsh/sessions'
const CHANNELS_DIR = process.env.DY_DESENSITIZE_CHANNELS ?? '/sdcard/DSHA/渠道'
const ALLOW_MISSING_ENV = 'DY_DESENSITIZE_ALLOW_MISSING_TRUTH'
const allowMissingTruth = () => process.env[ALLOW_MISSING_ENV] === '1'

const NUM_TOKEN_RE = /(?<!\d)\d{9,12}(?!\d)/g
const EMAIL_TOKEN_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const UUID_TOKEN_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

function tokensOf(text) {
  const s = String(text)
  const out = new Set()
  for (const m of s.matchAll(new RegExp(NUM_TOKEN_RE.source, 'g'))) out.add(m[0])
  for (const m of s.matchAll(new RegExp(EMAIL_TOKEN_RE.source, 'g'))) out.add(m[0])
  for (const m of s.matchAll(new RegExp(UUID_TOKEN_RE.source, 'gi'))) {
    const u = m[0].toLowerCase()
    out.add(u)
    out.add(`self:${u}`)
  }
  return out
}

function deriveTruth() {
  const missing = []
  const tokens = new Set()
  const add = (set) => { for (const t of set) tokens.add(t) }

  try {
    const yml = readFileSync(PROFILE_YML, 'utf8')
    for (const m of yml.matchAll(/"[^"\n]*"/g)) add(tokensOf(m[0]))
    for (const t of tokensOf(yml)) if (t.includes('@') || t.length > 20) tokens.add(t)
  } catch (e) {
    missing.push({ klass: 'profile', from: PROFILE_YML, reason: e.code ?? e.message })
  }

  try {
    for (const name of readdirSync(SESSIONS_DIR)) add(tokensOf(name))
  } catch (e) {
    missing.push({ klass: 'env.sessions', from: SESSIONS_DIR, reason: e.code ?? e.message })
  }

  try {
    for (const sub of readdirSync(CHANNELS_DIR)) {
      add(tokensOf(sub))
      let kids = []
      try { kids = readdirSync(join(CHANNELS_DIR, sub)) } catch { continue }
      for (const name of kids) add(tokensOf(name))
    }
  } catch (e) {
    missing.push({ klass: 'env.channels', from: CHANNELS_DIR, reason: e.code ?? e.message })
  }

  return { tokens, missing }
}

/** fail-closed 的唯一判据点：默认 fail；只有显式 env 才 skip。 */
function decideMissingTruth({ missing, allow = allowMissingTruth() }) {
  if (!missing.length) return { mode: 'none', message: '' }
  const detail = missing.map((m) => `  · ${m.klass} ← ${m.from}（${m.reason}）`).join('\n')
  const message = [
    '[脱敏] 真源不可读，无法断言「黑名单 ⊇ 真源」——默认必须红（fail-closed）：',
    detail,
    `确实要跑请显式设 ${ALLOW_MISSING_ENV}=1（会先打印上面这段原因再跳过该真源）；`,
    '不许把「推导为空」当成通过：那等于闸门变装饰。',
  ].join('\n')
  return { mode: allow ? 'skip' : 'fail', message }
}

/* ── 候选 / 分片 / 扫描 ─────────────────────────────────────────────────── */

/** 抽候选：≥9 位数字串的全长与其 9~12 位子串 + uuid（bare / self: 两种形态） */
function* candidates(text) {
  const s = String(text)
  for (const m of s.matchAll(/\d{9,}/g)) {
    const run = m[0]
    for (let len = 9; len <= Math.min(run.length, 12); len += 1) {
      for (let i = 0; i + len <= run.length; i += 1) yield { token: run.slice(i, i + len), index: m.index + i }
    }
  }
  for (const m of s.matchAll(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g)) {
    const bare = m[0].toLowerCase()
    yield { token: bare, index: m.index }
    yield { token: `self:${bare}`, index: m.index }
  }
}

/**
 * 分片重建：相邻数字片（间隔 ≤200 字符）相拼 / 数值相加。
 * 窗口取 200 是为了覆盖「同一行相邻」「相邻两行」「隔着几个标识符」的拆法；
 * 配对只与少量 sha256 比较，误报面≈0，用 MAX_PAIRS 兜住极端文件。
 */
function* fragments(text) {
  const s = String(text)
  const runs = [...s.matchAll(/\d{1,12}/g)].map((m) => ({ digits: m[0], start: m.index, end: m.index + m[0].length }))
  const MAX_PAIRS = 20000
  let pairs = 0
  for (let i = 0; i < runs.length; i += 1) {
    for (let j = i + 1; j < runs.length; j += 1) {
      const a = runs[i]
      const b = runs[j]
      if (b.start - a.end > 200) break
      if (++pairs > MAX_PAIRS) return
      const concat = a.digits + b.digits
      if (concat.length >= 9 && concat.length <= 12) yield { token: concat, index: a.start }
      const sum = String(Number(a.digits) + Number(b.digits))
      if (sum.length >= 9 && sum.length <= 12) yield { token: sum, index: a.start }
    }
  }
}

/** 命中返回「行号 + hash 前 12 位 + 脱敏行」（不打印真值）。 */
function scanText(text, banned) {
  const s = String(text)
  const lines = s.split('\n')
  const hits = []
  const seen = new Set()
  for (const { token, index } of [...candidates(s), ...fragments(s)]) {
    const h = sha(token)
    if (!banned.has(h)) continue
    const lineNo = s.slice(0, index).split('\n').length
    if (seen.has(`${lineNo}:${h}`)) continue
    seen.add(`${lineNo}:${h}`)
    hits.push({
      lineNo,
      hashHead: h.slice(0, 12),
      maskedLine: String(lines[lineNo - 1] ?? '')
        .replace(/[0-9a-fA-F]{6,}/g, (m) => '#'.repeat(m.length))
        .replace(/\d/g, '#')
        .trim()
        .slice(0, 160),
    })
  }
  return hits.sort((x, y) => x.lineNo - y.lineNo)
}

/**
 * CJK 分片重建：相邻两个中文段（间隔 ≤200 字符）拼起来，跨边界的那几个 2–6 字子串也参与比对。
 * 专治「把昵称拆成两段再拼」的写法（两个字符串字面量相加 / 模板字符串）—— 只扫单段会漏。
 */
function* nameFragmentWindows(text) {
  const s = String(text)
  const runs = [...s.matchAll(new RegExp(CJK_RUN_RE.source, 'g'))].map((m) => ({ t: m[0], a: m.index, b: m.index + m[0].length }))
  for (let i = 0; i + 1 < runs.length; i += 1) {
    const L = runs[i]
    const R = runs[i + 1]
    if (R.a - L.b > 200) continue
    yield { joined: L.t + R.t, boundary: L.t.length, at: L.a }
  }
}

/** 中文显示名扫描：每个 CJK 连续段切成 2~6 字子串，逐个算 sha256 比对；返回里不含命中词。 */
const CJK_RUN_RE = /[\u4e00-\u9fff]+/g
function scanNames(text, banned = DISPLAY_NAME_BLACKLIST) {
  const s = String(text)
  const hits = []
  const seen = new Set()
  for (const m of s.matchAll(new RegExp(CJK_RUN_RE.source, 'g'))) {
    const run = m[0]
    for (let len = 2; len <= Math.min(6, run.length); len += 1) {
      for (let i = 0; i + len <= run.length; i += 1) {
        const h = sha(run.slice(i, i + len))
        if (!banned.has(h)) continue
        const at = m.index + i
        if (seen.has(`${at}:${h}`)) continue
        seen.add(`${at}:${h}`)
        hits.push({ lineNo: s.slice(0, at).split('\n').length, hashHead: h.slice(0, 12) })
      }
    }
  }
  // 分片重建：跨「相邻两段中文」边界的子串
  for (const { joined, boundary, at } of nameFragmentWindows(s)) {
    for (let len = 2; len <= 6; len += 1) {
      for (let st = Math.max(0, boundary - len + 1); st < boundary && st + len <= joined.length; st += 1) {
        const h = sha(joined.slice(st, st + len))
        if (!banned.has(h)) continue
        const pos = at + st
        if (seen.has(`${pos}:${h}`)) continue
        seen.add(`${pos}:${h}`)
        hits.push({ lineNo: s.slice(0, pos).split('\n').length, hashHead: h.slice(0, 12) })
      }
    }
  }
  return hits.sort((x, y) => x.lineNo - y.lineNo)
}

// `logs` / `raw` / `base` 是运行期产物目录（会被别的测试写到），扫它们只会让结果随运行顺序抖动。
const SKIP_DIRS = new Set(['node_modules', 'ort', 'logs', 'raw', '.git', '.cache', 'tmp', 'base'])
// `.bak-20261106-154205` 这类备份是**带扩展名**的（`home.js.bak-…`），只写 `\.bak\.\d+$` 会漏扫
// ⇒ 连同 `-` 分隔的备份一起扫（R4 已把构建树里那个 77 KB 的 `lib/run/home.js.bak-*` 删掉，
//   **扫描规则故意保留**：公开仓不该有备份，但闸门要能抓「将来又混进来一个」）。
const SCAN_EXT = /\.(mjs|js|json|md|yml|yaml|py|sh|txt)$/

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (SCAN_EXT.test(name) || /\.bak[-.]\d[\d-]*$/.test(name)) out.push(p)
  }
  return out
}

const files = walk(ROOT)
assert.ok(files.length > 20, `[脱敏] 扫描文件太少，可能路径不对：${files.length}`)
assert.ok(
  files.some((f) => f.startsWith(join(ROOT, 'lib') + '/')),
  '[脱敏] lib/** 必须被扫到',
)
assert.ok(
  files.some((f) => f.startsWith(join(ROOT, 'tests') + '/')),
  '[脱敏] tests/** 必须被扫到',
)
assert.ok(
  files.some((f) => /README\.md$|\.yml$/.test(f)),
  '[脱敏] 文档 / 配置类文件也必须被扫到（真值常藏在 README 与 cordis.patch.yml 里）',
)
const relPath = (f) => f.replace(ROOT + '/', '')

/* ── 真源缺失 ⇒ 默认红（fail-closed）─────────────────────────────────────── */
const DERIVED = deriveTruth()
{
  const d = decideMissingTruth({ missing: DERIVED.missing })
  if (d.mode === 'fail') assert.fail(d.message)
  if (d.mode === 'skip') console.warn(d.message)
  assert.ok(DERIVED.tokens.size > 0, '[脱敏] 真源推导出 0 个 token —— 说明解析写错了（不许当通过）')
}

const BANNED = new Set([...HISTORICAL_SHA256.map(([h]) => h), ...[...DERIVED.tokens].map(sha)])

/* ── 全仓扫描：真实标识 + 中文显示名 ─────────────────────────────────────── */
{
  const tokenHits = []
  const nameHits = []
  for (const f of files) {
    const text = readFileSync(f, 'utf8')
    for (const h of scanText(text, BANNED)) {
      tokenHits.push(`${relPath(f)}:${h.lineNo}  sha256=${h.hashHead}…  ${h.maskedLine}`)
    }
    for (const h of scanNames(text)) nameHits.push(`${relPath(f)}:${h.lineNo}  sha256=${h.hashHead}…`)
  }
  assert.deepEqual(
    tokenHits,
    [],
    `[脱敏] 源码/测试/README/配置里不得出现真实标识（数字 / 邮箱 / uuid；已脱敏输出，按行号去原文看）：\n${tokenHits.join('\n')}`,
  )
  assert.deepEqual(
    nameHits,
    [],
    `[脱敏] 不得出现真实中文显示名（只给 file:line + 哈希前 12 位，不回显命中词）：\n${nameHits.join('\n')}`,
  )
  console.log(
    `[e9] autonomy：扫描 ${files.length} 个文件，黑名单 ${BANNED.size} 条（固定 ${HISTORICAL_SHA256.length} + 真源推导 ${DERIVED.tokens.size}）`
      + ` + 显示名 ${DISPLAY_NAME_BLACKLIST.size} 条，命中 0`,
  )
}

/* ── 装置自检：假真值必须判红、正常内容零误伤（匹配器写错时闸门会永远绿）──── */
{
  const FAKE = ['999', '888', '777'].join('')
  const FAKE_NAME = '甲乙' + '丙丁' // 自造，非任何真人昵称
  const fakeBanned = new Set([sha(FAKE), sha(FAKE_NAME), sha('甲乙丙丁戊')])
  for (const src of [
    `const qq = '${FAKE}'`,
    `const dir = '/sdcard/DSHA/渠道/qq-群/${FAKE}'`,
    `person: person:contact:qq:group:${FAKE}`,
    `const d = '/sdcard/DSHA/渠道/douyin/${FAKE}'`,
  ]) {
    assert.ok(scanText(src, fakeBanned).length >= 1, `[脱敏] 假真值必须被判红：${src.replace(/\d/g, '#')}`)
  }
  for (const src of [
    `const x = '999' + '888777'`,
    `const y = '999'+'888777'`,
    `const z = [999, 888777]`,
    `const a = 999\nconst b = 888777`,
  ]) {
    assert.ok(scanText(src, fakeBanned).length >= 1, `[脱敏] 分片拼接必须被判红：${src.replace(/\d/g, '#')}`)
  }
  for (const src of [`// 昵称是 ${FAKE_NAME}`, `const a = '前缀${FAKE_NAME}后缀'`, `${FAKE_NAME}\n${FAKE_NAME}`]) {
    assert.ok(scanNames(src, fakeBanned).length >= 1, `[脱敏] 假显示名必须被判红：${src.replace(/[\u4e00-\u9fff]/g, '◻')}`)
  }
  // 分片重建自检：把假名拆成两段再拼，跨边界的子串必须被抓（只扫单段会漏这种形态）
  for (const src of [`const a = '甲乙' + '丙丁'`, 'const b = `甲乙${x}丙丁戊`', "const c = ['甲乙','丙丁']"]) {
    assert.ok(scanNames(src, fakeBanned).length >= 1, `[脱敏] 假显示名拆两段也必须判红：${src.replace(/[\u4e00-\u9fff]/g, '◻')}`)
  }
  const CLEAN = [
    "const qq = '10000000101'",
    'const at = 1795826993359',
    'const u = 00000000-0000-4000-8000-000000000000',
    "const ok = '123' + '456789'",
    '主人',
    '汐',
    '大傻鱼',
    '豆包',
    '千问',
    '通义',
    '样例主号',
    '样例小号',
    '样例人名',
    '看海的事',
    '以后要带去看海的',
    '看海的想法',
    '私聊独有第1句',
  ]
  for (const src of CLEAN) {
    assert.deepEqual(scanText(src, fakeBanned), [], `[脱敏] 正常内容被误伤：${src}`)
    assert.deepEqual(scanNames(src, fakeBanned), [], `[脱敏] 正常中文被误伤：${src}`)
  }
  for (const h of [...HISTORICAL_SHA256.map(([x]) => x), ...DISPLAY_NAME_SHA256]) {
    assert.match(h, /^[0-9a-f]{64}$/, `[脱敏] 黑名单条目必须是 sha256：${h}`)
  }
  assert.equal(new Set(HISTORICAL_SHA256.map(([h]) => h)).size, HISTORICAL_SHA256.length, '[脱敏] 固定黑名单不许有重复条目')
  assert.equal(new Set(DISPLAY_NAME_SHA256).size, DISPLAY_NAME_SHA256.length, '[脱敏] 显示名黑名单不许有重复条目')
  for (const synth of ['样例主号', '样例小号', '样例人名']) {
    assert.equal(DISPLAY_NAME_BLACKLIST.has(sha(synth)), false, '[脱敏] 合成昵称不得进显示名黑名单（那是反向的）')
  }

  // fail-closed 决定口自检：默认红、只有 env=1 才 skip、'0' 不算放行、无缺失不干预
  const missing = [{ klass: 'profile', from: '/nonexistent/cordis.patch.yml', reason: 'ENOENT' }]
  const def = decideMissingTruth({ missing, allow: false })
  assert.equal(def.mode, 'fail', '[脱敏] 真源不可读默认必须红')
  assert.match(def.message, /ENOENT/, '[脱敏] 报错必须带实际原因')
  assert.match(def.message, /\/nonexistent\/cordis\.patch\.yml/, '[脱敏] 报错必须写清真源路径')
  assert.match(def.message, new RegExp(ALLOW_MISSING_ENV), '[脱敏] 报错必须写清唯一逃生口')
  assert.equal(decideMissingTruth({ missing, allow: true }).mode, 'skip', '[脱敏] 显式放行才 skip')
  assert.equal(decideMissingTruth({ missing: [], allow: false }).mode, 'none', '[脱敏] 无缺失不干预')
  const saved = process.env[ALLOW_MISSING_ENV]
  try {
    delete process.env[ALLOW_MISSING_ENV]
    assert.equal(decideMissingTruth({ missing }).mode, 'fail', '[脱敏] env 未设时默认必须红')
    process.env[ALLOW_MISSING_ENV] = '1'
    assert.equal(decideMissingTruth({ missing }).mode, 'skip', '[脱敏] env=1 才允许 skip')
    process.env[ALLOW_MISSING_ENV] = '0'
    assert.equal(decideMissingTruth({ missing }).mode, 'fail', '[脱敏] env=0 不算显式放行')
  } finally {
    if (saved === undefined) delete process.env[ALLOW_MISSING_ENV]
    else process.env[ALLOW_MISSING_ENV] = saved
  }

  console.log(
    `[e9] autonomy 装置自检：4 个假真值 + 4 个分片形态判红、3 条假显示名判红、`
      + `${CLEAN.length} 条正常内容零误伤、fail-closed 决定口 6 条断言全过、黑名单 ${HISTORICAL_SHA256.length + DISPLAY_NAME_SHA256.length} 条全 64 位 ✔`,
  )
}

/* ── R6（红队 RT-76 的唯一发布前条件）：selfId **前缀形态** ──────────────────────
 * 病灶：真 selfId 形如 `<8位hex>-xxxx-…`。最容易被复制扩散的恰恰是这 8 位前缀，而它可以写成
 *   `self:<8位>-…`（省略号截断）/ `<8位>-0000-4000-8000-000000000000`（前缀 + 合成尾）/ 裸 `<8位>`
 * —— **都不构成 uuid 全形**，于是上面的三类 token（uuid 全形 / 9–12 位数字 / 邮箱）**全看不见它**。
 *   （RT-76 实测：R6.1 之前 `persona/README.md` 就有 2 处这样漏过全部旧判据。）
 * 判据：真前 8 位 hex（小写）的 **sha256** 单独成表（**只存哈希**，明文不落仓库）；
 *   扫描面内所有 8~36 位 hex 片段（`[0-9a-fA-F]{8,}`）逐个算 sha256 比对 —— 全形会被正则天然切成
 *   「首段 8 位」这个片段，所以全形 / `self:` 形 / `…` 截断形 / 「前缀+合成尾」四种一次覆盖。
 * 报错只给 `file:line + 哈希前 12 位`，**不回显前缀明文**（同全仓扫描的纪律）。
 */
const SELF_PREFIX_SHA256 = [
  // 真·selfId 的**前 8 位 hex**（小写；裸形 / `self:` 形 / `…` 截断形 / 「前缀 + 合成尾」共用这一条）
  '58a02d9b2ae03ea895b74a15e4719a0c186b5fb9b4e05bef575117088d41e139',
]
const SELF_PREFIX_BANNED = new Set(SELF_PREFIX_SHA256.map((h) => String(h).toLowerCase()))
const HEX_FRAGMENT_RE = /[0-9a-fA-F]{8,36}/g // 8~36 位 hex 片段（与 RT-76 的口径逐字一致）

/** 纯函数：返回 selfId 前缀命中（行号 + 哈希前 12 位），**不含命中词**。 */
function scanSelfPrefix(text, banned = SELF_PREFIX_BANNED) {
  const s = String(text)
  const hits = []
  const seen = new Set()
  for (const m of s.matchAll(new RegExp(HEX_FRAGMENT_RE.source, 'g'))) {
    const h = sha(m[0])
    if (!banned.has(h)) continue
    const lineNo = s.slice(0, m.index).split('\n').length
    if (seen.has(`${lineNo}:${h}`)) continue
    seen.add(`${lineNo}:${h}`)
    hits.push({ lineNo, hashHead: h.slice(0, 12) })
  }
  return hits.sort((x, y) => x.lineNo - y.lineNo)
}

/** 从 profile 读真 selfId 的前 8 位（只在内存里造探针；不回显、不落盘） */
function realSelfPrefix(path = PROFILE_YML) {
  try {
    const m = readFileSync(path, 'utf8').match(/selfId:\s*"?self:([0-9a-fA-F]{8})-/i)
    return m ? m[1].toLowerCase() : ''
  } catch {
    return ''
  }
}

{
  /** 本仓统一使用的**全合成** uuid：**必须拼出来**（5 段 join），源码里不写 uuid 全形 ——
   * 免得它反过来撞本仓别的 uuid 判据（persona ④ 就正是干这个的）。 */
  const SYNTH_UUID = ['11111111', '2222', '4333', '8444', '555555555555'].join('-')

  // ① 全仓 0 命中
  assert.ok(SELF_PREFIX_SHA256.length >= 1, '[脱敏] selfId 前缀黑名单不许为空（空表 = 闸门变装饰）')
  for (const h of SELF_PREFIX_SHA256) assert.match(h, /^[0-9a-f]{64}$/, `[脱敏] 前缀黑名单必须是 sha256：${h}`)
  const prefixHits = []
  for (const f of files) {
    for (const h of scanSelfPrefix(readFileSync(f, 'utf8'))) prefixHits.push(`${relPath(f)}:${h.lineNo}  sha256=${h.hashHead}…`)
  }
  assert.deepEqual(
    prefixHits,
    [],
    '[脱敏] 出现 selfId 前 8 位 hex 的片段（全形 / `self:` 形 / `…` 截断形 / 「前缀+合成尾」都算；'
      + `只给 file:line + 哈希前 12 位，明文不回显）。全合成 uuid 用 ${SYNTH_UUID}：\n`
      + prefixHits.join('\n'),
  )

  // ② 装置自检：匹配器（不依赖 profile）—— 合成前缀的每种写法都必须判红
  const SYNTH_PREFIX = 'f'.repeat(8)
  const fakePrefixBanned = new Set([sha(SYNTH_PREFIX)])
  for (const src of [
    `${SYNTH_PREFIX}-0000-4000-8000-000000000000`,
    `self:${SYNTH_PREFIX}-…`,
    `"self:${SYNTH_PREFIX}-…"`,
    SYNTH_PREFIX,
  ]) {
    assert.equal(scanSelfPrefix(src, fakePrefixBanned).length, 1, `[脱敏] 前缀写法必须判红：${src.replace(/[0-9a-f]/gi, '#')}`)
  }

  // ③ 装置自检：**真前缀 + 合成尾**（RT-76 的那个病灶形态）—— 探针只在内存里拼，不落盘、不打印
  const REAL_PREFIX = realSelfPrefix()
  if (!REAL_PREFIX) {
    const why = `[脱敏] 读不到 ${PROFILE_YML} 里的 selfId 前 8 位 ⇒ 「表里的哈希就是真值」没法自证（默认必须红）；`
      + `确实要跑请显式设 ${ALLOW_MISSING_ENV}=1（会先打印这段再跳过这条断言）`
    if (allowMissingTruth()) console.warn(why)
    else assert.fail(why)
  } else {
    assert.equal(
      sha(REAL_PREFIX),
      SELF_PREFIX_SHA256[0],
      '[脱敏] 前缀黑名单里的哈希必须就是 profile 真 selfId 的前 8 位（否则这是一条编的哈希）',
    )
    for (const src of [
      `${REAL_PREFIX}-0000-4000-8000-000000000000`,
      `self:${REAL_PREFIX}-…`,
      `"self:${REAL_PREFIX}-…"`,
      `${REAL_PREFIX}-xxxx-xxxx-xxxx-xxxxxxxxxxxx`,
      REAL_PREFIX,
    ]) {
      assert.equal(scanSelfPrefix(src).length, 1, `[脱敏] 真前缀写法必须判红（探针只在内存）：${src.replace(/[0-9a-f]/gi, '#')}`)
    }
  }

  // ④ 零误伤：全合成 uuid / `self:` 形 / 普通 sha256 常量 / 本表自己的哈希
  for (const src of [SYNTH_UUID, `self:${SYNTH_UUID}`, sha(SYNTH_UUID), 'a'.repeat(64), ...SELF_PREFIX_SHA256]) {
    assert.deepEqual(scanSelfPrefix(src), [], `[脱敏] 正常 hex 被误伤：${src.replace(/[0-9a-f]/gi, '#')}`)
  }

  console.log(
    `[e9] autonomy selfId 前缀闸门：扫描 ${files.length} 个文件，黑名单 ${SELF_PREFIX_SHA256.length} 条（sha256），命中 0；`
      + '装置自检 = 合成前缀 4 种写法 + 真前缀 5 种写法（含「真前缀+合成尾」）全判红、全合成 uuid 与 sha256 常量零误伤 ✔',
  )
}

console.log(JSON.stringify({ ok: true, test: 'desensitize', scanned: files.length, derived: DERIVED.tokens.size }))
