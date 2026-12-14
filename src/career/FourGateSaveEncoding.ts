/**
 * Storage encoding for four-gate battles. A soldier's checkpoint is written to `fourGateDefense.actors`, and the
 * same soldier is repeated in the siege checkpoint and in the official squad's members. The full siege has about
 * 6,000 soldiers, so those copies alone took the save past the browser's storage quota. On disk a repeated record
 * keeps only the fields that differ from its `fourGateDefense.actors` record; reading restores it exactly. Saves
 * written before this encoding hold no packed records and read as before.
 */

/** Marks a record stored as its differences from the soldier's `fourGateDefense.actors` record. */
const SAME_AS_ACTOR = '$sameAsActor'
/** Fields of the actor record that the packed record does not have. */
const DROPPED = '$dropped'

type Json = Record<string, unknown>
type ActorRecords = Record<string, Json>

const isRecord = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const sameValue = (a: unknown, b: unknown) => a === b || (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null
  && JSON.stringify(a) === JSON.stringify(b))

function packRecord(record: Json, base: Json | undefined): Json {
  if (!isRecord(base)) return record
  const packed: Json = { [SAME_AS_ACTOR]: true }
  for (const [key, value] of Object.entries(record)) if (value !== undefined && !sameValue(value, base[key])) packed[key] = value
  // JSON leaves out undefined fields, so a field the record lacks or holds as undefined is listed to be dropped.
  const dropped = Object.keys(base).filter(key => base[key] !== undefined && record[key] === undefined)
  if (dropped.length) packed[DROPPED] = dropped
  return packed
}

function unpackRecord(record: unknown, base: unknown): unknown {
  if (!isRecord(record) || record[SAME_AS_ACTOR] !== true) return record
  const { [SAME_AS_ACTOR]: _same, [DROPPED]: dropped, ...own } = record
  const unpacked: Json = { ...(isRecord(base) ? structuredClone(base) : {}), ...own }
  if (Array.isArray(dropped)) for (const key of dropped) if (typeof key === 'string') delete unpacked[key]
  return unpacked
}

function mapRecords(records: unknown, actors: ActorRecords, map: (record: Json, base: Json | undefined) => unknown): unknown {
  if (!isRecord(records)) return records
  return Object.fromEntries(Object.entries(records).map(([id, record]) => [id, isRecord(record) ? map(record, actors[id]) : record]))
}

/** The copies of an active four-gate mission, each repacked by `map`; any other value is returned as it is. */
function mapFourGateCopies(value: unknown, map: (record: Json, base: Json | undefined) => unknown): unknown {
  if (!isRecord(value) || !isRecord(value.activeMission)) return value
  const mission = value.activeMission, defense = mission.fourGateDefense
  if (!isRecord(defense) || !isRecord(defense.actors)) return value
  const actors = defense.actors as ActorRecords
  const siege = isRecord(defense.siege) ? { siege: { ...defense.siege, actors: mapRecords(defense.siege.actors, actors, map) } } : {}
  const squad = isRecord(mission.officialSquad) && isRecord(mission.officialSquad.members)
    ? { officialSquad: { ...mission.officialSquad, members: mapRecords(mission.officialSquad.members, actors, map) } } : {}
  return { ...value, activeMission: { ...mission, fourGateDefense: { ...defense, ...siege }, ...squad } }
}

/** The value to serialize for `profile`: shares nothing it changes with `profile`, which is left as it is. */
export function packFourGateSave(profile: unknown): unknown {
  return mapFourGateCopies(profile, packRecord)
}

/** Restores the records `packFourGateSave` packed; a value with none is returned as it is. */
export function unpackFourGateSave(value: unknown): unknown {
  return mapFourGateCopies(value, unpackRecord)
}
