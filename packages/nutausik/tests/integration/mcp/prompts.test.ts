import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PROMPTS, promptHandler } from '../../../src/mcp/prompts.js'
import { SQLiteBackend } from '../../../src/backend/database.js'
import * as crud from '../../../src/backend/crud.js'

let tmpDir: string
let originalCwd: string

function dbFile(): string {
  return join(tmpDir, '.nutausik', 'nutausik.db')
}

function seed(): void {
  const be = new SQLiteBackend(dbFile())
  try {
    crud.memoryAdd(be, 'pattern', 'Use WAL', 'Always enable WAL mode for concurrency', 'sqlite')
    crud.memoryAdd(be, 'gotcha', 'Cache invalidation', 'clearConfigCache after chdir', 'config')
    crud.decisionAdd(be, 'Use TypeScript', null, 'Type safety')
    crud.taskAdd(be, 'todo-1', 'Planned work', { goal: 'Do the thing', acceptance_criteria: 'It works' })
  } finally {
    be.close()
  }
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'mcp-prompts-'))
  mkdirSync(join(tmpDir, '.nutausik'), { recursive: true })
  originalCwd = process.cwd()
  process.chdir(tmpDir)
})

afterEach(() => {
  process.chdir(originalCwd)
  rmSync(tmpDir, { recursive: true, force: true })
})

describe('MCP prompts — catalog', () => {
  it('exposes dream, memory and context_inject with descriptions', () => {
    const names = PROMPTS.map((p) => p.name)
    expect(names).toContain('dream')
    expect(names).toContain('memory')
    expect(names).toContain('context_inject')
    for (const p of PROMPTS) {
      expect(p.description).toBeTruthy()
    }
  })
})

describe('MCP prompts — dream', () => {
  it('returns a single user text message describing the dream workflow', async () => {
    const result = await promptHandler('dream', { session_summary: 'Shipped tests' })

    expect(result.messages).toHaveLength(1)
    const msg = result.messages[0]!
    expect(msg.role).toBe('user')
    expect(msg.content.type).toBe('text')
    const text = (msg.content as { text: string }).text
    expect(text).toContain('## Session Dream')
    expect(text).toContain('Shipped tests')
    expect(text).toContain('nutausik_memory_add')
    expect(result.description).toContain('dream')
  })

  it('falls back to "(not provided)" when session_summary is missing', async () => {
    const result = await promptHandler('dream', {})
    const text = (result.messages[0]!.content as { text: string }).text
    expect(text).toContain('(not provided)')
    expect(text).toContain('(no memory yet)')
  })

  it('includes seeded memory and decisions in the dream context', async () => {
    seed()
    const result = await promptHandler('dream', {})
    const text = (result.messages[0]!.content as { text: string }).text
    expect(text).toContain('Use WAL')
    expect(text).toContain('Use TypeScript')
  })
})

describe('MCP prompts — memory', () => {
  it('returns a <nutausik_memory> block with seeded entries', async () => {
    seed()
    const result = await promptHandler('memory', { last: '1' })

    expect(result.messages).toHaveLength(1)
    const msg = result.messages[0]!
    expect(msg.role).toBe('user')
    expect(msg.content.type).toBe('text')
    const text = (msg.content as { text: string }).text

    expect(text).toContain('<nutausik_memory>')
    expect(text).toContain('</nutausik_memory>')
    expect(text).toContain('Recent memory (1):')
    expect(text).toContain('Cache invalidation')
    expect(text).not.toContain('Use WAL')
    expect(result.description).toContain('last 1')
  })

  it('returns a clean-slate message when there is no memory', async () => {
    const result = await promptHandler('memory', {})
    const text = (result.messages[0]!.content as { text: string }).text
    expect(text).toBe('No memory entries found. You have a clean slate.')
  })
})

describe('MCP prompts — context_inject', () => {
  it('returns a NUTAUSIK context block with the "No active task." marker', async () => {
    const result = await promptHandler('context_inject', {})

    expect(result.messages).toHaveLength(1)
    const msg = result.messages[0]!
    expect(msg.role).toBe('user')
    expect(msg.content.type).toBe('text')
    const text = (msg.content as { text: string }).text

    expect(text).toContain('## NUTAUSIK Context')
    expect(text).toContain('<nutausik_context>')
    expect(text).toContain('</nutausik_context>')
    expect(text).toContain('No active task.')
    expect(result.description).toContain('context block')
  })

  it('surfaces planning tasks, memory and decisions from the project', async () => {
    seed()
    const result = await promptHandler('context_inject', {})
    const text = (result.messages[0]!.content as { text: string }).text

    expect(text).toContain('TODO (1):')
    expect(text).toContain('todo-1: Planned work')
    expect(text).toContain('Recent memory:')
    expect(text).toContain('Use WAL')
    expect(text).toContain('Active decisions:')
    expect(text).toContain('Use TypeScript')
    expect(text).toContain('Tasks: 1 total')
  })

  it('honours the json format argument', async () => {
    const result = await promptHandler('context_inject', { format: 'json' })
    const text = (result.messages[0]!.content as { text: string }).text
    expect(text).toContain('<nutausik_context>')
    expect(text).not.toContain('## NUTAUSIK Context')
  })
})

describe('MCP prompts — errors', () => {
  it('throws for an unknown prompt name', async () => {
    await expect(promptHandler('nope', {})).rejects.toThrow('Unknown prompt: nope')
  })

  it('throws when the cwd is not a nutausik project', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'mcp-bare-'))
    process.chdir(bare)
    try {
      await expect(promptHandler('memory', {})).rejects.toThrow('Not a nutausik project')
    } finally {
      process.chdir(tmpDir)
      rmSync(bare, { recursive: true, force: true })
    }
  })
})
