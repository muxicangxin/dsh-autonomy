/**
 * 出站闸门（shadow）接线助手 —— **只调用 + 记录，绝不拦 / 不改 / 绝不拖慢发送**。
 *
 * 契约 §12.3a-4 + 主人 2026-11-28 18:24 硬规矩：
 *   - **owner 会话直接跳过**：不取服务、不建语料、不写日志、不加延迟；
 *   - `dyOutboundGuard` 不存在（memory 插件未装 / 旧版）⇒ 行为完全不变（feature-detect）；
 *   - 任何异常都吞掉后照发；
 *   - **绝不 await**：守卫若返回 Promise 只挂 catch，不阻塞发送路径。
 *
 * owner 判定口径（每个调用点自己给 `owner`）：**看收件人 / 目标房间是不是 owner 的**，
 * 判不准一律按非 owner 处理（宁可多记一条 shadow 日志，也不放过）。
 */

/** @param {{ctx?:object, log?:object}} deps */
export function createOutboundCheck({ ctx = null, log = null } = {}) {
  /**
   * @param {{text?:string, sessionId?:string, owner?:boolean, level?:'owner'|'group'|'external'}} info
   * @returns {object|null} 守卫的判定结果（shadow 下调用方**不得**据此改变发送行为）
   */
  return function checkOutboundBeforeSend({ text = '', sessionId = '', owner = false, level = 'external' } = {}) {
    // ① 硬规矩：owner 会话整条跳过（连服务都不取）
    if (owner === true) return null
    // ② feature-detect：memory 侧没提供守卫时零行为
    let guard = null
    try {
      guard = ctx?.get?.('dyOutboundGuard') ?? null
    } catch { guard = null }
    if (!guard || typeof guard.checkOutbound !== 'function') return null
    const body = String(text ?? '')
    if (!body.trim()) return null
    // ③ 调用：绝不 await（不得拖慢发送）；异常一律吞掉
    try {
      const r = guard.checkOutbound({ text: body, sessionId: String(sessionId ?? ''), scope: { level } })
      if (r && typeof r.then === 'function') r.catch(() => {})
      return r
    } catch (e) {
      try { log?.warn?.(`[outbound-guard] 检查失败（已忽略，照常发送）：${e?.message ?? e}`) } catch {}
      return null
    }
  }
}
