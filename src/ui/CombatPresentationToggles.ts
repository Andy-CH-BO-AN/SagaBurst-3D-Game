/**
 * CombatPresentationToggles.ts
 * The presentation preferences (hit feel, blood mist, dynamic music, friend-or-foe rim) as one list of
 * toggle buttons, so the main menu and every pause menu show the same switches.
 * Each preference keeps its own localStorage key in its owner module.
 */
import { isCombatFeelEnabled, setCombatFeelEnabled } from '../camera/CombatFeel'
import { isBloodMistEnabled, isDynamicMusicEnabled, setBloodMistEnabled, setDynamicMusicEnabled } from '../combat/CombatFeedback'
import { isAllegianceRimEnabled, setAllegianceRimEnabled } from '../rendering/AllegianceRimLight'

export interface CombatPresentationToggle {
  id: 'feel' | 'blood' | 'music' | 'iff'
  /** `%` is replaced with 開／關. */
  label: string
  isOn(): boolean
  set(value: boolean): void
}

export const COMBAT_PRESENTATION_TOGGLES: readonly CombatPresentationToggle[] = [
  { id: 'feel', label: '打擊感：% · 命中停頓、鏡頭震動、加速視角', isOn: isCombatFeelEnabled, set: setCombatFeelEnabled },
  { id: 'blood', label: '血霧：% · 關閉時身體命中改為火花', isOn: isBloodMistEnabled, set: setBloodMistEnabled },
  { id: 'music', label: '動態配樂：% · 平靜／緊張／交戰', isOn: isDynamicMusicEnabled, set: setDynamicMusicEnabled },
  { id: 'iff', label: '敵我光暈：% · 友軍藍、敵軍橘；關閉為硬核玩法', isOn: isAllegianceRimEnabled, set: setAllegianceRimEnabled },
]

/** Wires one button to a preference: shows its state and flips it on click. */
export function bindCombatPresentationToggle(button: HTMLButtonElement, toggle: CombatPresentationToggle, signal?: AbortSignal): void {
  const show = (): void => {
    const on = toggle.isOn()
    button.textContent = toggle.label.replace('%', on ? '開' : '關')
    button.ariaPressed = String(on)
  }
  show()
  button.addEventListener('click', () => { toggle.set(!toggle.isOn()); show() }, signal ? { signal } : undefined)
}

/** Appends every toggle to `parent`, each with `className`. */
export function appendCombatPresentationToggles(parent: HTMLElement, className: string, signal?: AbortSignal): void {
  for (const toggle of COMBAT_PRESENTATION_TOGGLES) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = className
    button.dataset.combatPresentation = toggle.id
    bindCombatPresentationToggle(button, toggle, signal)
    parent.append(button)
  }
}
