/**
 * P-DW 对拍：新实现（autonomy `lib/run/diary-append.js` → 记忆服务 `dyMemory.saveDiary` → 记忆层
 * `memory/lib/diary/store.js`）vs **收口前的旧实现**（`tests/fixtures/diary-append-reference.mjs`，
 * 逐字复制自旧 `lib/run/diary-append.js`）。
 *
 * 三条纪律（照 pitfalls §0.10）：
 * 1. **差分对拍**，不是"我读过代码所以等价"：穷举参数网格，逐字段比较；
 * 2. 参考实现**独立于被测实现**（它是旧代码，不是新实现的包装）；
 * 3. 除了返回体，还要**比对写出来的文件内容逐字节相同**（`Buffer.equals`）+ 目录文件集合相同。
 *
 * **fail-closed（C1）**：记忆层模块找不到时**必须红**。理由：这是本包唯一的核心验收，
 * 但构建树会被清理（E4 的构建树就被 /tmp 清理吃掉过一次）—— 那种情况下若对拍只是
 * `out.skipped` 然后 pass，闸门就变成装饰了。允许的唯一逃生口是显式
 * `PDW_PARITY_ALLOW_MISSING=1`（打印原因后 `t.skip()`），默认不许静默。
 *
 * **已知差异（C3b）**：正文第 20000 个字符正好是空白时，记忆层会对入参再 `.trim()` 一次 ⇒
 * 比旧实现少掉末尾那 1 个空格（实测 20098 → 20097）。这是记忆层自己的入参语义，
 * 本包**不改它**，只在本文件里**显式断言这条差异**（不许写成"完全等价"）。
 *
 * 口径说明：
 * - 旧实现接受 `root`（写到 `<root>/YYYY-MM-DD/`）；新实现走服务，写到 `<dataDir>/diary/YYYY-MM-DD/`。
 *   因此对拍时把两份返回里的 `file` 都**归一成相对路径**再比（其余字段逐字节比），
 *   真实（生产）路径两者完全相同：`记忆/数据/diary/...`。
 * - 记忆层 `store.js` 的日期/时钟用**本地时区**，旧实现写死 `Asia/Shanghai`；本机 `TZ=Asia/Shanghai`
 *   （offset −480）时两者逐字节一致 —— 见下方 premise 断言；换时区前必须先统一，否则「不变」不成立。
 */
import assert from 'node:assert'
import test from 'node:test'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = { pairs: [] }

/** 记忆层搜索路径（相对本文件）：构建树里 memory 是 autonomy 的**兄弟目录** */
const MEM_CANDIDATES = ['../../dsh-memory-core/lib/service.js', '../../memory/lib/service.js']
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

