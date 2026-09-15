import Database from 'better-sqlite3'
import { createClient } from '@libsql/client'
import type { Client } from '@libsql/client'
import { isNutausikProject, findProjectRoot, loadConfig, saveConfig } from '../config.js'

import { initFreshSchema } from '../backend/init.js'
import type { SQLiteBackend } from '../backend/database.js'

export interface TursoConfig {
  url: string
  authToken: string
  syncInterval?: number // seconds
}

export interface SyncResult {
  ok: boolean
  pulled: number
  pushed: number
  conflicts: number
  errors: string[]
}

/**
 * Configure Turso for a project.
 * Saves credentials to .nutausik/config.json.
 */
export function tursoSetup(tursoUrl: string, authToken: string, syncInterval?: number): void {
  const dir = findProjectRoot()
  const config = loadConfig(dir)
  config.turso = { url: tursoUrl, authToken, syncInterval: syncInterval ?? 300 }
  saveConfig(config, dir)
}

/**
 * Show Turso configuration status for the current project.
 */
export function tursoStatus(): { configured: boolean; url?: string; syncedAt?: string } {
  const dir = findProjectRoot()
  const config = loadConfig(dir)
  const tc = (config as Record<string, unknown>).turso as TursoConfig | undefined
  if (!tc?.url) return { configured: false }

  const be = openBackend()
  try {
    const row = be.db.prepare("SELECT value FROM meta WHERE key = 'turso_last_sync'").get() as { value: string } | undefined
    return { configured: true, url: tc.url, syncedAt: row?.value }
  } finally {
    be.close()
  }
}

/**
 * Push local data to Turso, pull remote data, merge.
 * Uses last-write-wins based on updated_at timestamps.
 */
export async function tursoSync(): Promise<SyncResult> {
  const dir = findProjectRoot()
  const config = loadConfig(dir)
  const tc = (config as Record<string, unknown>).turso as TursoConfig | undefined
  if (!tc?.url || !tc?.authToken) {
    return { ok: false, pulled: 0, pushed: 0, conflicts: 0, errors: ['Turso not configured. Run `tausik turso setup` first.'] }
  }

  const result: SyncResult = { ok: true, pulled: 0, pushed: 0, conflicts: 0, errors: [] }
  const remote = createClient({ url: tc.url, authToken: tc.authToken })
  const be = openBackend()

  try {
    // Ensure remote schema exists
    await initRemoteSchema(remote)

    // ── Pull from remote ──────────────────────────────────────
    const remoteTasks = await pullTable(remote, 'tasks')
    const remoteEpics = await pullTable(remote, 'epics')
    const remoteStories = await pullTable(remote, 'stories')
    const remoteMemory = await pullTable(remote, 'memory')
    const remoteDecisions = await pullTable(remote, 'decisions')
    await pullTable(remote, 'sessions')

    // ── Push local to remote ──────────────────────────────────
    const localTasks = be.db.prepare('SELECT * FROM tasks ORDER BY updated_at').all() as Record<string, unknown>[]
    const localEpics = be.db.prepare('SELECT * FROM epics').all() as Record<string, unknown>[]
    const localStories = be.db.prepare('SELECT * FROM stories').all() as Record<string, unknown>[]
    const localMemory = be.db.prepare('SELECT * FROM memory').all() as Record<string, unknown>[]
    const localDecisions = be.db.prepare('SELECT * FROM decisions').all() as Record<string, unknown>[]
    const localSessions = be.db.prepare('SELECT * FROM sessions').all() as Record<string, unknown>[]

    // Push tasks
    for (const row of localTasks) {
      const remoteRow = findById(remoteTasks, row.id)
      if (!remoteRow || isNewer(row, remoteRow, 'updated_at')) {
        await upsertRow(remote, 'tasks', row)
        result.pushed++
      }
    }

    // Push epics
    for (const row of localEpics) {
      const remoteRow = findById(remoteEpics, row.id)
      if (!remoteRow || isNewer(row, remoteRow, 'created_at')) {
        await upsertRow(remote, 'epics', row)
        result.pushed++
      }
    }

    // Push stories
    for (const row of localStories) {
      const remoteRow = findById(remoteStories, row.id)
      if (!remoteRow || isNewer(row, remoteRow, 'created_at')) {
        await upsertRow(remote, 'stories', row)
        result.pushed++
      }
    }

    // Push memory
    for (const row of localMemory) {
      const remoteRow = findById(remoteMemory, row.id)
      if (!remoteRow || isNewer(row, remoteRow, 'updated_at')) {
        await upsertRow(remote, 'memory', row)
        result.pushed++
      }
    }

    // Push decisions
    for (const row of localDecisions) {
      const remoteRow = findById(remoteDecisions, row.id)
      if (!remoteRow || isNewer(row, remoteRow, 'created_at')) {
        await upsertRow(remote, 'decisions', row)
        result.pushed++
      }
    }

    // Push sessions
    for (const row of localSessions) {
      await upsertRow(remote, 'sessions', row)
      result.pushed++
    }

    // ── Pull remote to local ──────────────────────────────────
    const tx = be.db.transaction(() => {
      for (const row of remoteTasks) {
        const localRow = findById(localTasks, row.id)
        if (!localRow) {
          insertRow(be, 'tasks', row)
          result.pulled++
        } else if (isNewer(row, localRow, 'updated_at')) {
          updateRow(be, 'tasks', row)
          result.pulled++
        } else if (isEqual(row, localRow)) {
          // noop — rows match
        } else {
          result.conflicts++
        }
      }

      for (const row of remoteEpics) {
        const localRow = findById(localEpics, row.id)
        if (!localRow) { insertRow(be, 'epics', row); result.pulled++ }
      }

      for (const row of remoteStories) {
        const localRow = findById(localStories, row.id)
        if (!localRow) { insertRow(be, 'stories', row); result.pulled++ }
      }

      for (const row of remoteMemory) {
        const localRow = findById(localMemory, row.id)
        if (!localRow) { insertRow(be, 'memory', row); result.pulled++ }
      }

      for (const row of remoteDecisions) {
        const localRow = findById(localDecisions, row.id)
        if (!localRow) { insertRow(be, 'decisions', row); result.pulled++ }
      }
    })
    tx()

    // Record last sync time
    be.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('turso_last_sync', ?)").run(new Date().toISOString())
    result.ok = true
  } catch (e: unknown) {
    result.ok = false
    result.errors.push((e as Error).message)
  } finally {
    be.close()
    remote.close()
  }

  return result
}

