import { beforeEach, describe, expect, mock, test } from 'bun:test'
import type { OnLootboxOpen } from '@/types/events/onLootboxOpen'

const insertNow = mock((_table: string, _row: Record<string, unknown>) => Promise.resolve())
mock.module('../insert', () => ({ insertNow }))
mock.module('@/logger', () => ({ logger: { warn() {}, error() {} } }))
mock.module('@/pciids/pciids', () => ({ pciDb: {} }))

const { default: process } = await import('./onLootboxOpen')
const { onLootboxOpenSchema } = await import('@/types/validator')

// Synthetic event: no captured account, session or player data.
function event(overrides: Partial<OnLootboxOpen> = {}): OnLootboxOpen {
  return {
    eventName: 'OnLootboxOpen', localtime: '2026-12-03T00:00:00Z',
    region: 'RU', gameVersion: 'test', modVersion: 'test', playerName: 'fixture',
    containerTag: 'ny_2027_big', openByTag: '', isOpenSuccess: true,
    claimed: true, rerollCount: 0, recordBoxCount: 1, openCount: 1, openGroup: 'fixture',
    parsed: {
      credits: 0, gold: 200, freeXP: 0, crystal: 0, eventCoin: 0, equipCoin: 0, bpcoin: 0,
      currencies: [], premium: 0, premium_plus: 3, premium_vip: 0,
      addedVehicles: [], rentedVehicles: [], compensatedVehicles: [], slots: 0, berths: 0,
      items: [], crewBooks: [], boosters: [], discounts: [], equip: [],
      lootboxesTokens: [['ny_2027_big', 8]], bonusTokens: [], extraTokens: [['ny27_mandarin', 250]],
      customizations: [], blueprints: [], selectableCrewbook: [], toys: [], compensatedToys: [], entitlements: [],
    },
    raw: '{"tokens":{"ny27_mandarin":{"count":250,"expires":{"at":1830297600}},"lootBox:400091":{"count":8,"expires":{"at":2524608000}}},"gold":200,"premium_plus":3}',
    ...overrides,
  }
}

function single(overrides: Partial<OnLootboxOpen> = {}): OnLootboxOpen {
  return event({
    openingContextVersion: 1, contextStatus: 'single', lootboxStage: 2,
    guaranteeState: 'not_reached', guaranteeLimitName: 'primary',
    guaranteeFrequency: 50, guaranteeAttemptsBefore: 0,
    guaranteeVehicleTags: ['fixture:primary'], guaranteeLootboxTags: [], tokenCountMode: 'reward',
    ...overrides,
  })
}

function inserted() {
  expect(insertNow).toHaveBeenCalledTimes(1)
  const [table, row] = insertNow.mock.calls[0]
  expect(table).toBe('Event_OnLootboxOpen')
  return row
}

beforeEach(() => insertNow.mockClear())

