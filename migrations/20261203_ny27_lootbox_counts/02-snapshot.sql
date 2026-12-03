-- Pause and drain ALL inserts/mutations to Event_OnLootboxOpen first.
-- Keep this pause through apply, MV replacement and verification.
SELECT throwIf({writes_paused:UInt8} != 1, 'Pause and drain lootbox writes first');
SELECT throwIf(count() != 0, 'Wait for existing mutations first')
FROM system.mutations WHERE database = 'WOT' AND NOT is_done;

-- Join(ANY) must never silently choose one of duplicate event IDs.
SELECT throwIf(count() != uniqExact(id), 'Duplicate event IDs: stop and investigate')
FROM WOT.Event_OnLootboxOpen;

SELECT throwIf(count() != 0, 'Existing MV has mixed success states: review its schema first')
FROM (
    SELECT containerTag, tag, title
    FROM WOT.lootbox_lootbox_mv
    GROUP BY containerTag, tag, title HAVING min(isOpenSuccess) != max(isOpenSuccess)
);

-- The legacy MV sorting key omits isOpenSuccess. Refuse an expected result
-- which could merge true/false states, even if a pre-merge comparison passed.
SELECT throwIf(count() != 0, 'Mixed success states for one MV sorting key: review its schema first')
FROM (
    SELECT containerTag, tag, title
    FROM (
        SELECT 'ny_2027_big' AS containerTag, tag, concat(tag, ':', box_count) AS title,
            e.isOpenSuccess AS isOpenSuccess
        FROM ny27_box_count_repair_20261203.plan AS p
        INNER JOIN WOT.Event_OnLootboxOpen AS e ON p.id = e.id
        ARRAY JOIN p.new_tags AS tag, p.new_counts AS box_count
        UNION ALL
        SELECT containerTag, tag, title, isOpenSuccess
        FROM WOT.lootbox_lootbox_mv WHERE containerTag != 'ny_2027_big'
    )
    GROUP BY containerTag, tag, title HAVING min(isOpenSuccess) != max(isOpenSuccess)
);

-- Deliberately no IF NOT EXISTS: never overwrite or append to an old backup.
CREATE TABLE ny27_box_count_repair_20261203.rows
ENGINE = Join(ANY, LEFT, id)
AS SELECT
    id, toUInt8(1) AS present, rawString,
    old_tags, old_counts, new_tags, new_counts
FROM ny27_box_count_repair_20261203.plan WHERE decision = 'repair';

CREATE TABLE ny27_box_count_repair_20261203.baseline
ENGINE = TinyLog
AS SELECT count() AS events, sum(recordBoxCount) AS openings
FROM WOT.Event_OnLootboxOpen;

-- Explicit engine: this is a table, NOT a materialized view/insert trigger.
CREATE TABLE ny27_box_count_repair_20261203.before_mv
(
    containerTag LowCardinality(String), tag String, isOpenSuccess Bool,
    title String, count AggregateFunction(count)
)
-- Plain MergeTree preserves original aggregate states without merging them.
ENGINE = MergeTree ORDER BY (containerTag, title, tag)
AS SELECT containerTag, tag, isOpenSuccess, title, count FROM WOT.lootbox_lootbox_mv;

SELECT count() AS repair_rows FROM ny27_box_count_repair_20261203.rows;
SELECT * FROM ny27_box_count_repair_20261203.baseline;
