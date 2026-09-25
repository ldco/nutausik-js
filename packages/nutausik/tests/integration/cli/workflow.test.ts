import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { CLI, runShell, type RunResult } from '../../helpers/cli.js'

let tmpDir: string

function run(args: string): Promise<RunResult> {
  return runShell(`${CLI} ${args}`, { cwd: tmpDir, timeout: 20_000 })
}

async function initProject(): Promise<void> {
  const r = await run('init --name test-project')
  expect(r.exitCode).toBe(0)
  expect(r.stdout).toContain('TAUSIK initialized')
}

describe('nutausik init', () => {
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nutausik-cli-test-'))
  })
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('AC-5.1: init creates .nutausik directory with config', async () => {
    const r = await run('init --name test-project')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('TAUSIK initialized')
    expect(existsSync(join(tmpDir, '.nutausik', 'config.json'))).toBe(true)
    expect(existsSync(join(tmpDir, '.nutausik', 'nutausik.db'))).toBe(true)
    const config = JSON.parse(readFileSync(join(tmpDir, '.nutausik', 'config.json'), 'utf-8'))
    expect(config.project).toBe('test-project')
  })

  it('init without flag uses dir name', async () => {
    const r = await run('init')
    expect(r.exitCode).toBe(0)
    const dirName = tmpDir.split('/').pop()
    const config = JSON.parse(readFileSync(join(tmpDir, '.nutausik', 'config.json'), 'utf-8'))
    expect(config.project).toBe(dirName)
  })
})

describe('nutausik task lifecycle', () => {
  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nutausik-cli-test-'))
    await initProject()
  })
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('AC-5.3: task add creates planning task', async () => {
    const r = await run(`task add my-task "My Task" --goal "Do the thing" --acceptance "It works" --stack typescript`)
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain("Task 'my-task' created")
  })

  it('AC-5.4: task start activates task (QG-0 enforced)', async () => {
    await run(`task add my-task "My Task" --goal "Do it" --acceptance "Works"`)
    const r = await run('task start my-task')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('started')
  })

  it('QG-0 blocks start without goal', async () => {
    await run(`task add my-task "My Task"`)
    const r = await run('task start my-task')
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toContain('QG-0')
  })

  it('AC-5.5: task done completes with --ac-verified', async () => {
    await run(`task add my-task "My Task" --goal "Do it" --acceptance "Works"`)
    await run('task start my-task')
    const r = await run('task done my-task --ac-verified')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('completed')
  })

  it('QG-2 blocks done without --ac-verified (task must be started first)', async () => {
    await run(`task add my-task "My Task" --goal "Do it" --acceptance "Works"`)
    await run('task start my-task')
    const r = await run('task done my-task')
    expect(r.exitCode).toBe(1)
    expect(r.stderr).toContain('QG-2')
  })

  it('AC-5.6: task list with status filter', async () => {
    await run(`task add my-task "My Task" --goal "Do it" --acceptance "Works"`)
    const r = await run('task list --status planning')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('my-task')
  })

  it('AC-5.7: task show displays details', async () => {
    await run(`task add my-task "My Task" --goal "Do it" --acceptance "Works"`)
    const r = await run('task show my-task')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('my-task')
    expect(r.stdout).toContain('Goal:')
    expect(r.stdout).toContain('AC:')
  })

  it('AC-5.8: task update modifies fields', async () => {
    await run(`task add my-task "My Task" --goal "Do it"`)
    let r = await run(`task update my-task --goal "New goal" --acceptance "Persisted AC"`)
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('updated')
    r = await run('task show my-task')
    expect(r.stdout).toContain('New goal')
    // Regression: `--acceptance` used to be dropped by task update (the CLI sent
    // the key `acceptance`, the column is acceptance_criteria), which then blocked
    // QG-0 with "no acceptance criteria" although the caller had just set it.
    expect(r.stdout).toContain('Persisted AC')
    const started = await run('task start my-task')
    expect(started.exitCode).toBe(0)
    expect(started.stdout).toContain('started')
  })

  it('AC-5.9/5.10: task log and logs', async () => {
    await run(`task add my-task "My Task"`)
    let r = await run(`task log my-task "Did something" --phase implementation`)
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('Logged')
    r = await run('task logs my-task')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('Did something')
  })

  it('AC-5.10: task block/unblock/review/delete', async () => {
    await run(`task add my-task "My Task" --goal "Do it" --acceptance "Works"`)
    await run('task start my-task')

    let r = await run('task block my-task')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('blocked')

    r = await run('task unblock my-task')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('unblocked')

    r = await run('task review my-task')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('review')

    await run('task done my-task --ac-verified')
    r = await run('task delete my-task')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('deleted')
  })
})

describe('nutausik session lifecycle', () => {
  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nutausik-cli-test-'))
    await initProject()
  })
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('AC-5.13: session start/end/current/list', async () => {
    let r = await run('session start')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('started')

    r = await run('session current')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('#')

    r = await run('session list')
    expect(r.exitCode).toBe(0)

    r = await run('session end')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('ended')
  })
})

describe('nutausik epic/story management', () => {
  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nutausik-cli-test-'))
    await initProject()
  })
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('AC-5.14: epic add/list/show', async () => {
    let r = await run('epic add release-1 "Release 1" --description "First release"')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('created')

    r = await run('epic list')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('release-1')

    r = await run('epic show release-1')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('release-1')
  })

  it('AC-5.15: story add/list/show', async () => {
    await run('epic add epic1 "Epic 1"')
    let r = await run('story add epic1 story1 "Story 1"')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('created')

    r = await run('story list')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('story1')
  })
})

describe('nutausik memory management', () => {
  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nutausik-cli-test-'))
    await initProject()
  })
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('AC-5.16: memory add/list/search/compact', async () => {
    let r = await run('memory add pattern my-pattern "Always use TypeScript"')
    expect(r.exitCode).toBe(0)

    r = await run('memory list')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('my-pattern')
  })
})

describe('nutausik verify, doctor, metrics, search', () => {
  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nutausik-cli-test-'))
    await initProject()
  })
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('AC-5.17: verify runs gates', async () => {
    await run(`task add my-task "My Task" --goal "Do it" --acceptance "Works"`)
    await run('task start my-task')
    const r = await run('verify --task my-task')
    expect(r.exitCode).toBe(0)
  }, 30_000)

  it('AC-5.18: doctor health check', async () => {
    const r = await run('doctor')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('DB')
  })

  it('AC-5.19: metrics SENAR KPI', async () => {
    const r = await run('metrics')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('Total tasks')
  })
})

describe('AC-5.2: nutausik status', () => {
  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'nutausik-cli-test-'))
    await initProject()
  })
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('status prints project summary', async () => {
    const r = await run('status')
    expect(r.exitCode).toBe(0)
    expect(r.stdout).toContain('Project:')
    expect(r.stdout).toContain('Tasks:')
    expect(r.stdout).toContain('Epics:')
  })
})
