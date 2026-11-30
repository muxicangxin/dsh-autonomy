/**
 * 只读日记（E4 收口）：**不再直接读盘**，改走记忆层服务 `dyMemory.listDiary`。
 *
 * 为什么改（契约 §15 规矩①「别人的数据只经 service」）：
 *   日记文件归记忆层（`记忆/数据/diary/YYYY-MM-DD/HHMMSS-SS.md`），autonomy 直接 `readdir/readFile`
 *   属于越界 #2 —— 既绕过记忆层的读权限，也让「文件归谁」名不副实。
 *
 * 现在的边界（写死）：
 *   - 本文件**不 import 任何 `node:fs`**（静态闸门 `tests/diary-read.test.mjs` 钉住）；
 *   - 语义（limit 1..20 默认 3 / maxChars 200..4000 默认 1200 / `YYYY-MM-DD` 校验 / 跳非日期目录 /
 *     frontmatter 解析 / 截断加 `…` / 错误码 `BAD_DATE`/`NO_ENTRIES`/`READ_FAILED`）**全部由记忆层实现**
 *     （`memory/lib/diary/read.js`），保证 `dy_life_diary_read` 对外输出与收口前逐字节相同；
 *   - 服务不可用 → `{ok:false, code:'UNAVAILABLE'}`（不抛、不假装成功）。
 */

/**
 * @param {object} o
 * @param {{readDiary: Function}} o.memory  dyMemory 适配层（autonomy `lib/io/memory.js`）
 * @param {string} [o.date]     `YYYY-MM-DD`；给了就只读那天
 * @param {number} [o.limit]    1..20，默认 3
 * @param {number} [o.maxChars] 每篇正文截断 200..4000，默认 1200
 */
export async function listDiary({ memory, date = null, limit, maxChars } = {}) {
  if (!memory || typeof memory.readDiary !== 'function') {
    return { ok: false, code: 'UNAVAILABLE', error: '记忆服务不可用' }
  }
  try {
    const out = await memory.readDiary({ date, limit, maxChars })
    if (!out || typeof out !== 'object') return { ok: false, code: 'READ_FAILED', error: '记忆服务返回为空' }
    return out
  } catch (e) {
    return { ok: false, code: 'READ_FAILED', error: String(e?.message ?? e) }
  }
}
