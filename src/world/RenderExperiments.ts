/**
 * DEV-only paired A/B switches for render-cost experiments, read once from the page URL.
 * Production (and any page without the parameter) always gets the defaults.
 *
 * - `?hiddenMatrixSkip=0` restores walking world matrices under hidden NPC subtrees.
 * - `?farPoseScale=N` multiplies the far humanoid / mount pose intervals. 1 is the shipped
 *   cadence (8 / 4 / 10 Hz); 0.6667 restores the earlier 12 / 6 / 15 Hz for comparison.
 */
const params = import.meta.env.DEV && typeof window !== 'undefined' && typeof window.location?.search === 'string'
  ? new URLSearchParams(window.location.search)
  : null

export const SKIP_HIDDEN_MATRIX_SUBTREES = params?.get('hiddenMatrixSkip') !== '0'

const requestedScale = Number(params?.get('farPoseScale') ?? 1)
export const FAR_POSE_CADENCE_SCALE = Number.isFinite(requestedScale) && requestedScale >= 0.25 && requestedScale <= 4 ? requestedScale : 1
