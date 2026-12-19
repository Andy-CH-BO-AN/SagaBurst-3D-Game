// 量測不用 `?nolock`：nolock 讓 PlayerInput 在未鎖定時也接受滑鼠鍵盤，使用者滑過背景 Chrome 就會轉鏡頭、出手。
// 不帶 nolock 時頁面不接受實體輸入；這裡處理原本要靠鎖定滑鼠的流程，且永遠不鎖住使用者的滑鼠。

/** 在 context 建立後、第一次 goto 前呼叫。 */
export async function installNoPointerLock(context) {
  await context.addInitScript(() => {
    // 遊戲點擊畫面時的鎖定請求一律不生效，使用者的游標不會被抓走。
    Element.prototype.requestPointerLock = function () { return Promise.resolve() }
    // 未鎖定時的全螢幕「點擊開始」提示層蓋在畫面上會增加合成成本，量測時隱藏。
    const hideOverlay = () => {
      const style = document.createElement('style')
      style.textContent = '#lock-overlay{display:none!important}'
      document.documentElement.appendChild(style)
    }
    if (document.documentElement) hideOverlay()
    else document.addEventListener('DOMContentLoaded', hideOverlay, { once: true })
    // Worker 戰鬥原本等第一次鎖定滑鼠才開始：提示一出現就直接開始。
    setInterval(() => {
      const game = window.game
      if (!game?.relayStartPrompt) return
      game.relayStartPrompt.remove()
      game.relayStartPrompt = null
      game.gameRelayGuest?.beginBattle()
    }, 200)
  })
}
