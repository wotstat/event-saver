import { Hono } from 'hono'
import { cors } from 'hono/cors'

import routes from './routes'
import { backgroundTasks } from './utils/backgroundTasks'
import { clickhouse, connect as clickhouseConnect } from './db/index'
import { redis } from './redis/index'
import { logger, connect as loggerConnect, closeLogger } from './logger'


const hono = new Hono()
hono.use(cors())

hono.route('/', routes)

try {
  console.log('Connecting to Loki...')
  if (!await loggerConnect()) {
    throw new Error('Loki is not available')
  }

  logger.info('Connecting to ClickHouse...')
  if (!await clickhouseConnect({ timeout: 10 })) {
    throw new Error('ClickHouse is not available')
  }

  logger.info('Connecting to Redis...')
  await redis.connect()
}
catch (error: any) {
  logger.error({ error }, `Server error: ${error.message}`)
  console.error(`Server error: ${error.message}`)
  await new Promise(resolve => logger.flush(() => resolve(true)))

  process.exit(1)
}

const server = Bun.serve({
  port: Bun.env.PORT,
  fetch: hono.fetch,
})

logger.info(`Server is listening on port ${server.port}`)

let shuttingDown = false
async function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true

  // Allow a full ClickHouse request (120s) and leave headroom before Docker's SIGKILL.
  const started = Date.now()
  setTimeout(() => {
    console.error('Shutdown timed out', { requests: server.pendingRequests, pendingTasks: backgroundTasks.count() })
    process.exit(1)
  }, 135_000)

  try {
    logger.info({ signal, requests: server.pendingRequests, pendingTasks: backgroundTasks.count() }, 'Shutting down')
    await server.stop()
    await backgroundTasks.drain()
    redis.close()
    await clickhouse.close()
    logger.info({ durationMs: Date.now() - started }, 'Event processing finished')
    await closeLogger()
    process.exit(0)
  } catch (error) {
    console.error('Shutdown failed', error)
    process.exit(1)
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