describe('lootbox context validation and storage', () => {
  test('legacy clients remain accepted and unknown', () => {
    const legacy = event()
    expect(onLootboxOpenSchema(legacy)).toBe(true)
    process(legacy)
    expect(inserted()).toMatchObject({
      openingContextVersion: 0, lootboxStage: null, guaranteeState: 'unknown',
      guaranteeLimitName: null, guaranteeFrequency: null, guaranteeAttemptsBefore: null,
      guaranteeVehicleTags: [], guaranteeLootboxTags: [], contextStatus: 'unknown', tokenCountMode: 'unknown',
    })
  })

  test('stores the pre-opening stage and zero attempts without defaults', () => {
    process(single())
    expect(inserted()).toMatchObject({
      openingContextVersion: 1, lootboxStage: 2, contextStatus: 'single',
      guaranteeState: 'not_reached', guaranteeLimitName: 'primary',
      guaranteeFrequency: 50, guaranteeAttemptsBefore: 0,
      guaranteeVehicleTags: ['fixture:primary'], guaranteeLootboxTags: [], tokenCountMode: 'reward',
      'lootboxes.count': [8], 'extra.count': [250], gold: 200, premiumPlus: 3,
    })
  })

  test('threshold describes the primary pool without removing independent rewards or doubling compensation', () => {
    const threshold = single({ guaranteeState: 'threshold', guaranteeAttemptsBefore: 49 })
    threshold.parsed.addedVehicles = ['fixture:independent']
    threshold.parsed.compensatedVehicles = [['fixture:primary', 'normal', 1000]]
    threshold.parsed.gold = 1200
    process(threshold)
    expect(inserted()).toMatchObject({
      guaranteeState: 'threshold', guaranteeAttemptsBefore: 49,
      guaranteeVehicleTags: ['fixture:primary'], addedVehicles: ['fixture:independent'],
      'compensatedVehicles.tag': ['fixture:primary'], 'compensatedVehicles.gold': [1000], gold: 1200,
      'lootboxes.count': [8],
    })
  })

  test.each([
    { contextStatus: 'batch' as const },
    { openCount: 5 },
    { recordBoxCount: 5 },
  ])('does not attach a single stage to an ambiguous batch: %j', overrides => {
    process(single(overrides))
    expect(inserted()).toMatchObject({
      openingContextVersion: 1, contextStatus: 'batch', lootboxStage: null, guaranteeState: 'unknown',
      guaranteeLimitName: null, guaranteeFrequency: null, guaranteeAttemptsBefore: null,
      guaranteeVehicleTags: [], guaranteeLootboxTags: [], tokenCountMode: 'reward',
    })
  })

  test('an unversioned partial context cannot turn old data into stage 1 or a random roll', () => {
    process(event({ lootboxStage: 1, guaranteeState: 'not_reached', contextStatus: 'single', tokenCountMode: 'net' }))
    expect(inserted()).toMatchObject({
      openingContextVersion: 0, contextStatus: 'unknown', lootboxStage: null,
      guaranteeState: 'unknown', tokenCountMode: 'net',
    })
  })

  test.each(['guaranteeVehicleTags', 'guaranteeLootboxTags'] as const)(
    'does not classify missing %s as an empty independent group', field => {
    const partial = single()
    delete partial[field]
    process(partial)
    expect(inserted()).toMatchObject({
      openingContextVersion: 1, contextStatus: 'unknown', lootboxStage: null,
      guaranteeState: 'unknown', guaranteeVehicleTags: [], guaranteeLootboxTags: [], tokenCountMode: 'reward',
    })
  })

  test('explicit nulls and an unknown single-opening context are valid', () => {
    process(single({
      lootboxStage: null, guaranteeState: 'unknown', guaranteeLimitName: null,
      guaranteeFrequency: null, guaranteeAttemptsBefore: null,
      guaranteeVehicleTags: [], guaranteeLootboxTags: [],
    }))
    expect(inserted()).toMatchObject({ lootboxStage: null, guaranteeFrequency: null, guaranteeAttemptsBefore: null })
  })

  test('records an explicitly inapplicable guarantee distinctly from missing data', () => {
    process(single({ guaranteeState: 'not_applicable', guaranteeLimitName: null, guaranteeFrequency: 0 }))
    expect(inserted()).toMatchObject({ guaranteeState: 'not_applicable', guaranteeFrequency: 0 })
  })

  test('a known stage with missing counter history remains unknown for guarantee statistics', () => {
    process(single({ guaranteeState: 'unknown', guaranteeAttemptsBefore: null }))
    expect(inserted()).toMatchObject({
      contextStatus: 'single', lootboxStage: 2, guaranteeState: 'unknown',
      guaranteeFrequency: 50, guaranteeAttemptsBefore: null, guaranteeVehicleTags: ['fixture:primary'],
    })
  })

  test.each([
    ['missing frequency', { guaranteeFrequency: undefined }],
    ['null frequency', { guaranteeFrequency: null }],
    ['zero frequency', { guaranteeFrequency: 0 }],
    ['missing attempts', { guaranteeAttemptsBefore: undefined }],
    ['null attempts', { guaranteeAttemptsBefore: null }],
    ['missing limit', { guaranteeLimitName: undefined }],
    ['null limit', { guaranteeLimitName: null }],
    ['empty limit', { guaranteeLimitName: '' }],
    ['unreported threshold', { guaranteeAttemptsBefore: 49 }],
    ['threshold before its counter', { guaranteeState: 'threshold' }],
    ['inapplicable nonzero frequency', { guaranteeState: 'not_applicable', guaranteeLimitName: null }],
    ['inapplicable named limit', { guaranteeState: 'not_applicable', guaranteeFrequency: 0 }],
    ['inapplicable missing limit', { guaranteeState: 'not_applicable', guaranteeFrequency: 0, guaranteeLimitName: undefined }],
  ] satisfies [string, Partial<OnLootboxOpen>][])(
    'downgrades an unsupported guarantee claim while preserving the stage and pool: %s', (_name, overrides) => {
    process(single(overrides))
    expect(inserted()).toMatchObject({
      contextStatus: 'single', lootboxStage: 2, guaranteeState: 'unknown',
      guaranteeVehicleTags: ['fixture:primary'], guaranteeLootboxTags: [], tokenCountMode: 'reward',
    })
  })

  test.each([
    { lootboxStage: 0 }, { lootboxStage: -1 }, { lootboxStage: 1.5 }, { lootboxStage: 65536 },
    { guaranteeFrequency: -1 }, { guaranteeFrequency: 1.5 }, { guaranteeFrequency: 4294967296 },
    { guaranteeAttemptsBefore: -1 }, { guaranteeAttemptsBefore: 1.5 }, { guaranteeAttemptsBefore: 4294967296 },
    { guaranteeState: false }, { guaranteeState: 'forced' }, { contextStatus: 'after_opening' },
    { tokenCountMode: 'unknown' }, { openingContextVersion: 2 }, { guaranteeVehicleTags: [123] },
  ])('rejects invalid context without attempting an insert: %j', overrides => {
    const invalid = { ...single(), ...overrides }
    expect(onLootboxOpenSchema(invalid)).toBe(false)
    process(invalid)
    expect(insertNow).not.toHaveBeenCalled()
  })
})
