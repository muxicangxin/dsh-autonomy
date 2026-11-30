/**
 * 安全新建式日记（P-DW 收口）：**不再自己写盘**，改走记忆层服务 `dyMemory.saveDiary`。
 *
 * 为什么改（契约 §15 规矩①「别人的数据只经 service」）：
 *   日记文件归记忆层（`记忆/数据/diary/YYYY-MM-DD/HHMMSS-SS.md`），autonomy 自己
 *   `openSync` + `wx` 直写属于越界 #1 —— 文件属主是记忆层，写就必须由记忆层提供。
 *
 * 现在的边界（写死）：
 *   - 本文件**不 import 任何 `node:fs`**（静态闸门 `tests/diary-append.test.mjs` 钉住）；
 *   - 语义（trim / 20000 字截断 / frontmatter / 撞名换 seq / 永不覆盖）**全部由记忆层实现**
 *     （`memory/lib/diary/store.js`），保证 `dy_life_diary_append` 的返回与收口前逐字节相同；
 *     唯一的本地语义是「title/mood 归一后为空 ⇒ 交空串」—— 见 `optionalLine()` 的理由；
 *   - 服务不可用 → `{ok:false, code:'UNAVAILABLE'}`；越权 → `E_PERMISSION`；其余错误码**原样透出**。
 *     不抛到调用方、不静默成功、不假装写成功（契约 §17.7）。
 */

/** 正文上限。⚠ 旧实现是**截断**而不是报错（记忆层对超长会 E_INVALID_ARG）⇒ 这里先截断再交服务 */
export const MAX_DIARY_CHARS = 20_000

/** 与记忆层 `oneLine()` 同一口径（去换行 → trim → 截断），只用来判「归一后是不是空的」 */
const oneLine = (v, max) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)

/**
 * 可选字段（title/mood）的**空值归一**：归一后为空 ⇒ 交 `''`；否则把原值（字符串化）交服务。
 *
 * 为什么必须在这里做：旧实现是**先 `oneLine()` 再判真假**（归一成空串 ⇒ 不写那一行），
 * 记忆层 `render()` 是**先判真假再 `oneLine()`**（`'   '` 为真 ⇒ 写出一行空值）。
 * 不归一的话 `title:'   '` 会多出一行 `title: `（实测旧 104B / 新 112B），「对外逐字节不变」不成立。
 * 非空值仍原样交服务：截断（title 80 / mood 20）与换行折叠都留给记忆层，口径不重复实现。
 */
const optionalLine = (v, max) => (oneLine(v, max) ? String(v) : '')

/**
 * @param {object} o
 * @param {{saveDiary: Function}} o.memory dyMemory 适配层（autonomy `lib/io/memory.js`，自带写身份）
 * @param {string} o.text     正文（必填；首尾空白 trim，`\r\n` 归一）
 * @param {string} [o.title]  可选标题（≤80 字，记忆层再截一次）
 * @param {string} [o.mood]   可选心情（≤20 字）
 * @param {string[]|string} [o.tags] 可选标签
 * @param {number} [o.now]    时间戳（决定 date/clock；生产用 Date.now()）
 * @returns {Promise<{ok:boolean, file?:string, bytes?:number, date?:string, seq?:number, id?:string,
 *   code?:string, error?:string}>} 形状与收口前**逐字段相同**（`file` 由记忆层的 `path` 映回）
 */
export async function appendDiary({ memory, text, title = '', mood = '', tags = null, now = Date.now() } = {}) {
  const body = String(text ?? '').replace(/\r\n/g, '\n').trim()
  if (!body) return { ok: false, code: 'EMPTY_TEXT' }
  if (!memory || typeof memory.saveDiary !== 'function') return { ok: false, code: 'UNAVAILABLE' }
  const clipped = body.slice(0, MAX_DIARY_CHARS)
  let out
  try {
    out = await memory.saveDiary({
      text: clipped,
      at: now,
      title: optionalLine(title, 80), // 归一后为空 ⇒ ''（否则记忆层会写出空值行）
      mood: optionalLine(mood, 20),
      tags,
    })
  } catch (e) {
    return { ok: false, code: e?.code ?? 'WRITE_FAILED', error: String(e?.message ?? e) }
  }
  if (!out || typeof out !== 'object') return { ok: false, code: 'WRITE_FAILED', error: '记忆服务返回为空' }
  if (out.ok === false) {
    const failed = { ok: false, code: out.code ?? 'WRITE_FAILED' }
    if (out.error !== undefined) failed.error = out.error
    return failed
  }
  return { ok: true, file: out.file ?? out.path, bytes: out.bytes, date: out.date, seq: out.seq, id: out.id }
}