test('P-DW 对拍：新实现（走记忆层服务）vs 旧实现逐字副本（记忆层缺失必须红）', async (t) => {
  // ── premise：本机时区必须是 +08:00（否则 store.js 的本地日期 ≠ 旧实现的 Asia/Shanghai）──
  assert.equal(
    new Date().getTimezoneOffset(),
    -480,
    `本机时区必须是 Asia/Shanghai（offset −480）才能保证「写出的路径/日期逐字节不变」，实际 offset=${new Date().getTimezoneOffset()} 分钟`,
  )

  // ── 记忆层真模块（构建树里 memory 是 autonomy 的兄弟目录）──
  let createMemoryService = null
  let memPath = null
  let loadError = null
  const searched = []
  for (const rel of MEM_CANDIDATES) {
    searched.push(fileURLToPath(new URL(rel, import.meta.url)))
    try {
      const mod = await import(new URL(rel, import.meta.url).href)
      createMemoryService = mod.createMemoryService
      memPath = rel
      break
    } catch (e) {
      loadError = e
    }
  }

  if (typeof createMemoryService !== 'function') {
    const reason = [
      `记忆层模块不可用（code=${loadError?.code ?? 'unknown'}）：${loadError?.message ?? '未抛出错误'}`
      ,
      `怎么修：把 memory 构建树放在 ${REPO_ROOT} 的兄弟目录 —— ../dsh-memory-core 或 ../memory`,
      `实际搜索过的两个路径：`,
      `  1) ${searched[0]}`,
      `  2) ${searched[1]}`,
      `这是本包唯一的核心验收：缺记忆层就静默变绿 = 闸门变装饰，所以默认 fail-closed。`,
      `唯一逃生口（必须显式）：PDW_PARITY_ALLOW_MISSING=1 —— 会打印同一段原因后 t.skip()。`,
    ].join('\n')
    if (process.env.PDW_PARITY_ALLOW_MISSING === '1') {
      console.log(`[pdw-parity] 显式逃生口 PDW_PARITY_ALLOW_MISSING=1：跳过对拍。\n${reason}`)
      t.skip('PDW_PARITY_ALLOW_MISSING=1（显式逃生口，不是静默）')
      return
    }
    assert.fail(reason)
  }

  const { appendDiary } = await import('../lib/run/diary-append.js')
  const { createMemoryAdapter } = await import('../lib/io/memory.js')
  const { appendDiary: reference } = await import('./fixtures/diary-append-reference.mjs')

  const stubDb = { prepare: () => ({ get: () => null, all: () => [], run: () => ({}) }), exec: () => {} }
  const makeService = (dataDir) => createMemoryService({
    db: stubDb,
    recallFn: () => [], getVectors: () => new Map(), getMonitor: () => null, getPersona: () => null,
    isOwnerHeader: (h) => String(h?.cwd ?? '') === '/sdcard/DSHA/生活/数据/home',
    lastUserMessageAt: () => null, now: () => Date.now(), hasColumn: () => false, insertMemory: () => 1,
    cfg: {}, log: { info() {}, warn() {} }, dataDir,
  })

  /** 归一：file 去掉各自的根前缀，变成 `YYYY-MM-DD/HHMMSS-SS.md` */
  const norm = (r, prefix) => {
    if (!r || typeof r !== 'object') return r
    if (!r.file) return r
    const p = `${prefix}/`
    return { ...r, file: String(r.file).startsWith(p) ? String(r.file).slice(p.length) : String(r.file) }
  }
  const listRel = (root) => {
    const acc = []
    const walk = (dir, rel) => {
      for (const d of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const r = rel ? `${rel}/${d.name}` : d.name
        if (d.isDirectory()) walk(join(dir, d.name), r)
        else acc.push(r)
      }
    }
    try { walk(root, '') } catch { /* 根不存在 = 空 */ }
    return acc
  }
  const readMaybe = (p) => { try { return readFileSync(p) } catch { return null } }

  /**
   * 跑一对：同一组 payload 分别喂旧实现与新实现（新实现走真服务），逐字段 + 文件字节比对。
   * @param {string} label
   * @param {object[]} payloads 依次执行的入参（不含 root/memory）
   * @param {{date:string, name:string, content:string}[]} [seed] 预置在两边对应目录里的文件
   */
  const runPair = async (label, payloads, seed = []) => {
    const oldRoot = mkdtempSync(join(tmpdir(), 'pdw-old-'))
    const newDataDir = mkdtempSync(join(tmpdir(), 'pdw-new-'))
    try {
      for (const s of seed) {
        const dc = join(oldRoot, s.date)
        mkdirSync(dc, { recursive: true })
        writeFileSync(join(dc, s.name), s.content)
        const dn = join(newDataDir, 'diary', s.date)
        mkdirSync(dn, { recursive: true })
        writeFileSync(join(dn, s.name), s.content)
      }
      const svc = makeService(newDataDir)
      const memory = createMemoryAdapter({ getService: () => svc, log: null })
      const got = []
      const want = []
      for (const p of payloads) {
        want.push(reference({ ...p, root: oldRoot }))
        got.push(await appendDiary({ memory, ...p }))
      }
      for (let i = 0; i < payloads.length; i += 1) {
        const a = norm(want[i], oldRoot)
        const b = norm(got[i], join(newDataDir, 'diary'))
        assert.deepEqual(b, a, `[${label}#${i}] 返回体不一致：新实现=${JSON.stringify(b)} 旧实现=${JSON.stringify(a)}`)
        assert.equal(JSON.stringify(b), JSON.stringify(a), `[${label}#${i}] 字段顺序/字面量必须完全一致`)
      }
      // 文件集合 + 每个文件的字节内容
      const relOld = listRel(oldRoot)
      const relNew = listRel(join(newDataDir, 'diary'))
      assert.deepEqual(relNew, relOld, `[${label}] 写出的目录/文件集合不一致`)
      for (const rel of relOld) {
        const bo = readMaybe(join(oldRoot, rel))
        const bn = readMaybe(join(newDataDir, 'diary', rel))
        assert.ok(bo && bn, `[${label}] 文件缺失：${rel}`)
        assert.deepEqual(bn, bo, `[${label}] ${rel} 内容不是逐字节相同`)
      }
      out.pairs.push({ label, payloads: payloads.length, files: relOld.length, same: true })
    } finally {
      rmSync(oldRoot, { recursive: true, force: true })
      rmSync(newDataDir, { recursive: true, force: true })
    }
  }

  const NOW = Date.parse('2026-11-08T18:00:00+08:00')

  await runPair('basic', [{ text: '今天很安静', title: '安静', mood: '平静', tags: ['生活'], now: NOW }])
  await runPair('minimal', [{ text: '只有正文', now: NOW }])
  await runPair('crlf+trim', [{ text: '  第一行\r\n第二行  ', now: NOW }])
  await runPair('tags-string', [{ text: '标签是字符串', tags: '生活,心情', now: NOW }])
  await runPair('oversize', [{ text: 'x'.repeat(25_000), now: NOW }])
  await runPair('empty', [{ text: '   \n ', now: NOW }])
  await runPair('boundary-midnight', [{ text: '跨日', now: Date.parse('2026-11-08T16:00:01Z') }])
  await runPair('long-title-mood', [{ text: 'x', title: '标'.repeat(120), mood: '心'.repeat(40), now: NOW }])
  await runPair('multiline-title-mood', [{ text: 'y', title: 'a\nb', mood: 'c\nd', now: NOW }])
  await runPair('tags-empty-array', [{ text: '空标签', tags: [], now: NOW }])
  await runPair('twice-same-second', [{ text: '第一条', now: NOW }, { text: '第二条', now: NOW }])
  await runPair('existing-file-no-overwrite',
    [{ text: '新内容', now: NOW }],
    [{ date: '2026-11-08', name: '180000-01.md', content: '# 原有日记\n不能覆盖我\n' }])

  // ── C3(a)：空白 title / mood（归一后为空 ⇒ 旧实现不写那行；记忆层先前判会写出空值行）──
  await runPair('title-blank', [{ text: '正文', title: '   ', now: NOW }])
  await runPair('mood-blank', [{ text: '正文', mood: '  ', now: NOW }])
  await runPair('title-mood-blank', [{ text: '正文', title: ' \n ', mood: '\t', now: NOW }])
  // 反向：非空但带空白的 title/mood **不许**被过度归一（仍原样交服务、由记忆层 trim）
  await runPair('title-mood-padded', [{ text: '正文', title: '  安静  ', mood: ' 平静 ', now: NOW }])
  // 长得像"假值"但语义有效的值：0 → 旧实现写 `title: 0`，新实现不许把它归一掉
  await runPair('title-zero-number', [{ text: '正文', title: 0, now: NOW }])

  // ── C3(b)：**已知差异**（不是等价）—— 正文第 20000 个字符正好是空白 ──
  {
    const body = 'A'.repeat(19_999) + ' ' + 'B' // 第 20000 个字符是空格；'B' 会被两边一起截掉
    const oldRoot = mkdtempSync(join(tmpdir(), 'pdw-known-old-'))
    const newDataDir = mkdtempSync(join(tmpdir(), 'pdw-known-new-'))
    try {
      const want = reference({ text: body, root: oldRoot, now: NOW })
      const svc = makeService(newDataDir)
      let seen = null
      const spy = { saveDiary: async (p) => { seen = p; return svc.saveDiary(p) } }
      const memory = createMemoryAdapter({ getService: () => spy, log: null })
      const got = await appendDiary({ memory, text: body, now: NOW })
      const relOld = listRel(oldRoot)
      const relNew = listRel(join(newDataDir, 'diary'))
      assert.equal(relOld.length, 1, `已知差异用例：旧实现必须写出 1 个文件（实际 ${relOld.length}）`)
      assert.deepEqual(relNew, relOld, '已知差异用例：文件名/目录必须相同')
      const bo = readFileSync(join(oldRoot, relOld[0]))
      const bn = readFileSync(join(newDataDir, 'diary', relNew[0]))

      assert.equal(got.ok, true, '已知差异用例：新实现仍必须 ok:true（不是失败）')
      assert.equal(want.ok, true)
      assert.equal(want.bytes, 20_098, '已知差异用例：旧实现字节数（保住第 20000 个空格）')
      assert.equal(got.bytes, 20_097, '已知差异用例：新实现字节数（记忆层再 trim 掉末尾 1 个空格）')
      assert.equal(bo.length, 20_098)
      assert.equal(bn.length, 20_097)

      // 差异恰好是「末尾那 1 个空格」，其余逐字节相同
      const cut = bo.length - 2
      assert.equal(bo[cut], 0x20, `已知差异用例：被去掉的必须是空格（实际 0x${bo[cut].toString(16)}）`)
      assert.equal(bo[bo.length - 1], 0x0a, '已知差异用例：两份都必须以换行结尾')
      assert.ok(
        bn.equals(Buffer.concat([bo.subarray(0, cut), bo.subarray(cut + 1)])),
        '已知差异用例：除末尾那 1 个空格，两份必须逐字节相同',
      )
      // 那个空格是正文的第 20000 个字符（0 基偏移 19999），不是别的位置
      const bodyStart = bo.indexOf('\n\n') + 2
      assert.equal(cut, bodyStart + 19_999, `已知差异用例：被去掉的空格必须正好在正文第 20000 个字符（cut=${cut} bodyStart=${bodyStart}）`)

      // 差异的**来源**必须钉住：交给服务的正文仍带着那个空格 ⇒ 丢在记忆层的入参 trim，不在 autonomy。
      // （否则"已知差异"这条可以靠 autonomy 自己 trim 掉来伪造，测试就变成装饰）
      assert.ok(seen, '已知差异用例：必须观察到交给记忆层的入参')
      assert.equal(seen.text.length, 20_000, `已知差异用例：交给服务的正文应是截断后的 20000 字（实际 ${seen.text.length}）`)
      assert.equal(seen.text.at(-1), ' ', '已知差异用例：autonomy 不许自己 trim 掉第 20000 个空格')

      out.knownDiff = { oldBytes: want.bytes, newBytes: got.bytes, removedBodyOffset: 19_999, ok: got.ok }
    } finally {
      rmSync(oldRoot, { recursive: true, force: true })
      rmSync(newDataDir, { recursive: true, force: true })
    }
  }

  // 防空转：至少 10 对、且至少 10 对真的写出了文件（否则「相同」只证明了两边都失败）
  const wrote = out.pairs.filter((p) => p.files > 0)
  assert.ok(out.pairs.length >= 15, `对拍对数太少：${out.pairs.length}`)
  assert.ok(wrote.length >= 15, `真正写出文件的对太少（${wrote.length}/${out.pairs.length}）—— 对拍是空转`)
  // C3(a) 三条空白用例必须真的跑过（防"新增用例被静默删掉"）
  for (const label of ['title-blank', 'mood-blank', 'title-mood-blank', 'title-mood-padded', 'title-zero-number']) {
    const p = out.pairs.find((x) => x.label === label)
    assert.ok(p && p.files > 0, `C3(a) 用例 ${label} 必须跑过并写出文件（实际：${JSON.stringify(p ?? null)}）`)
  }
  out.memPath = memPath
  console.log(JSON.stringify({ ok: true, test: 'pdw-diary-append-parity', ...out }, null, 1))
})
