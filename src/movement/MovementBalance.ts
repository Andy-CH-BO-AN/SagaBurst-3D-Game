/** Shared movement stamina and sprint balance for Player and NPCs. */
/** Radius used by the on-foot Player collision capsule and doorway admission. */
export const PLAYER_RADIUS = 0.38

export const MAX_STAMINA = 100
export const STAMINA_DRAIN = 30
export const STAMINA_REGEN = 15
export const STAMINA_SPRINT_MIN = 10
export const SPRINT_MULTIPLIER = 2.0
/** A rider charging out of an opened wedge sprints this much faster than a normal charge... */
export const WEDGE_CHARGE_SPRINT_MULTIPLIER = 1.2
/** ...and his stamina drains this much faster while he does. */
export const WEDGE_CHARGE_STAMINA_MULTIPLIER = 1.2

/** Normal unsprinted infantry movement, shared by the on-foot Player and NPCs and used by a fully staffed siege convoy. */
export const INFANTRY_MOVE_SPEED = 4.8
