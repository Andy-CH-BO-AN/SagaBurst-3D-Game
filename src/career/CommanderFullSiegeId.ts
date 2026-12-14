/** Commander V · Full Siege: every gate takes the whole south-gate assault and holds the whole south-gate
 * garrison. It is a separate mission; the single-gate siege keeps its rosters and saved identities. */
export const COMMANDER_FULL_SIEGE_ID = 'commander-full-siege'

/** Mission ids are `${templateId}-${time}-${nonce}`, so the layout follows from the id alone. */
export function isCommanderFullSiegeMission(missionId: string): boolean {
  return missionId === COMMANDER_FULL_SIEGE_ID || missionId.startsWith(`${COMMANDER_FULL_SIEGE_ID}-`)
}
