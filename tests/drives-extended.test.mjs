import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { CORE_DRIVE_NAMES, EXTRA_DRIVE_NAMES, defaultDriveRows, loadDrives, toMap, driveConflict } from '../lib/core/drives.js'

const DIR = mkdtempSync(join(tmpdir(), 'autonomy-drives-'))
const db = new DatabaseSync(join(DIR, 'a.db'))
db.exec('CREATE TABLE drives(self_id TEXT, name TEXT, value REAL, baseline REAL, growth REAL, updated_at INTEGER, UNIQUE(self_id,name))')

test('默认只 4 驱力；extended 才给 9 个', () => {
  assert.equal(defaultDriveRows(Date.now()).length, 4)
  const ext = defaultDriveRows(Date.now(), { extended: true })
  assert.equal(ext.length, 9)
  assert.deepEqual(ext.map((x) => x.name), [...CORE_DRIVE_NAMES, ...EXTRA_DRIVE_NAMES])
  const rows = loadDrives(db, 'self:x', Date.now(), { extended: true })
  assert.equal(rows.length, 9)
  const map = toMap(rows)
  assert.ok('rest' in map && 'order' in map)
  assert.ok(driveConflict(map) >= 0)
})

test.after(() => { try { rmSync(DIR, { recursive: true, force: true }) } catch {} })