// ── Helpers ─────────────────────────────────────────────────────────

function openBackend(): SQLiteBackend {
  const dir = process.cwd()
  if (!isNutausikProject(dir)) throw new Error('Not a nutausik project')
  const dbPath = findProjectRoot(dir) + '/.nutausik/nutausik.db'
  const db = new Database(dbPath, { timeout: 10_000 })
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  initFreshSchema(db)
  return { db, dbPath, close: () => db.close(), inTransaction: <T>(fn: () => T) => db.transaction(fn)() } as SQLiteBackend
}

async function initRemoteSchema(remote: Client): Promise<void> {
  // Core tables — same schema as local
  const sql = `
    CREATE TABLE IF NOT EXISTS epics (
      id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', description TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stories (
      id INTEGER PRIMARY KEY, epic_id INTEGER, slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', description TEXT,
      created_at TEXT NOT NULL, FOREIGN KEY (epic_id) REFERENCES epics(id)
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY, story_id INTEGER, slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planning',
      stack TEXT, complexity TEXT, role TEXT, score INTEGER,
      goal TEXT, plan TEXT, notes TEXT, acceptance_criteria TEXT,
      scope TEXT, scope_exclude TEXT, started_model_id TEXT, done_model_id TEXT,
      model_mismatch INTEGER DEFAULT 0, relevant_files TEXT,
      started_at TEXT, completed_at TEXT, blocked_at TEXT, archived_at TEXT,
      attempts INTEGER DEFAULT 0, claimed_by TEXT,
      call_budget INTEGER, call_actual INTEGER,
      cost_budget_usd REAL, cost_actual_usd REAL,
      token_budget INTEGER, tokens_actual INTEGER,
      tier TEXT, created_at TEXT, updated_at TEXT,
      FOREIGN KEY (story_id) REFERENCES stories(id)
    );
    CREATE TABLE IF NOT EXISTS memory (
      id INTEGER PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL,
      content TEXT, tags TEXT, task_slug TEXT, archived_at TEXT,
      created_at TEXT, updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS decisions (
      id INTEGER PRIMARY KEY, decision TEXT NOT NULL, task_slug TEXT,
      rationale TEXT, created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, ended_at TEXT,
      summary TEXT, tasks_done TEXT, handoff TEXT, model_id TEXT, model_version TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY, value TEXT NOT NULL
    );
  `
  // Execute each statement separately
  for (const stmt of sql.split(';').filter(s => s.trim())) {
    try {
      await remote.execute(stmt.trim() + ';')
    } catch {
      // table may already exist — ignore
    }
  }
}

async function pullTable(remote: Client, table: string): Promise<Record<string, unknown>[]> {
  try {
    const rs = await remote.execute(`SELECT * FROM "${table}"`)
    return rs.rows as unknown as Record<string, unknown>[]
  } catch {
    return []
  }
}

function findById(rows: Record<string, unknown>[], id: unknown): Record<string, unknown> | undefined {
  return rows.find(r => r.id === id)
}

function isNewer(a: Record<string, unknown>, b: Record<string, unknown>, field: string): boolean {
  const aVal = a[field] as string | undefined
  const bVal = b[field] as string | undefined
  if (!aVal) return false
  if (!bVal) return true
  return aVal > bVal
}

function isEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    if (String(a[k] ?? '') !== String(b[k] ?? '')) return false
  }
  return true
}

async function upsertRow(remote: Client, table: string, row: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(row)
  const cols = keys.map(k => `"${k}"`).join(', ')
  const placeholders = keys.map(() => '?').join(', ')
  const updates = keys.map(k => `"${k}" = excluded."${k}"`).join(', ')
  const values = keys.map(k => row[k])

  const upsertSql = `INSERT INTO "${table}" (${cols}) VALUES (${placeholders}) ON CONFLICT(id) DO UPDATE SET ${updates}`
  // values come from better-sqlite3 which returns null|string|number|bigint
  await remote.execute(upsertSql, values as Array<null | string | number | bigint>)
}

function insertRow(be: SQLiteBackend, table: string, row: Record<string, unknown>): void {
  const keys = Object.keys(row)
  const cols = keys.map(k => `"${k}"`).join(', ')
  const placeholders = keys.map(() => '?').join(', ')
  const values = keys.map(k => row[k])

  be.db.prepare(`INSERT OR IGNORE INTO "${table}" (${cols}) VALUES (${placeholders})`).run(...values)
}

function updateRow(be: SQLiteBackend, table: string, row: Record<string, unknown>): void {
  const keys = Object.keys(row)
  const sets = keys.filter(k => k !== 'id').map(k => `"${k}" = ?`).join(', ')
  const values = keys.filter(k => k !== 'id').map(k => row[k])

  be.db.prepare(`UPDATE "${table}" SET ${sets} WHERE id = ?`).run(...values, row.id)
}
