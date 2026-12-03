-- Only while the original maintenance pause is still in effect.
-- After writes resume, do NOT restore this old MV snapshot.
SELECT throwIf({writes_paused:UInt8} != 1, 'Rollback requires the original uninterrupted write pause');
SELECT throwIf(count() != 0, 'Wait for mutations first')
FROM system.mutations WHERE database = 'WOT' AND NOT is_done;
SELECT throwIf(
    (count(), sum(recordBoxCount)) !=
    (SELECT (events, openings) FROM ny27_box_count_repair_20261203.baseline),
    'Source changed since snapshot: do not restore an outdated MV')
FROM WOT.Event_OnLootboxOpen;

SELECT throwIf(count() != (SELECT count() FROM ny27_box_count_repair_20261203.rows),
    'Backup rows changed: stop and investigate')
FROM WOT.Event_OnLootboxOpen AS e
ANY LEFT JOIN ny27_box_count_repair_20261203.rows AS b ON e.id = b.id
WHERE b.present = 1 AND e.rawString = b.rawString AND (
    (e.`lootboxes.tag`, e.`lootboxes.count`) = (b.old_tags, b.old_counts)
    OR (e.`lootboxes.tag`, e.`lootboxes.count`) = (b.new_tags, b.new_counts)
);

ALTER TABLE WOT.Event_OnLootboxOpen UPDATE
    `lootboxes.tag` = joinGet('ny27_box_count_repair_20261203.rows', 'old_tags', id),
    `lootboxes.count` = joinGet('ny27_box_count_repair_20261203.rows', 'old_counts', id)
WHERE joinGet('ny27_box_count_repair_20261203.rows', 'present', id) = 1
    AND rawString = joinGet('ny27_box_count_repair_20261203.rows', 'rawString', id)
    AND `lootboxes.tag` = joinGet('ny27_box_count_repair_20261203.rows', 'new_tags', id)
    AND `lootboxes.count` = joinGet('ny27_box_count_repair_20261203.rows', 'new_counts', id)
SETTINGS mutations_sync = 2;

SELECT throwIf(count() = 0, 'Empty original MV: use the documented empty-MV procedure')
FROM ny27_box_count_repair_20261203.before_mv;
ALTER TABLE WOT.lootbox_lootbox_mv REPLACE PARTITION tuple()
FROM ny27_box_count_repair_20261203.before_mv;

SELECT throwIf(count() != (SELECT count() FROM ny27_box_count_repair_20261203.rows),
    'Rollback did not restore all original reward arrays')
FROM WOT.Event_OnLootboxOpen AS e
ANY LEFT JOIN ny27_box_count_repair_20261203.rows AS b ON e.id = b.id
WHERE b.present = 1 AND e.rawString = b.rawString
    AND (e.`lootboxes.tag`, e.`lootboxes.count`) = (b.old_tags, b.old_counts);

SELECT throwIf(count() != 0, 'Rollback MV differs from its original snapshot')
FROM (
    SELECT containerTag, tag, isOpenSuccess, title, sum(delta) AS difference
    FROM (
        SELECT containerTag, tag, isOpenSuccess, title, toInt64(countMerge(count)) AS delta
        FROM WOT.lootbox_lootbox_mv GROUP BY containerTag, tag, isOpenSuccess, title
        UNION ALL
        SELECT containerTag, tag, isOpenSuccess, title, -toInt64(countMerge(count)) AS delta
        FROM ny27_box_count_repair_20261203.before_mv
        GROUP BY containerTag, tag, isOpenSuccess, title
    )
    GROUP BY containerTag, tag, isOpenSuccess, title HAVING difference != 0
);
