import './photo-mode.css'

const HINT_SECONDS = 4

/** Hides every HUD layer for photo mode and shows a short controls hint that fades out. */
export class PhotoModeOverlay {
  private hint: HTMLDivElement | null = null
  private fadeTimer = 0

  show(): void {
    document.body.classList.add('photo-mode')
    if (!this.hint) {
      this.hint = document.createElement('div')
      this.hint.className = 'photo-mode-hint'
      this.hint.textContent = '拍照模式：WASD 移動、滑鼠轉向、Shift 加速 · P 或 Esc 離開'
      document.body.appendChild(this.hint)
    }
    this.hint.classList.remove('faded')
    window.clearTimeout(this.fadeTimer)
    this.fadeTimer = window.setTimeout(() => this.hint?.classList.add('faded'), HINT_SECONDS * 1000)
  }

  hide(): void {
    window.clearTimeout(this.fadeTimer)
    document.body.classList.remove('photo-mode')
    this.hint?.remove()
    this.hint = null
  }
}
