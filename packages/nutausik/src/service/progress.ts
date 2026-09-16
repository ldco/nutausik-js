/**
 * Durable workflow read model.
 *
 * A workflow is a task whose `plan` is an ordered list of steps. Step completion
 * is recorded in `reasoning_steps` as `Step <n> completed` (see
 * `nutausik_task_step`), so progress is a pure function of the task row plus the
 * steps recorded for it — no new table, no migration.
 *
 * See docs/adr/005-durable-workflows.md for the surrounding design.
 */

export interface PlanTask {
  slug: string
  status: string
  plan: string | null
}

export interface ReasoningRecord {
  kind: string
  content: string
}

export interface ProgressStep {
  n: number
  text: string
  done: boolean
}

export interface TaskProgress {
  slug: string
  status: string
  total: number
  completed: number
  complete: boolean
  next: { n: number; text: string } | null
  steps: ProgressStep[]
}

/** Parse a plan into ordered step texts: a JSON array, or a markdown/numbered list. */
export function parsePlan(plan: string | null | undefined): string[] {
  if (!plan) return []
  const trimmed = plan.trim()
  if (trimmed.length === 0) return []

  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => {
            if (typeof item === "string") return item.trim()
            if (item && typeof item === "object") {
              const candidate = item.step ?? item.text ?? item.title ?? item.description
              return typeof candidate === "string" ? candidate.trim() : ""
            }
            return ""
          })
          .filter((text) => text.length > 0)
      }
    } catch {
      // Not valid JSON — fall through to the markdown parser.
    }
  }

  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim())
    .filter((line) => line.length > 0)
}

/** Step numbers recorded as completed. */
export function completedSteps(records: ReasoningRecord[]): Set<number> {
  const done = new Set<number>()
  for (const record of records) {
    if (record.kind !== "action") continue
    const match = record.content.match(/step\s+(\d+)\s+completed/i)
    if (match && match[1]) done.add(Number(match[1]))
  }
  return done
}

/**
 * Where a task's plan stands. `complete` is true only when every step is done —
 * unlike the task's own `plan_complete`, which merely means "a plan exists".
 */
export function taskProgress(task: PlanTask, records: ReasoningRecord[]): TaskProgress {
  const texts = parsePlan(task.plan)
  const done = completedSteps(records)
  const steps: ProgressStep[] = texts.map((text, index) => ({
    n: index + 1,
    text,
    done: done.has(index + 1),
  }))
  const nextStep = steps.find((step) => !step.done) ?? null
  return {
    slug: task.slug,
    status: task.status,
    total: steps.length,
    completed: steps.filter((step) => step.done).length,
    complete: steps.length > 0 && steps.every((step) => step.done),
    next: nextStep ? { n: nextStep.n, text: nextStep.text } : null,
    steps,
  }
}
