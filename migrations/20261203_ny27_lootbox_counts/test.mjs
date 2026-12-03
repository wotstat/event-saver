import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  url: { type: 'string' },
  'allow-destructive-test-db': { type: 'boolean', default: false },
} })

if (!values.url || !values['allow-destructive-test-db']) {
  throw new Error('Usage: node test.mjs --url http://127.0.0.1:19823 --allow-destructive-test-db')
}
const endpoint = new URL(values.url)
if (!['http:', 'https:'].includes(endpoint.protocol)
    || !['127.0.0.1', '[::1]', 'localhost'].includes(endpoint.hostname)
    || !endpoint.port || endpoint.username || endpoint.password
    || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
  throw new Error('Only an explicit loopback HTTP endpoint with a port and no credentials/path/query is allowed')
}

const repairDatabase = 'ny27_box_count_repair_20261203'
const createdDatabases = new Set()
const files = ['00-preflight.sql', '01-plan.sql', '02-snapshot.sql', '03-apply.sql', '04-rebuild.sql', '05-verify.sql', '06-rollback.sql']

// Split actual migration files, not a second implementation of their SQL.
// Quoted literals/identifiers, doubled quotes and both comment styles are kept safe.
function statements(sql) {
  const result = []
  let current = ''
  let quote = ''
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i]
    if (quote) {
      current += char
      if (char === '\\') current += sql[++i] ?? ''
      else if (char === quote && sql[i + 1] === quote) current += sql[++i]
      else if (char === quote) quote = ''
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
      current += char
    } else if (char === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
      current += '\n'
    } else if (char === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2)
      assert.notEqual(end, -1, 'Unclosed SQL comment')
      i = end + 1
      current += ' '
    } else if (char === ';') {
      if (current.trim()) result.push(current.trim())
      current = ''
    } else current += char
  }
  assert.equal(quote, '', 'Unclosed SQL quote')
  if (current.trim()) result.push(current.trim())
  return result
}

const sqlFiles = new Map(await Promise.all(files.map(async file => [
  file, statements(await readFile(new URL(file, import.meta.url), 'utf8')),
])))

