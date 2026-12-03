-- Run against the configured CLICKHOUSE_DATABASE before deploying EventSaver.
-- Historical rows and old clients must remain unknown, not stage 1 / random.
ALTER TABLE Event_OnLootboxOpen
    ADD COLUMN IF NOT EXISTS openingContextVersion UInt8 DEFAULT 0,
    ADD COLUMN IF NOT EXISTS lootboxStage Nullable(UInt16) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS guaranteeState LowCardinality(String) DEFAULT 'unknown',
    ADD COLUMN IF NOT EXISTS guaranteeLimitName Nullable(String) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS guaranteeFrequency Nullable(UInt32) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS guaranteeAttemptsBefore Nullable(UInt32) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS contextStatus LowCardinality(String) DEFAULT 'unknown',
    ADD COLUMN IF NOT EXISTS tokenCountMode LowCardinality(String) DEFAULT 'unknown',
    ADD COLUMN IF NOT EXISTS guaranteeVehicleTags Array(String) DEFAULT [],
    ADD COLUMN IF NOT EXISTS guaranteeLootboxTags Array(String) DEFAULT [];
