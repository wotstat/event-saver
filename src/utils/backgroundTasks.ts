import { logger } from '@/logger'

const pending = new Set<Promise<unknown>>()

async function track<T>(task: Promise<T>): Promise<T> {
  pending.add(task)
  try {
    return await task
  } finally {
    pending.delete(task)
  }
}

function run(task: Promise<unknown> | null) {
  if (task) track(task).catch(error => logger.error({ error }, 'Background task failed'))
}

function count() {
  return pending.size
}

async function drain() {
  // A request waiting for Redis can still start new tasks during shutdown.
  while (pending.size) await Promise.allSettled(pending)
}

export const backgroundTasks = { track, run, count, drain }
