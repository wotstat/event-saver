SELECT throwIf({writes_paused:UInt8} != 1, 'Keep lootbox writes paused');
SELECT throwIf(count() != 0, 'Wait for source mutations first')
FROM system.mutations WHERE database = 'WOT' AND NOT is_done;
SELECT throwIf(
    (count(), sum(recordBoxCount)) !=
    (SELECT (events, openings) FROM ny27_box_count_repair_20261203.baseline),
    'Source changed since snapshot: stop and investigate')
FROM WOT.Event_OnLootboxOpen;

CREATE TABLE IF NOT EXISTS ny27_box_count_repair_20261203.rebuilt_mv
AS ny27_box_count_repair_20261203.before_mv
ENGINE = AggregatingMergeTree ORDER BY (containerTag, title, tag)
SETTINGS allow_dimensions_outside_sorting_key = 1;
-- Safe to restart: clear only the disposable staging table, never the backup.
TRUNCATE TABLE ny27_box_count_repair_20261203.rebuilt_mv;

INSERT INTO ny27_box_count_repair_20261203.rebuilt_mv
SELECT containerTag, tag, isOpenSuccess, title, count
FROM ny27_box_count_repair_20261203.before_mv WHERE containerTag != 'ny_2027_big';

-- MV has no region column: rebuild the WHOLE container, including other regions
-- and unsuccessful records, with the original MV grouping/denominator semantics.
INSERT INTO ny27_box_count_repair_20261203.rebuilt_mv
SELECT containerTag, tag, isOpenSuccess, concat(tag, ':', lootboxCount) AS title,
    countState() AS count
FROM WOT.Event_OnLootboxOpen
ARRAY JOIN lootboxes.tag AS tag, lootboxes.count AS lootboxCount
WHERE containerTag = 'ny_2027_big'
GROUP BY title, tag, containerTag, isOpenSuccess;

-- Do not let an empty/missing staging partition silently leave the old data.
SELECT throwIf(count() = 0, 'Empty rebuilt MV: use the documented empty-MV procedure')
FROM ny27_box_count_repair_20261203.rebuilt_mv;

-- Validate before publishing. The legacy MV sorting key omits isOpenSuccess;
-- if states with different success values merged, do not publish that result.
SELECT throwIf(count() != 0, 'Staging MV differs from source/snapshot: do not publish')
FROM (
    SELECT containerTag, tag, isOpenSuccess, title, sum(delta) AS difference
    FROM (
        SELECT containerTag, tag, isOpenSuccess, title, toInt64(countMerge(count)) AS delta
        FROM ny27_box_count_repair_20261203.rebuilt_mv
        GROUP BY containerTag, tag, isOpenSuccess, title
        UNION ALL
        SELECT containerTag, tag, isOpenSuccess, concat(tag, ':', lootboxCount) AS title,
            -toInt64(count()) AS delta
        FROM WOT.Event_OnLootboxOpen
        ARRAY JOIN lootboxes.tag AS tag, lootboxes.count AS lootboxCount
        WHERE containerTag = 'ny_2027_big'
        GROUP BY containerTag, tag, isOpenSuccess, title
        UNION ALL
        SELECT containerTag, tag, isOpenSuccess, title, -toInt64(countMerge(count)) AS delta
        FROM ny27_box_count_repair_20261203.before_mv WHERE containerTag != 'ny_2027_big'
        GROUP BY containerTag, tag, isOpenSuccess, title
    )
    GROUP BY containerTag, tag, isOpenSuccess, title HAVING difference != 0
);

-- Own-storage MV forwards partition replacement to its storage. No UUID or
-- hidden .inner_id name, no DROP VIEW, POPULATE, or append of duplicate states.
ALTER TABLE WOT.lootbox_lootbox_mv REPLACE PARTITION tuple()
FROM ny27_box_count_repair_20261203.rebuilt_mv;
