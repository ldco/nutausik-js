/**
 * Async child-process helpers for CLI/MCP/hook integration tests.
 *
 * Why async: these tests used to spawn the CLI with `child_process.execSync`.
 * execSync blocks the Node event loop of the vitest worker, so the worker cannot
 * service the RPC channel that vitest uses to report task updates. Once a file
 * spends >60s of wall-clock time inside synchronous subprocess calls (the birpc
 * default timeout) a pending `onTaskUpdate` is declared timed out — vitest
 * reports "[vitest-worker]: Timeout calling onTaskUpdate" and the run exits 1
 * even though every test passed. Every command here therefore runs through the
 * asynchronous child_process APIs, keeping the worker's event loop responsive.
 */
import { exec, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const execAsync = promisify(exec)

const HELPERS_DIR = dirname(fileURLToPath(import.meta.url))

/** Absolute path to the package root (packages/nutausik). */
export const PACKAGE_ROOT = resolve(HELPERS_DIR, '..', '..')

const TSX_CLI_CANDIDATES = [
  resolve(PACKAGE_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
  resolve(PACKAGE_ROOT, '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs'),
]
const TSX_CLI = TSX_CLI_CANDIDATES.find(existsSync) ?? TSX_CLI_CANDIDATES[0]!

/**
 * Build a shell command that runs a TypeScript entry point with the local tsx
 * compiler. Uses `node <tsx>` instead of `npx tsx` so no extra process is
 * spawned (and no package is re-resolved) on every single invocation.
 */
export function tsxCommand(entry: string): string {
  return `${quote(process.execPath)} ${quote(TSX_CLI)} ${quote(entry)}`
}

/** The nutausik CLI entry point, runnable as `${CLI} <args>`. */
export const CLI = tsxCommand(resolve(PACKAGE_ROOT, 'src', 'cli', 'index.ts'))

/** The MCP stdio server entry point, runnable as `${MCP} < args`. */
export const MCP = tsxCommand(resolve(PACKAGE_ROOT, 'src', 'mcp', 'index.ts'))

/** Directory containing the project's Claude-style hook scripts. */
export const HOOKS_DIR = resolve(PACKAGE_ROOT, 'src', 'hooks')

function quote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

export interface RunResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface RunOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  timeout?: number
}

const DEFAULT_TIMEOUT = 20_000

function failure(partial: { stdout?: string; stderr?: string; code?: number | string | null }): RunResult {
  return {
    stdout: (partial.stdout ?? '').trim(),
    stderr: (partial.stderr ?? '').trim(),
    exitCode: typeof partial.code === 'number' ? partial.code : 1,
  }
}

/**
 * Run a shell command asynchronously (drop-in async replacement for execSync,
 * including shell quoting semantics). Never throws: a non-zero exit is reported
 * through `exitCode`, matching the previous sync helpers' contracts.
 */
export async function runShell(command: string, options: RunOptions = {}): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execAsync(command, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      encoding: 'utf-8',
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
    })
    return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode: 0 }
  } catch (e: unknown) {
    const err = e as { stdout?: string; stderr?: string; code?: number | string | null }
    return failure(err)
  }
}

/**
 * Run a shell command asynchronously, feeding `input` to its stdin. Needed for
 * the hook scripts and the MCP stdio server, which read their JSON payload from
 * stdin (exec/execFile have no `input` option).
 */
export function runShellWithInput(
  command: string,
  options: RunOptions & { input: string },
): Promise<RunResult> {
  return new Promise((resolveRun) => {
    const child = spawn(command, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      shell: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      settled = true
      child.kill('SIGKILL')
      resolveRun({ stdout: stdout.trim(), stderr: stderr.trim() || 'ETIMEDOUT', exitCode: 1 })
    }, options.timeout ?? DEFAULT_TIMEOUT)
    timer.unref?.()

    child.stdout?.setEncoding('utf-8')
    child.stderr?.setEncoding('utf-8')
    child.stdout?.on('data', (chunk: string) => { stdout += chunk })
    child.stderr?.on('data', (chunk: string) => { stderr += chunk })

    child.on('error', (e) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveRun({ stdout: stdout.trim(), stderr: `${stderr}${e.message}`.trim(), exitCode: 1 })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveRun({ stdout: stdout.trim(), stderr: stderr.trim(), exitCode: code ?? 1 })
    })

    child.stdin?.end(options.input)
  })
}
