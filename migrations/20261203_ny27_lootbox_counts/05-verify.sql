SELECT throwIf({writes_paused:UInt8} != 1, 'Keep lootbox writes paused until verification passes');
SELECT throwIf(count() != 0, 'Wait for mutations first')
FROM system.mutations WHERE database = 'WOT' AND NOT is_done;
SELECT throwIf(
    (count(), sum(recordBoxCount)) !=
    (SELECT (events, openings) FROM ny27_box_count_repair_20261203.baseline),
    'Event/opening totals changed')
FROM WOT.Event_OnLootboxOpen;

SELECT throwIf(count() != (SELECT count() FROM ny27_box_count_repair_20261203.rows),
    'Corrected rows or raw bonuses do not match the snapshot')
FROM WOT.Event_OnLootboxOpen AS e
ANY LEFT JOIN ny27_box_count_repair_20261203.rows AS b ON e.id = b.id
WHERE b.present = 1 AND e.rawString = b.rawString
    AND (e.`lootboxes.tag`, e.`lootboxes.count`) = (b.new_tags, b.new_counts);

-- Compare finalized counts, not serialized aggregate states/part layout.
SELECT throwIf(count() != 0, 'MV differs from the corrected events or unaffected snapshot')
FROM (
    SELECT containerTag, tag, isOpenSuccess, title, sum(delta) AS difference
    FROM (
        SELECT containerTag, tag, isOpenSuccess, title, toInt64(countMerge(count)) AS delta
        FROM WOT.lootbox_lootbox_mv GROUP BY containerTag, tag, isOpenSuccess, title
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

SELECT decision, count() AS events
FROM ny27_box_count_repair_20261203.plan GROUP BY decision ORDER BY decision;