async function query(sql, paused = 1) {
  const url = new URL(endpoint)
  url.searchParams.set('param_writes_paused', String(paused))
  url.searchParams.set('output_format_json_quote_64bit_integers', '1')
  const response = await fetch(url, {
    method: 'POST', body: sql, redirect: 'error', signal: AbortSignal.timeout(60_000),
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`ClickHouse HTTP ${response.status}: ${body}`)
  return body.trim()
}

async function rows(sql) {
  const body = await query(`${sql} FORMAT JSONEachRow`)
  return body ? body.split('\n').map(line => JSON.parse(line)) : []
}

async function runFile(file, paused = 1) {
  let index = 0
  for (const sql of sqlFiles.get(file)) {
    index++
    try {
      await query(sql, paused)
      if (sql === `CREATE DATABASE ${repairDatabase}`) createdDatabases.add(repairDatabase)
    } catch (error) {
      throw new Error(`${file}, statement ${index}: ${error.message}`)
    }
  }
}

const selfTag = 'ny_2027_big'
const raw = count => `{"tokens":{"lootBox:400091":{"count":${count}}},"gold":200}`
const fixture = []
const expectedDecisions = new Map()
const expectedRepairs = new Map()

function add(name, changes = {}, decision = 'repair', corrected = null) {
  const id = String(2n ** 100n + BigInt(fixture.length + 1))
  const row = {
    id, marker: name, playerName: 'synthetic', openGroup: `fixture_${name}`,
    dateTime: fixture.length % 2 ? '2026-11-30 00:00:00.000' : '2026-12-03 00:00:00.000',
    containerTag: selfTag, openByTag: selfTag, region: 'RU', isOpenSuccess: true,
    claimed: true, rerollCount: 0, recordBoxCount: 1, openCount: 1,
    'lootboxes.tag': [selfTag], 'lootboxes.count': [9], rawString: raw(8),
    gold: 200, premiumPlus: 3, raw: { fixture: name }, 'extra.tag': ['ny27_mandarin'], 'extra.count': [250],
    ...changes,
  }
  fixture.push(row)
  if (decision) expectedDecisions.set(id, decision)
  if (corrected) expectedRepairs.set(id, corrected)
  return row
}

add('nine_to_eight', {
  rawString: '{"tokens": {"ny27_mandarin": {"count": 250, "expires": {"at": 1830297600}}, "lootBox:400091": {"count": 8, "expires": {"at": 2524608000}}}, "gold": 200, "premium_plus": 3}',
}, 'repair', [[selfTag], [8]])
add('two_to_one', { rawString: raw(1), 'lootboxes.count': [2] }, 'repair', [[selfTag], [1]])
add('zero_with_siblings', {
  rawString: raw(0), 'lootboxes.tag': ['before', selfTag, 'after'], 'lootboxes.count': [3, 1, 7],
}, 'repair', [['before', 'after'], [3, 7]])
add('record_count_not_open_count', { recordBoxCount: 3, openCount: 99, 'lootboxes.count': [11] }, 'repair', [[selfTag], [8]])
add('open_count_ignored', { openCount: 50 }, 'repair', [[selfTag], [8]])
add('already_correct', { 'lootboxes.count': [8] }, 'already_correct')
add('count_mismatch', { 'lootboxes.count': [12] }, 'skip_count_mismatch')
add('uint32_max_already_correct', { rawString: raw(4294967295), 'lootboxes.count': [4294967295] }, 'already_correct')
add('other_container', { containerTag: 'ny_2027_tanks' }, null)
add('other_region', { region: 'EU' }, 'skip_region')
add('key_opening_path', { openByTag: 'lootbox_key' }, 'skip_opening_path')
add('key_token', { rawString: '{"tokens":{"lootBox:400091":{"count":8},"lb_key:5001":{"count":-1}}}' }, 'skip_key_token')
add('other_key_token', { rawString: '{"tokens":{"lootBox:400091":{"count":8},"lootBoxKey:5001":{"count":-1}}}' }, 'skip_key_token')
add('reroll', { rerollCount: 1 }, 'skip_reroll')
add('unclaimed', { claimed: false }, 'skip_unclaimed')
// Different reward title avoids the pre-existing MV key omitting isOpenSuccess.
add('failed', { isOpenSuccess: false, rawString: raw(76), 'lootboxes.count': [77] }, 'skip_unsuccessful')
add('record_count_zero', { recordBoxCount: 0 }, 'skip_record_count')
add('missing_self_tag', { 'lootboxes.tag': ['other'] }, 'skip_missing_self_tag')
add('duplicate_self_tag', { 'lootboxes.tag': [selfTag, selfTag], 'lootboxes.count': [9, 9] }, 'skip_duplicate_self_tag')
add('invalid_json', { rawString: '{' }, 'skip_invalid_json')
add('raw_array', { rawString: '[]' }, 'skip_raw_not_object')
add('missing_tokens', { rawString: '{}' }, 'skip_missing_tokens')
add('tokens_not_object', { rawString: '{"tokens":[]}' }, 'skip_tokens_not_object')
add('missing_self_token', { rawString: '{"tokens":{}}' }, 'skip_missing_self_token')
add('box_not_object', { rawString: '{"tokens":{"lootBox:400091":[]}}' }, 'skip_box_not_object')
add('missing_count', { rawString: '{"tokens":{"lootBox:400091":{}}}' }, 'skip_missing_count')
for (const value of ['-1', '8.5', '8.0', '8e0', '"8"', 'true', 'null', '4294967296', '18446744073709551624']) {
  add(`invalid_count_${value}`, { rawString: raw(value) }, 'skip_count_not_uint32')
}
add('duplicate_tokens', { rawString: '{"tokens":{"lootBox:400091":{"count":8}},"tokens":{"lootBox:400091":{"count":8}}}' }, 'skip_duplicate_tokens')
add('duplicate_self_token', { rawString: '{"tokens":{"lootBox:400091":{"count":8},"lootBox:400091":{"count":8}}}' }, 'skip_duplicate_self_token')
add('duplicate_count', { rawString: '{"tokens":{"lootBox:400091":{"count":8,"count":8}}}' }, 'skip_duplicate_count')

const sourceDDL = `CREATE TABLE WOT.Event_OnLootboxOpen (
  id UInt128, dateTime DateTime64(3), marker String, playerName String, openGroup String,
  containerTag LowCardinality(String), openByTag LowCardinality(String), region LowCardinality(String),
  isOpenSuccess Bool, claimed Bool, rerollCount UInt8, recordBoxCount UInt16, openCount UInt16,
  rawString String, raw JSON, gold UInt32, premiumPlus UInt32,
  \`lootboxes.tag\` Array(String), \`lootboxes.count\` Array(UInt32),
  \`extra.tag\` Array(String), \`extra.count\` Array(UInt32),
  INDEX containerTag_index containerTag TYPE set(20) GRANULARITY 10,
  INDEX region_index region TYPE minmax GRANULARITY 10,
  PROJECTION containerCount (SELECT count() GROUP BY containerTag, playerName, isOpenSuccess),
  PROJECTION countProjection (SELECT count() GROUP BY region, containerTag),
  PROJECTION countByOpenProjection (SELECT count() GROUP BY region, containerTag, isOpenSuccess),
  PROJECTION countProjectionRegionIsCt (SELECT count() GROUP BY region IN ('CT'), containerTag),
  PROJECTION countByOpenProjectionRegionIsCt (SELECT count() GROUP BY region IN ('CT'), containerTag, isOpenSuccess)
) ENGINE = MergeTree PARTITION BY toYYYYMM(dateTime)
ORDER BY (playerName, containerTag, openGroup, id, sipHash64(id)) SAMPLE BY sipHash64(id)
SETTINGS index_granularity = 8192`

// Exact production MV columns, engine, grouping and sorting key. No TO target.
const mvDDL = `CREATE MATERIALIZED VIEW WOT.lootbox_lootbox_mv (
  containerTag LowCardinality(String), tag String, isOpenSuccess Bool,
  title String, count AggregateFunction(count)
) ENGINE = AggregatingMergeTree ORDER BY (containerTag, title, tag)
SETTINGS index_granularity = 8192, allow_dimensions_outside_sorting_key = 1
AS SELECT containerTag, tag, isOpenSuccess, concat(tag, ':', lootboxCount) AS title,
  countState() AS count
FROM WOT.Event_OnLootboxOpen
ARRAY JOIN lootboxes.tag AS tag, lootboxes.count AS lootboxCount
GROUP BY title, tag, containerTag, isOpenSuccess`

const sourceRows = () => rows('SELECT toString(id) AS id, * EXCEPT(id) FROM WOT.Event_OnLootboxOpen ORDER BY id')
const mvRows = () => rows(`SELECT containerTag, tag, isOpenSuccess, title, countMerge(count) AS count
  FROM WOT.lootbox_lootbox_mv GROUP BY containerTag, tag, isOpenSuccess, title
  ORDER BY containerTag, tag, isOpenSuccess, title`)

try {
  const existing = await rows(`SELECT name FROM system.databases WHERE name IN ('WOT', '${repairDatabase}')`)
  assert.deepEqual(existing, [], 'Refusing to touch pre-existing WOT or repair database')
  console.log(`Isolated ClickHouse ${await query('SELECT version()')}; endpoint ${endpoint.origin}`)
  await query('CREATE DATABASE WOT')
  createdDatabases.add('WOT')
  await query(sourceDDL)
  await query(mvDDL)
  await query(`INSERT INTO WOT.Event_OnLootboxOpen FORMAT JSONEachRow\n${fixture.map(row => JSON.stringify(row)).join('\n')}`)

  await runFile('00-preflight.sql')
  await runFile('01-plan.sql')
  const decisions = await rows(`SELECT toString(id) AS id, decision FROM ${repairDatabase}.plan`)
  assert.equal(decisions.length, expectedDecisions.size)
  for (const { id, decision } of decisions) assert.equal(decision, expectedDecisions.get(id), `decision for ${fixture.find(row => row.id === id)?.marker}`)

  // Force a source-only success-state collision, so the existing-MV guard
  // cannot hide a missing expected-result guard through a background merge.
  await query('DETACH TABLE WOT.lootbox_lootbox_mv')
  const collision = { ...fixture[0], id: String(2n ** 111n), marker: 'mixed_success', isOpenSuccess: false, 'lootboxes.count': [8] }
  await query(`INSERT INTO WOT.Event_OnLootboxOpen FORMAT JSONEachRow\n${JSON.stringify(collision)}`)
  await query('ATTACH TABLE WOT.lootbox_lootbox_mv')
  await assert.rejects(runFile('02-snapshot.sql'), /Mixed success states for one MV sorting key/)
  await query(`ALTER TABLE WOT.Event_OnLootboxOpen DELETE WHERE id = ${collision.id} SETTINGS mutations_sync = 1`)

  const before = await sourceRows()
  const beforeMV = await mvRows()
  await assert.rejects(runFile('02-snapshot.sql', 0), /Pause and drain lootbox writes first/)
  await runFile('02-snapshot.sql')
  assert.equal(Number((await rows(`SELECT count() AS count FROM ${repairDatabase}.rows`))[0].count), expectedRepairs.size)
  assert.equal((await rows(`SELECT engine FROM system.tables WHERE database = '${repairDatabase}' AND name = 'before_mv'`))[0].engine, 'MergeTree', 'Snapshot must not merge aggregate states')

  for (const file of ['03-apply.sql', '04-rebuild.sql', '05-verify.sql', '06-rollback.sql']) {
    await assert.rejects(runFile(file, 0), /writes paused|write pause|pause/i, `${file} must enforce the maintenance pause`)
  }
  assert.deepEqual(await sourceRows(), before, 'Rejected pause guards changed source rows')
  assert.deepEqual(await mvRows(), beforeMV, 'Rejected pause guards changed MV')

  const corrected = before.map(row => {
    const repair = expectedRepairs.get(row.id)
    return repair ? { ...row, 'lootboxes.tag': repair[0], 'lootboxes.count': repair[1] } : row
  })
  await runFile('03-apply.sql')
  assert.deepEqual(await sourceRows(), corrected, 'Only the planned reward arrays may change')
  assert.deepEqual(await mvRows(), beforeMV, 'Source mutation should not automatically rebuild the MV')
  await runFile('04-rebuild.sql')
  await runFile('05-verify.sql')
  const correctedMV = await mvRows()
  assert.notDeepEqual(correctedMV, beforeMV, 'MV distribution must reflect corrected quantities')

  for (const file of ['03-apply.sql', '04-rebuild.sql', '05-verify.sql']) await runFile(file)
  assert.deepEqual(await sourceRows(), corrected, 'Repeat apply changed already-corrected events')
  assert.deepEqual(await mvRows(), correctedMV, 'Repeat rebuild appended or lost aggregate states')

  await runFile('06-rollback.sql')
  assert.deepEqual(await sourceRows(), before, 'Rollback must restore every source column')
  assert.deepEqual(await mvRows(), beforeMV, 'Rollback must restore original finalized MV counts')
  for (const file of ['03-apply.sql', '04-rebuild.sql', '05-verify.sql']) await runFile(file)
  assert.deepEqual(await sourceRows(), corrected, 'Reapply after rollback differs')
  assert.deepEqual(await mvRows(), correctedMV, 'Rebuild after rollback differs')

  await query(`TRUNCATE TABLE ${repairDatabase}.rebuilt_mv`)
  const emptyGuard = sqlFiles.get('04-rebuild.sql').find(sql => sql.includes('Empty rebuilt MV'))
  assert.ok(emptyGuard, 'Expected empty-staging guard in the actual rebuild file')
  await assert.rejects(query(emptyGuard), /Empty rebuilt MV/)
  assert.deepEqual(await mvRows(), correctedMV, 'Empty-staging guard must not alter the published MV')

  // Duplicate IDs must fail snapshot creation, before the Join(ANY) backup can
  // silently pick one row. The existing immutable backup must remain unchanged.
  await query(`INSERT INTO WOT.Event_OnLootboxOpen FORMAT JSONEachRow\n${JSON.stringify({ ...fixture[0], marker: 'duplicate_event_id' })}`)
  await assert.rejects(runFile('02-snapshot.sql'), /Duplicate event IDs/)
  console.log(`PASS: ${fixture.length} fixtures, ${expectedRepairs.size} repairs; plan, mutation, MV rebuild, idempotency, rollback, reapply and guards`)
} finally {
  // Only databases successfully created by this invocation are ever removed.
  for (const database of [...createdDatabases].reverse()) await query(`DROP DATABASE ${database} SYNC`)
}
