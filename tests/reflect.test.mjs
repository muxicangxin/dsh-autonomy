/**
 * 反思触发器（阶段 3：只记账，不调模型）
 * - 纯函数：阈值 / 日报 / 节流 / 去重
 * - tick 集成：pending 行、审计、不重复
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { decideReflection, reflectionProgress } from '../lib/core/reflect.js'
import { startPlugin, withServices, row, count } from './helpers.mjs'

const NOW = Date.parse('2026-11-01T12:00:00+08:00')
const H = 3600_000
const act = (id, importance, ageH = 1) => ({ id, importance, created_at: NOW - ageH * H })

test('decideReflection：已有 pending 时不再堆', () => {
  const out = decideReflection({ now: NOW, cfg: { importanceThreshold: 1 }, actions: [act('a1', 5)], hasPending: true })
  assert.equal(out, null)
})

test('decideReflection：距上次反思不足 minGapHours 不触发', () => {
  const out = decideReflection({
    now: NOW,
    cfg: { importanceThreshold: 1, minGapHours: 20 },
    actions: [act('a1', 5, 2)],
    lastReflectionAt: NOW - 1 * H,
  })
  assert.equal(out, null)
})

test('decideReflection：importance 累加过阈值 → IMPORTANCE_THRESHOLD，证据取 top5', () => {
  const actions = [act('a1', 5), act('a2', 4), act('a3', 3), act('a4', 2), act('a5', 1), act('a6', 1)]
  const out = decideReflection({ now: NOW, cfg: { importanceThreshold: 12 }, actions })
  assert.ok(out)
  assert.equal(out.trigger, 'IMPORTANCE_THRESHOLD')
  assert.equal(out.importance, 16)
  assert.equal(out.evidence.length, 5, '证据最多 5 条')
  assert.equal(String(out.evidence[0]), 'a1', '证据按 importance 降序')
})

test('decideReflection：不够阈值但满 24h 且有行动 → DAILY', () => {
  const out = decideReflection({
    now: NOW,
    cfg: { importanceThreshold: 999, dailyMinActions: 3 },
    actions: [act('a1', 1), act('a2', 1), act('a3', 1)],
    lastReflectionAt: NOW - 25 * H,
  })
  assert.equal(out.trigger, 'DAILY')
})

test('decideReflection：窗口外的老行动不算；没行动不触发', () => {
  const out = decideReflection({
    now: NOW,
    cfg: { importanceThreshold: 1 },
    actions: [act('old', 99, 24 * 10)],
    windowStart: NOW - 24 * H,
  })
  assert.equal(out, null)
  assert.equal(decideReflection({ now: NOW, cfg: { importanceThreshold: 1 }, actions: [] }), null)
})

test('reflectionProgress：告诉你还差多少', () => {
  const p = reflectionProgress({ now: NOW, cfg: { importanceThreshold: 12 }, actions: [act('a1', 5)] })
  assert.equal(p.importance, 5)
  assert.equal(p.threshold, 12)
  assert.equal(p.remaining, 7)
  assert.equal(p.pending, false)
})

// ── tick 集成 ─────────────────────────────────────────
// 这里把阈值调到「永不主动行动」（thetaLow=0.99），只为隔离出反思记账这条链路。

function openReflect(cfg = {}) {
  return startPlugin({
    cfg: {
      enabled: true,
      dryRun: true,
      allowedKinds: ['read_archive'],
      urge: { thetaLow: 0.99, thetaHigh: 0.99, delta: 0.01 },
      reflect: { importanceThreshold: 2, minGapHours: 1, dailyMinActions: 99 },
      ...cfg,
    },
    services: withServices(),
  })
}

/** 直接往库里塞一条已完成行动（不经过 tick，专门喂反思阈值） */
function seedAction(env, { id, importance = 1, at = env.clock.now() - 60_000 }) {
  env.api.db
    .prepare(
      `INSERT INTO actions(id, self_id, kind, status, risk, importance, created_at, ended_at)
       VALUES(?,?,?,'done','low',?,?,?)`,
    )
    .run(id, env.api.selfId(), 'read_archive', importance, at, at)
}



