/**
 * **参考实现（对拍基准）** —— 逐字复制自 P-DW 收口前的 autonomy `lib/run/diary-append.js`（68 行）。
 *
 * 用途：`tests/diary-append-parity.test.mjs` 用它和「新实现 → 记忆层服务 → store.js」逐字段对拍，
 * 并在写完之后比对**文件内容逐字节相同**。它**不是**生产代码，不会被任何 lib 引用；
 * 保留它是为了「参考实现独立于被测实现」（pitfalls §0.10：等价声明必须靠差分对拍）。
 *
 * 许可/归属：本仓自己的历史代码（同一作者、同一项目），复制过来只为对拍。
 */
/** 安全新建式日记：与 saveDiary 相同的日期目录/文件名格式，永远不覆盖已有条目 */
import { closeSync, fsyncSync, mkdirSync, openSync, writeSync } from 'node:fs'
import { join } from 'node:path'

export const DIARY_APPEND_ROOT = '/sdcard/DSHA/记忆/数据/diary'
const TZ = 'Asia/Shanghai'

const pad = (n) => String(n).padStart(2, '0')
const dateOf = (now) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
  } catch {
    return new Date(now).toISOString().slice(0, 10)
  }
}
const clockOf = (now) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(now)).replaceAll(':', '')
  } catch {
    return new Date(now).toISOString().slice(11, 19).replaceAll(':', '')
  }
}
const oneLine = (v, max = 200) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)

function render({ id, date, at, seq, title, mood, tags, text }) {
  const head = ['---', `id: ${id}`, `date: ${date}`, `at: ${at}`, `seq: ${seq}`, 'author: self']
  if (mood) head.push(`mood: ${mood}`)
  if (tags) head.push(`tags: ${tags}`)
  if (title) head.push(`title: ${title}`)
  head.push('schema: 1', '---')
  return head.join('\n') + '\n\n' + text + '\n'
}

export function appendDiary({ text, title = '', mood = '', tags = null, now = Date.now(), root = DIARY_APPEND_ROOT } = {}) {
  const body = String(text ?? '').replace(/\r\n/g, '\n').trim()
  if (!body) return { ok: false, code: 'EMPTY_TEXT' }
  const clipped = body.slice(0, 20_000)
  const date = dateOf(now)
  const clock = clockOf(now)
  const tagText = Array.isArray(tags) ? tags.map((x) => oneLine(x, 20)).filter(Boolean).join(',') : oneLine(tags, 120)
  const dir = join(root, date)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (e) {
    return { ok: false, code: 'WRITE_FAILED', error: String(e?.message ?? e) }
  }

  for (let seq = 1; seq <= 999; seq++) {
    const id = `${date.replaceAll('-', '')}-${clock}-${pad(seq)}`
    const file = join(dir, `${clock}-${pad(seq)}.md`)
    const entry = render({ id, date, at: now, seq, title: oneLine(title, 80), mood: oneLine(mood, 20), tags: tagText, text: clipped })
    let fd = null
    try {
      fd = openSync(file, 'wx') // 只新建；已存在就换 seq，绝不覆盖
      writeSync(fd, entry)
      fsyncSync(fd)
      closeSync(fd)
      fd = null
      return { ok: true, file, bytes: Buffer.byteLength(entry), date, seq, id }
    } catch (e) {
      if (e?.code === 'EEXIST') continue
      return { ok: false, code: 'WRITE_FAILED', error: String(e?.message ?? e) }
    } finally {
      try { if (fd !== null) closeSync(fd) } catch {}
    }
  }
  return { ok: false, code: 'TOO_MANY_ENTRIES' }
}
