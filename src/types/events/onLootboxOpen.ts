import type { LegacyHangarEvent } from '../utils/event'
import type { UInt8, UInt16 } from '../utils/primitives'

/** @asType integer
 * @minimum 1
 * @maximum 65535
 */
type LootboxStage = number

/** @asType integer
 * @minimum 0
 * @maximum 4294967295
 */
type GuaranteeFrequency = number

/** @asType integer
 * @minimum 0
 * @maximum 4294967295
 */
type GuaranteeAttempts = number

/** Context of an opening, captured before rewards update the account state. */
export interface LootboxOpeningContext {
  /** Omitted by legacy clients; never infer context from the rewarded items. */
  openingContextVersion?: 1
  /** One-based stage. Null/omitted means unknown, not stage 1. */
  lootboxStage?: LootboxStage | null
  /** A threshold opening is not proof that its reward was forced. */
  guaranteeState?: 'unknown' | 'not_reached' | 'threshold' | 'not_applicable'
  guaranteeLimitName?: string | null
  /** Zero explicitly denotes a group without a guarantee. */
  guaranteeFrequency?: GuaranteeFrequency | null
  guaranteeAttemptsBefore?: GuaranteeAttempts | null
  /** Only a single opening has unambiguous per-reward context in version 1. */
  contextStatus?: 'single' | 'batch' | 'unknown'
  /** Whether raw token counts are inventory deltas or already awarded amounts. */
  tokenCountMode?: 'net' | 'reward'
  /** Current stage's primary reward pool affected by the guarantee, not rewards won. */
  guaranteeVehicleTags?: string[]
  guaranteeLootboxTags?: string[]
}

export interface OnLootboxOpen extends LegacyHangarEvent, LootboxOpeningContext {
  containerTag: string,
  openByTag: string,
  isOpenSuccess: boolean,
  claimed: boolean,
  rerollCount: UInt8,
  recordBoxCount: UInt16,

  openCount: UInt16,
  openGroup: string,
  parsed: {
    credits: UInt16
    gold: UInt16
    freeXP: UInt16
    crystal: UInt16
    eventCoin: UInt16
    equipCoin: UInt16
    bpcoin: UInt16

    currencies: [string, amount: UInt16][]

    premium: UInt16
    premium_plus: UInt16
    premium_vip: UInt16

    addedVehicles: string[]
    rentedVehicles: [tankTag: string, rentType: string, rentValue: string][]
    compensatedVehicles: [tankTag: string, variant: 'rent' | 'normal', gold: number][]

    slots: UInt16
    berths: UInt16

    items: [itemTag: string, count: UInt16][]
    crewBooks: [bookTag: string, count: UInt16][]

    boosters: [tag: string, time: number, value: number, count: UInt16][]
    discounts: [tag: string, value: number][]
    equip: [tag: string, count: UInt16][]

    lootboxesTokens: [tag: string, count: UInt16][]
    bonusTokens: [tag: string, count: UInt16][]
    extraTokens: [tag: string, count: UInt16][]

    customizations: [type: string, tag: string, count: UInt16][]
    blueprints: [type: 'VEHICLE' | 'NATION' | 'UNIVERSAL', specification: string, count: UInt16][]

    selectableCrewbook: [crewbookName: string][]

    toys: [toyTag: string, count: UInt16][]
    compensatedToys: [toyTag: string, compensationCurrency: string, count: UInt16][]

    entitlements: [tag: string, count: UInt16][]
  },
  raw: string
}
