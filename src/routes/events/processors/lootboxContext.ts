import type { OnLootboxOpen } from '@/types/events/onLootboxOpen'

function guaranteeState(e: OnLootboxOpen) {
  const { guaranteeFrequency: frequency, guaranteeAttemptsBefore: attempts, guaranteeLimitName: name } = e
  if (e.guaranteeState === 'not_applicable') {
    return frequency === 0 && name === null ? 'not_applicable' : 'unknown'
  }
  if (e.guaranteeState !== 'not_reached' && e.guaranteeState !== 'threshold') return 'unknown'
  if (frequency == null || frequency <= 0 || attempts == null || !name) return 'unknown'
  const reached = attempts + 1 >= frequency
  return reached === (e.guaranteeState === 'threshold') ? e.guaranteeState : 'unknown'
}

/** Preserve legacy/ambiguous observations without inventing a stage or random roll. */
export function unwrapLootboxContext(e: OnLootboxOpen) {
  const version = e.openingContextVersion ?? 0
  const isBatch = e.recordBoxCount > 1 || e.openCount > 1 || e.contextStatus === 'batch'
  const isSingle = version === 1 && e.contextStatus === 'single'
    && e.recordBoxCount === 1 && e.openCount === 1
    && Array.isArray(e.guaranteeVehicleTags) && Array.isArray(e.guaranteeLootboxTags)

  return {
    openingContextVersion: version,
    contextStatus: version === 1 && isBatch ? 'batch' : isSingle ? 'single' : 'unknown',
    lootboxStage: isSingle ? e.lootboxStage ?? null : null,
    guaranteeState: isSingle ? guaranteeState(e) : 'unknown',
    guaranteeLimitName: isSingle ? e.guaranteeLimitName ?? null : null,
    guaranteeFrequency: isSingle ? e.guaranteeFrequency ?? null : null,
    guaranteeAttemptsBefore: isSingle ? e.guaranteeAttemptsBefore ?? null : null,
    guaranteeVehicleTags: isSingle ? e.guaranteeVehicleTags ?? [] : [],
    guaranteeLootboxTags: isSingle ? e.guaranteeLootboxTags ?? [] : [],
    tokenCountMode: e.tokenCountMode ?? 'unknown',
  }
}
