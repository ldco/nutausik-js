import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { CLI, runShell } from '../../helpers/cli.js'

async function run(cwd: string, args: string): Promise<string> {
  const r = await runShell(`${CLI} ${args}`, { cwd, timeout: 20_000 })
  return r.stdout || r.stderr
}

describe('v0.2.0 MCP Tools', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = mkdtempSync('/tmp/nutausik-test-')
    const r = await run(tmpDir, 'init --name test-project')
    // init prints "TAUSIK initialized" or "Error:..."
    if (r.includes('Error')) throw new Error(`Init failed: ${r}`)
  })

  afterEach(() => {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
  })

  it('context-inject CLI shows no active task when none', async () => {
    const result = await run(tmpDir, 'context-inject')
    expect(result).toContain('nutausik_context')
    expect(result).toContain('No active task')
  })

  it('context-inject shows active task when one is running', async () => {
    const r = await run(tmpDir, 'task quick "test-ctx" --goal "verify ctx" --acceptance "works"')
    // extract slug from output like "Task 'slug' created."
    const slugMatch = r.match(/'([^']+)'/)
    const slug = slugMatch ? slugMatch[1] : 'test-ctx'
    await run(tmpDir, `task start ${slug}`)
    const result = await run(tmpDir, 'context-inject')
    expect(result).toContain('test-ctx')
    expect(result).toContain('Active task')
  })

  it('handoff save/load round-trip', async () => {
    const result = await run(tmpDir, 'handoff-save -s sess-1 -m "test summary"')
    expect(result).toContain('Handoff saved')
    const loaded = await run(tmpDir, 'handoff-load -s sess-1')
    expect(loaded).toContain('sess-1')
    expect(loaded).toContain('test summary')
  })

  it('handoff load latest when no session', async () => {
    await run(tmpDir, 'handoff-save -s sess-a -m "first"')
    await run(tmpDir, 'handoff-save -s sess-b -m "second"')
    const loaded = await run(tmpDir, 'handoff-load')
    expect(loaded).toContain('sess-b')
  })

  it('handoff load non-existent returns not found', async () => {
    const result = await run(tmpDir, 'handoff-load -s no-such')
    expect(result).toContain('No handoff found')
  })

  it('coherence-check passes with simple steps', async () => {
    const result = await run(tmpDir, 'coherence-check --steps "do this,do that"')
    expect(result).toContain('PASSED')
  })

  it('coherence-check flags dead_end memory', async () => {
    await run(tmpDir, 'memory add dead_end "bad-pattern" "Dont use this"')
    const result = await run(tmpDir, 'coherence-check --steps "use bad-pattern here"')
    expect(result).toContain('FAILED')
    expect(result).toContain('bad-pattern')
  })

  it('loop-close generates summary for a task', async () => {
    await run(tmpDir, 'task add loop-me "Loop Task" --goal "test loop"')
    await run(tmpDir, 'task start loop-me')
    await run(tmpDir, 'task log loop-me "step 1 done"')
    await run(tmpDir, 'task log loop-me "step 2 done"')
    const result = await run(tmpDir, 'loop-close -s loop-me')
    expect(result).toContain('UNIFY Loop Close')
    expect(result).toContain('loop-me')
    expect(result).toContain('step 1 done')
  })
})
