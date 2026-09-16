import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { initFreshSchema } from '../../src/backend/init.js'
import * as crud from '../../src/backend/crud.js'
import { completedSteps, parsePlan, taskProgress } from '../../src/service/progress.js'

function makeBe() {
  const db = new Database(':memory:')
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  initFreshSchema(db)
  return { db, be: { db, close: () => db.close(), inTransaction: (fn: () => unknown) => fn(), dbPath: ':memory:' } as never }
}

describe('parsePlan', () => {
  it('parses a JSON array of strings', () => {
    expect(parsePlan('["alpha", "beta"]')).toEqual(['alpha', 'beta'])
  })

  it('parses a JSON array of objects', () => {
    expect(parsePlan('[{"step":"alpha"},{"text":"beta"},{"title":"gamma"}]')).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('parses a markdown list', () => {
    expect(parsePlan('- alpha\n* beta\n+ gamma')).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('parses a numbered list and strips the numbering', () => {
    expect(parsePlan('1. alpha\n2) beta')).toEqual(['alpha', 'beta'])
  })

  it('returns nothing for an absent, empty or whitespace plan', () => {
    expect(parsePlan(null)).toEqual([])
    expect(parsePlan(undefined)).toEqual([])
    expect(parsePlan('   ')).toEqual([])
  })

  it('falls back to line parsing when the JSON is malformed', () => {
    expect(parsePlan('["unterminated')).toEqual(['["unterminated'])
  })
})

describe('completedSteps', () => {
  it('reads Step N completed from action records, case-insensitively', () => {
    const done = completedSteps([
      { kind: 'action', content: 'Step 1 completed' },
      { kind: 'action', content: 'step 3 COMPLETED' },
    ])
    expect([...done].sort()).toEqual([1, 3])
  })

  it('ignores other kinds and unrelated content', () => {
    const done = completedSteps([
      { kind: 'intent', content: 'Step 2 completed' },
      { kind: 'action', content: 'Started step 2' },
    ])
    expect(done.size).toBe(0)
  })
})

describe('taskProgress', () => {
  const task = { slug: 'demo', status: 'active', plan: '["one","two","three"]' }

  it('reports an unfinished plan with the next step', () => {
    const progress = taskProgress(task, [{ kind: 'action', content: 'Step 1 completed' }])
    expect(progress.total).toBe(3)
    expect(progress.completed).toBe(1)
    expect(progress.complete).toBe(false)
    expect(progress.next).toEqual({ n: 2, text: 'two' })
    expect(progress.steps.map((s) => s.done)).toEqual([true, false, false])
  })

  it('is complete only when every step is done', () => {
    const progress = taskProgress(task, [
      { kind: 'action', content: 'Step 1 completed' },
      { kind: 'action', content: 'Step 2 completed' },
      { kind: 'action', content: 'Step 3 completed' },
    ])
    expect(progress.complete).toBe(true)
    expect(progress.completed).toBe(3)
    expect(progress.next).toBeNull()
  })

  it('treats a task without a plan as not complete and without a next step', () => {
    const progress = taskProgress({ slug: 'demo', status: 'planning', plan: null }, [])
    expect(progress.total).toBe(0)
    expect(progress.complete).toBe(false)
    expect(progress.next).toBeNull()
  })

  it('keeps the plan text next to each mark: a mismatch is visible, not silent', () => {
    const progress = taskProgress({ slug: 'demo', status: 'active', plan: '["renamed step"]' }, [
      { kind: 'action', content: 'Step 1 completed' },
    ])
    expect(progress.steps[0]).toEqual({ n: 1, text: 'renamed step', done: true })
  })
})

describe('task_step round-trip (durable ledger)', () => {
  it('survives a fresh read and reports the next step', () => {
    const { be } = makeBe()
    crud.taskAdd(be, 'workflow', 'A durable workflow')
    crud.taskUpdate(be, 'workflow', { plan: JSON.stringify(['open the door', 'walk through', 'close it']) })
    crud.reasoningStepAdd(be, 'workflow', 1, 'action', 'Step 1 completed')

    const task = crud.taskGet(be, 'workflow')
    expect(task).toBeDefined()
    const records = crud.reasoningStepList(be, 'workflow')
    const progress = taskProgress(task!, records)

    expect(progress.completed).toBe(1)
    expect(progress.next).toEqual({ n: 2, text: 'walk through' })

    // The ledger is per task: another task's marks do not leak in.
    crud.taskAdd(be, 'other', 'Another task')
    crud.reasoningStepAdd(be, 'other', 1, 'action', 'Step 1 completed')
    const isolated = taskProgress(task!, crud.reasoningStepList(be, 'workflow'))
    expect(isolated.completed).toBe(1)
  })
})
