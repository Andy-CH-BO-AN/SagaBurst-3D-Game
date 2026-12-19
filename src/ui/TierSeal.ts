const NUMERALS = ['', 'I', 'II', 'III', 'IV', 'V'] as const

/** Wax-seal tier mark shared by shop, HR and inventory cards; colour comes from `quartermaster.css` via data-tier. */
export function tierSealHtml(tier: number): string {
  const value = Math.max(1, Math.min(5, Math.round(tier) || 1))
  return `<span class="tier-seal" data-tier="${value}" title="Tier ${value}" aria-label="Tier ${value}">${NUMERALS[value]}</span>`
}

export function createTierSeal(tier: number): HTMLSpanElement {
  const value = Math.max(1, Math.min(5, Math.round(tier) || 1))
  const seal = document.createElement('span'); seal.className = 'tier-seal'
  seal.dataset.tier = String(value); seal.title = `Tier ${value}`; seal.setAttribute('aria-label', `Tier ${value}`)
  seal.textContent = NUMERALS[value]
  return seal
}
