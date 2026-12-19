/** Stable native identities, independent of command slots and render resources. */
export const TOWN_EAGLE_RIDER_IDS = [1, 2, 3, 4, 5].map(slot => `town-eagle-rider:${slot}`)
export const TOWN_WATCHTOWER_ARCHER_IDS = [1, 2, 3, 4, 5].map(slot => `watchtower-archer:${slot}`)
export const TOWN_AUTONOMOUS_GUARD_IDS = [
  ...TOWN_EAGLE_RIDER_IDS, ...TOWN_WATCHTOWER_ARCHER_IDS,
]
const AUTONOMOUS_GUARD_IDS = new Set(TOWN_AUTONOMOUS_GUARD_IDS)
const EAGLE_RIDER_IDS = new Set(TOWN_EAGLE_RIDER_IDS)
const ENEMY_TOWN_PREFIX = 'enemy-town:'
/** Mission curtain archers: `<mission>:south:curtain:archer:<1-50>`; the full siege has 50 on every gate.
 * Not part of the permanent Town set. */
const CURTAIN_ARCHER_ID = /(?::south|^commander-full-siege(?:-[^:]*)?:(?:north|east|west)):curtain:archer:(?:[1-9]|[1-4]\d|50)$/
/** Mission town reserve archers: `<mission>:north:reserve:archer:<1-50>`; the full siege has 200. */
const NORTH_RESERVE_ARCHER_ID = /(?::north:reserve:archer:(?:[1-9]|[1-4]\d|50)|^commander-full-siege(?:-[^:]*)?:north:reserve:archer:(?:[1-9]\d?|1\d\d|200))$/
/** Mission hall company: `<mission>:hall:sword:<1-19>` and `<mission>:hall:spear:<1-10>`; the full siege adds
 * swords 20-54 and `<mission>:hall:ranger:<1-15>`. */
const HALL_TROOP_ID = /(?::hall:(?:sword:(?:[1-9]|1\d)|spear:(?:[1-9]|10))|^commander-full-siege(?:-[^:]*)?:hall:(?:sword:(?:[2-4]\d|5[0-4])|ranger:(?:[1-9]|1[0-5])))$/
const canonicalGuardId = (actorId: string) =>
  actorId.startsWith(ENEMY_TOWN_PREFIX) ? actorId.slice(ENEMY_TOWN_PREFIX.length) : actorId
export function isCommanderFourGateCurtainArcher(actorId: string): boolean {
  return CURTAIN_ARCHER_ID.test(canonicalGuardId(actorId))
}
export function isCommanderFourGateNorthReserveArcher(actorId: string): boolean {
  return NORTH_RESERVE_ARCHER_ID.test(canonicalGuardId(actorId))
}
export function isCommanderFourGateHallTrooper(actorId: string): boolean {
  return HALL_TROOP_ID.test(canonicalGuardId(actorId))
}
/** Hot per-frame Town ownership check: no string allocation for ordinary IDs. */
export function isAutonomousTownGuard(actorId: string): boolean {
  const id = canonicalGuardId(actorId)
  return AUTONOMOUS_GUARD_IDS.has(id) || CURTAIN_ARCHER_ID.test(id) || NORTH_RESERVE_ARCHER_ID.test(id) || HALL_TROOP_ID.test(id)
}
/** Native Town eagle garrison riders (巨鷹隊), independent of live mount or flight state. */
export function isTownEagleRider(actorId: string): boolean {
  return EAGLE_RIDER_IDS.has(canonicalGuardId(actorId))
}
