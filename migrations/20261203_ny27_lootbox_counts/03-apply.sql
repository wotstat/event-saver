SELECT throwIf({writes_paused:UInt8} != 1, 'Keep lootbox writes paused');
SELECT throwIf(count() != 0, 'Wait for existing mutations before applying/retrying')
FROM system.mutations WHERE database = 'WOT' AND NOT is_done;
SELECT throwIf(
    (count(), sum(recordBoxCount)) !=
    (SELECT (events, openings) FROM ny27_box_count_repair_20261203.baseline),
    'Source changed since snapshot: stop and investigate')
FROM WOT.Event_OnLootboxOpen;

-- Allow old OR already-applied values, refuse a third state or changed raw.
SELECT throwIf(count() != (SELECT count() FROM ny27_box_count_repair_20261203.rows),
    'Backup rows missing, duplicated or changed since snapshot')
FROM WOT.Event_OnLootboxOpen AS e
ANY LEFT JOIN ny27_box_count_repair_20261203.rows AS b ON e.id = b.id
WHERE b.present = 1 AND e.rawString = b.rawString AND (
    (e.`lootboxes.tag`, e.`lootboxes.count`) = (b.old_tags, b.old_counts)
    OR (e.`lootboxes.tag`, e.`lootboxes.count`) = (b.new_tags, b.new_counts)
);

-- joinGet reads only the immutable snapshot, not mutable event rows.
ALTER TABLE WOT.Event_OnLootboxOpen UPDATE
    `lootboxes.tag` = joinGet('ny27_box_count_repair_20261203.rows', 'new_tags', id),
    `lootboxes.count` = joinGet('ny27_box_count_repair_20261203.rows', 'new_counts', id)
WHERE joinGet('ny27_box_count_repair_20261203.rows', 'present', id) = 1
    AND rawString = joinGet('ny27_box_count_repair_20261203.rows', 'rawString', id)
    AND `lootboxes.tag` = joinGet('ny27_box_count_repair_20261203.rows', 'old_tags', id)
    AND `lootboxes.count` = joinGet('ny27_box_count_repair_20261203.rows', 'old_counts', id)
SETTINGS mutations_sync = 2;

SELECT throwIf(count() != (SELECT count() FROM ny27_box_count_repair_20261203.rows),
    'Not all backup rows have their expected corrected values')
FROM WOT.Event_OnLootboxOpen AS e
ANY LEFT JOIN ny27_box_count_repair_20261203.rows AS b ON e.id = b.id
WHERE b.present = 1 AND e.rawString = b.rawString
    AND (e.`lootboxes.tag`, e.`lootboxes.count`) = (b.new_tags, b.new_counts);
