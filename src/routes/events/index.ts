import { Hono } from 'hono'
import { backgroundTasks } from '@/utils/backgroundTasks'
import type { InsertTask } from './insert'

import OnBattleResult from './processors/onBattleResult'
import OnBattleStart from './processors/onBattleStart'
import OnShot from './processors/onShot'
import OnLootboxOpen from './processors/onLootboxOpen'
import OnRaccoonRaidReward from './processors/onRaccoonRaidReward'
import OnMoeInfo from './processors/onMoeInfo'
import OnComp7Info from './processors/OnComp7Info'
import OnAccountStats from './processors/onAccountStats'

import { redis } from '@/redis/index'

import { onBattleStartSchema } from '@/types/validator'
import { uuid } from '@/utils/uuid'

import { createVerifier, createSigner } from 'fast-jwt'
import { logger } from '@/logger'

const verify = createVerifier({ key: Bun.env.JWT_SECRET, cache: true })
const sign = createSigner({ key: Bun.env.JWT_SECRET, expiresIn: '1h' })
const lifetime = process.env.REDIS_BATTLE_TOKEN_LIFETIME ? Number.parseInt(process.env.REDIS_BATTLE_TOKEN_LIFETIME) : 30 * 60
const EVENT_DEDUPLICATION_TTL = 60 * 3 // 3 minutes

const router = new Hono()

// Every processor must return the insert promise or explicitly skip the event.
type EventProcessor = (...args: never[]) => InsertTask | null

const supportedEvents = {
  'OnBattleStart': OnBattleStart,
  'OnBattleResult': OnBattleResult,
  'OnShot': OnShot
} satisfies Record<string, EventProcessor>

const supportedHangarEvents = {
  'OnLootboxOpen': OnLootboxOpen,
  'OnRaccoonRaidReward': OnRaccoonRaidReward,
  'OnMoeInfo': OnMoeInfo,
  'OnComp7Info': OnComp7Info,
  'OnAccountStats': OnAccountStats,
} satisfies Record<string, EventProcessor>

// Client disconnects can leave a handler running after server.stop() resolves.
router.use((_, next) => backgroundTasks.track(next()))

function processEvent(eventName: string, event: { token: string }) {
  if (eventName in supportedEvents) {
    const token = event.token
    try {
      const data = verify(token)
      if ('id' in data && typeof data.id === 'string')
        backgroundTasks.run(supportedEvents[eventName as keyof typeof supportedEvents](data.id, event as any))
    } catch (error) {
      logger.warn({ error, eventName }, `JWT verification failed for event ${eventName}`)
    }
  } else {
    logger.error({ eventName }, `Unsupported battle event: ${eventName}`)
  }
}

function processHangarEvent(eventName: string, event: unknown) {
  if (eventName in supportedHangarEvents) {
    backgroundTasks.run(supportedHangarEvents[eventName as keyof typeof supportedHangarEvents](event))
  } else {
    logger.error({ eventName }, `Unsupported hangar event: ${eventName}`)
  }
}

router.post('/OnBattleStart', async c => {
  const body = await c.req.json()

  if (!onBattleStartSchema(body)) {
    logger.warn({ errors: onBattleStartSchema.errors }, 'Validation failed for OnBattleStart event')
    return c.json(Bun.env.DEBUG ? onBattleStartSchema.errors : '', 400)
  }

  const cacheKey = `onBattleStart:${body.accountDBID}-${body.arenaID}`

  const replay = await redis.get(cacheKey)
  if (replay) {
    return c.text(replay)
  } else {
    const id = uuid()
    const token = sign({ id })
    await redis.setex(cacheKey, lifetime, token)
    backgroundTasks.run(OnBattleStart(id, body))
    return c.text(token)
  }
})

function isEventBody(body: any): body is { events: { eventName: string }[] } {
  if (typeof body !== 'object' || body === null) return false

  return 'events' in body &&
    Array.isArray(body.events) &&
    body.events.length > 0 &&
    body.events.every((event: any) => typeof event === 'object' && 'eventName' in event)
}

function isTokenEvent(event: any): event is { token: string } {
  return typeof event === 'object' && event !== null && 'token' in event && typeof event.token === 'string'
}

router.post('/send', async c => {
  const body = await c.req.json()

  try {
    if (isEventBody(body)) {

      const deduplicationId = 'deduplicationId' in body ? body.deduplicationId : null
      if (deduplicationId) {
        const key = `deduplication:${deduplicationId}`
        const existing = await redis.exists(key)
        if (existing) return c.text('')
        await redis.setex(key, EVENT_DEDUPLICATION_TTL, '1')
      }

      for (const event of body.events) {
        if (isTokenEvent(event)) processEvent(event.eventName, event)
        else processHangarEvent(event.eventName, event)
      }
    }
  }
  catch (error: any) {
    logger.error({ error }, `Error processing events: ${error.message}`)
  }
  finally {
    return c.text('')
  }
})

export default router
