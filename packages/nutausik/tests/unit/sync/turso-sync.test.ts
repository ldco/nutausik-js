import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { tursoSetup, tursoStatus, tursoSync } from '../../../src/sync/turso-sync.js'
import { clearConfigCache } from '../../../src/config.js'

let tmpDir: string
let originalCwd: string

function configFile(): string {
  return join(tmpDir, '.nutausik', 'config.json')
}

function readWrittenConfig(): Record<string, unknown> {
  return JSON.parse(readFileSync(configFile(), 'utf-8')) as Record<string, unknown>
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'turso-sync-'))
  mkdirSync(join(tmpDir, '.nutausik'), { recursive: true })
  originalCwd = process.cwd()
  process.chdir(tmpDir)
  clearConfigCache()
})

afterEach(() => {
  process.chdir(originalCwd)
  clearConfigCache()
  rmSync(tmpDir, { recursive: true, force: true })
})

describe('tursoStatus — unconfigured', () => {
  it('reports configured: false when project has no turso config', () => {
    const status = tursoStatus()
    expect(status).toEqual({ configured: false })
    expect(status.url).toBeUndefined()
  })
})

describe('tursoSetup — local config write (no network)', () => {
  it('writes turso credentials to .nutausik/config.json', () => {
    tursoSetup('libsql://example.turso.io', 'secret-token', 42)

    expect(existsSync(configFile())).toBe(true)
    const config = readWrittenConfig()
    expect(config.turso).toEqual({
      url: 'libsql://example.turso.io',
      authToken: 'secret-token',
      syncInterval: 42,
    })
  })

  it('defaults syncInterval to 300 seconds', () => {
    tursoSetup('libsql://example.turso.io', 'secret-token')
    const config = readWrittenConfig()
    expect((config.turso as { syncInterval: number }).syncInterval).toBe(300)
  })

  it('reports configured: true after setup without touching the network', () => {
    tursoSetup('libsql://example.turso.io', 'secret-token')

    const status = tursoStatus()
    expect(status.configured).toBe(true)
    expect(status.url).toBe('libsql://example.turso.io')
    // No sync has run yet, so there is no recorded timestamp.
    expect(status.syncedAt).toBeUndefined()
  })
})

describe('tursoSync — unconfigured', () => {
  it('returns ok: false with a setup hint and zero counters', async () => {
    const result = await tursoSync()

    expect(result.ok).toBe(false)
    expect(result.pulled).toBe(0)
    expect(result.pushed).toBe(0)
    expect(result.conflicts).toBe(0)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('not configured')
    expect(result.errors[0]).toContain('turso setup')
  })
})
