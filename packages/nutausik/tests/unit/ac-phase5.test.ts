import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { CLI, runShell, type RunResult } from '../helpers/cli.js'

function run(args: string, cwd: string): Promise<RunResult> {
  return runShell(`${CLI} ${args}`, { cwd, timeout: 20_000 })
}

describe('Phase 5 — CLI AC items', () => {
  let tmpDir: string
  beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), 'cli-ac-')) })
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }) })

  describe('AC-5.1: init', () => {
    it('creates .nutausik directory with config', async () => {
      const r = await run('init --name test-project', tmpDir)
      expect(r.exitCode).toBe(0)
      expect(r.stdout).toContain('TAUSIK initialized')
    })
  })

  describe('AC-5.20: exit codes', () => {
    it('returns 0 on successful init', async () => {
      expect((await run('init --name test', tmpDir)).exitCode).toBe(0)
    })

    it('returns 0 on status', async () => {
      await run('init --name test', tmpDir)
      expect((await run('status', tmpDir)).exitCode).toBe(0)
    })

    it('returns 0 on task add', async () => {
      await run('init --name test', tmpDir)
      expect((await run('task add t1 "T1" --goal "G" --acceptance "AC"', tmpDir)).exitCode).toBe(0)
    })

    it('returns 0 on task list', async () => {
      await run('init --name test', tmpDir)
      await run('task add t1 "T1"', tmpDir)
      expect((await run('task list', tmpDir)).exitCode).toBe(0)
    })

    it('returns nonzero on missing command', async () => {
      const r = await run('nonexistent-command', tmpDir)
      expect(r.exitCode).toBe(1)
    })

    it('returns nonzero on error', async () => {
      await run('init --name test', tmpDir)
      const r = await run('task start nonexistent', tmpDir)
      expect(r.exitCode).toBe(1)
    })
  })

  describe('AC-5.21: help text', () => {
    it('--help displays usage info', async () => {
      const r = await run('--help', tmpDir)
      expect(r.exitCode).toBe(0)
      expect(r.stdout).toContain('Usage')
    })

    it('task --help shows task commands', async () => {
      const r = await run('task --help', tmpDir)
      expect(r.exitCode).toBe(0)
      expect(r.stdout).toContain('add')
      expect(r.stdout).toContain('start')
      expect(r.stdout).toContain('done')
    })
  })
})
