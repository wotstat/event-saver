-- A dedicated run name prevents silently replacing an existing backup/plan.
-- Run against an isolated copy first. This file does not mutate WOT rows.
CREATE DATABASE ny27_box_count_repair_20261203;

CREATE VIEW ny27_box_count_repair_20261203.plan AS
WITH
    'ny_2027_big' AS self_tag,
    'lootBox:400091' AS self_token,
    `lootboxes.tag` AS old_tags,
    `lootboxes.count` AS old_counts,
    arrayCount(tag -> tag = self_tag, old_tags) AS self_tag_count,
    toUInt64(arrayElement(old_counts, indexOf(old_tags, self_tag))) AS saved_count,

    -- Read raw key/value pairs at every path level: extracting a scalar alone
    -- cannot distinguish a missing value, a duplicate key and a genuine zero.
    isValidJSON(rawString) AS valid_json,
    if(valid_json, rawString, '{}') AS safe_json,
    JSONExtractKeysAndValuesRaw(safe_json) AS root_pairs,
    arrayCount(pair -> tupleElement(pair, 1) = 'tokens', root_pairs) AS tokens_key_count,
    tupleElement(arrayFirst(pair -> tupleElement(pair, 1) = 'tokens', root_pairs), 2) AS tokens_json,
    JSONExtractKeysAndValuesRaw(tokens_json) AS token_pairs,
    arrayCount(pair -> tupleElement(pair, 1) = self_token, token_pairs) AS self_token_count,
    tupleElement(arrayFirst(pair -> tupleElement(pair, 1) = self_token, token_pairs), 2) AS box_json,
    JSONExtractKeysAndValuesRaw(box_json) AS box_pairs,
    arrayCount(pair -> tupleElement(pair, 1) = 'count', box_pairs) AS count_key_count,
    trimBoth(tupleElement(arrayFirst(pair -> tupleElement(pair, 1) = 'count', box_pairs), 2)) AS raw_count_literal,
    -- Check type on the original JSON: raw-pair extraction may serialize a
    -- floating-point literal such as 8.0 as 8 while walking nested objects.
    JSONType(safe_json, 'tokens', self_token, 'count') AS original_count_type,

    -- Accept only a JSON integer literal in UInt32 range. In particular, do
    -- not coerce booleans, quoted numbers, fractions, exponents, null or -1.
    -- Restrict length BEFORE conversion: UInt64 conversion can wrap overflow.
    length(raw_count_literal) <= 10
        AND match(raw_count_literal, '^(0|[1-9][0-9]*)$') AS integer_literal,
    toUInt64OrNull(if(integer_literal, raw_count_literal, '')) AS raw_count,
    ifNull(raw_count, toUInt64(0)) AS safe_raw_count,
    arrayExists(pair -> startsWith(tupleElement(pair, 1), 'lb_key:')
        OR startsWith(tupleElement(pair, 1), 'lootBoxKey:'), token_pairs) AS has_key_token,

    -- openByTag can fall back to the container tag when key lookup fails.
    -- Reject observable key paths too. Historical events have no original
    -- key ID, so a key operation leaving no key token cannot be distinguished.
    multiIf(
        region != 'RU', 'skip_region',
        openByTag != self_tag, 'skip_opening_path',
        NOT isOpenSuccess, 'skip_unsuccessful',
        NOT claimed, 'skip_unclaimed',
        rerollCount != 0, 'skip_reroll',
        recordBoxCount <= 0, 'skip_record_count',
        length(old_tags) != length(old_counts), 'skip_array_lengths',
        self_tag_count = 0, 'skip_missing_self_tag',
        self_tag_count != 1, 'skip_duplicate_self_tag',
        NOT valid_json, 'skip_invalid_json',
        JSONType(safe_json) != 'Object', 'skip_raw_not_object',
        tokens_key_count = 0, 'skip_missing_tokens',
        tokens_key_count != 1, 'skip_duplicate_tokens',
        JSONType(tokens_json) != 'Object', 'skip_tokens_not_object',
        has_key_token, 'skip_key_token',
        self_token_count = 0, 'skip_missing_self_token',
        self_token_count != 1, 'skip_duplicate_self_token',
        JSONType(box_json) != 'Object', 'skip_box_not_object',
        count_key_count = 0, 'skip_missing_count',
        count_key_count != 1, 'skip_duplicate_count',
        original_count_type NOT IN ('Int64', 'UInt64'), 'skip_count_not_uint32',
        isNull(raw_count), 'skip_count_not_uint32',
        safe_raw_count > toUInt64(4294967295), 'skip_count_not_uint32',
        saved_count = safe_raw_count + toUInt64(recordBoxCount), 'repair',
        saved_count = safe_raw_count, 'already_correct',
        'skip_count_mismatch'
    ) AS decision
SELECT
    id,
    rawString,
    old_tags,
    old_counts,
    if(decision = 'repair' AND safe_raw_count = 0,
        arrayFilter(tag -> tag != self_tag, old_tags), old_tags) AS new_tags,
    if(decision = 'repair',
        arrayMap(
            i -> if(arrayElement(old_tags, i) = self_tag,
                toUInt32(safe_raw_count), arrayElement(old_counts, i)),
            arrayFilter(i -> safe_raw_count != 0 OR arrayElement(old_tags, i) != self_tag,
                arrayEnumerate(old_counts))
        ), old_counts) AS new_counts,
    decision
FROM WOT.Event_OnLootboxOpen
WHERE containerTag = 'ny_2027_big';

-- Never print account fields, event IDs or raw bonuses in the review output.
SELECT decision, count() AS rows
FROM ny27_box_count_repair_20261203.plan
GROUP BY decision
ORDER BY decision;

-- Lower-bound payload sizes for sizing the in-memory Join backup.
-- Join hash tables, strings and array allocations require additional memory.
SELECT count() AS repair_rows,
    sum(length(rawString)) AS raw_bytes,
    sum(length(old_counts) + length(new_counts)) * 4 AS count_array_bytes,
    sum(arraySum(arrayMap(x -> length(x), old_tags))
        + arraySum(arrayMap(x -> length(x), new_tags))) AS tag_bytes
FROM ny27_box_count_repair_20261203.plan WHERE decision = 'repair';
