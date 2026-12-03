-- Read-only. Run with clickhouse-client --database WOT --multiquery.
-- Compare these definitions with README.md before preparing any writes.
SELECT version();
SHOW CREATE TABLE WOT.Event_OnLootboxOpen;
SHOW CREATE TABLE WOT.lootbox_lootbox_mv;

SELECT throwIf(count() != 1, 'Expected one local MergeTree event table')
FROM system.tables
WHERE database = 'WOT' AND name = 'Event_OnLootboxOpen' AND engine = 'MergeTree';

-- Fail closed for a TO-target, changed sorting/partition key or different MV.
SELECT throwIf(count() != 1, 'Unexpected MV storage: review the current SHOW CREATE')
FROM system.tables
WHERE database = 'WOT' AND name = 'lootbox_lootbox_mv'
    AND engine = 'MaterializedView'
    AND position(create_table_query, 'ENGINE = AggregatingMergeTree') > 0
    AND position(create_table_query, 'ORDER BY (containerTag, title, tag)') > 0
    AND position(create_table_query, 'PARTITION BY') = 0
    AND position(create_table_query, ' TO ') = 0;

SELECT throwIf(count() != 5, 'Unexpected MV columns: review before rebuilding')
FROM system.columns
WHERE database = 'WOT' AND table = 'lootbox_lootbox_mv'
    AND (name, type) IN (
        ('containerTag', 'LowCardinality(String)'), ('tag', 'String'),
        ('isOpenSuccess', 'Bool'), ('title', 'String'), ('count', 'AggregateFunction(count)')
    );

SELECT throwIf(count() != 9, 'Unexpected source column types: review this migration')
FROM system.columns
WHERE database = 'WOT' AND table = 'Event_OnLootboxOpen'
    AND (name, type) IN (
        ('id', 'UInt128'), ('rawString', 'String'),
        ('lootboxes.tag', 'Array(String)'), ('lootboxes.count', 'Array(UInt32)'),
        ('recordBoxCount', 'UInt16'), ('openCount', 'UInt16'),
        ('isOpenSuccess', 'Bool'), ('claimed', 'Bool'), ('rerollCount', 'UInt8')
    );

-- Other pending mutations must finish before taking the immutable snapshot.
SELECT database, table, mutation_id, is_done, latest_fail_reason
FROM system.mutations
WHERE database = 'WOT' AND NOT is_done;
