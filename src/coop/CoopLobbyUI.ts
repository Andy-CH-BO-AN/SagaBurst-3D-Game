/** LAN co-op lobby, guest waiting room and the always-on link badge. */
import { CAREER_RANK_LABELS } from '../career/CareerProfile'
import { CareerProfileStore } from '../career/CareerProfileStore'
import { PERSONAL_SQUAD_LIMIT } from '../career/CareerPersonalSquad'
import type { CharacterTier } from '../combat/CharacterIdentity'
import {
  describeCoopGuestQuickStart, fullQuickStart, readCoopGuestQuickStart, recruitQuickStart, writeCoopGuestQuickStart, type CoopGuestQuickStart,
} from './CoopGuestQuickStart'
import { coopGuestHasNoCareerSave, coopGuestHeldLaunch, onCoopGuestHeldLaunch, releaseCoopGuestHeldLaunch } from './CoopLaunch'
import { COOP_MAX_GUESTS, coopSession, DEFAULT_COOP_PORT, parseCoopAddress, type CoopRoom, type CoopRoomInfo } from './CoopLink'

const STYLE_ID = 'coop-lobby-style'
/*
 * Medieval war-tent look: soot and torchlight behind an oak board with iron rivets,
 * a crimson banner for the title, brass-plate buttons, and a round council table
 * whose four seats are stamped with wax seals as players take them.
 */
const COOP_CSS = `
  .coop-panel{
    --soot:#120f0c;--oak:#2b2119;--oak-hi:#3a2c1f;--iron:#5a544c;--brass:#c89b4c;--brass-hi:#e9c77f;
    --banner:#7a1d18;--wax:#a3271f;--vellum:#ead9b8;--vellum-dim:#b6a283;
    --serif:"Noto Serif TC","Source Han Serif TC","Songti TC","PMingLiU","MingLiU",Georgia,serif;
    --caps:'Cinzel','Trajan Pro',Georgia,serif;
    position:fixed;inset:0;z-index:9000;display:grid;place-items:center;overflow:auto;padding:28px 16px;box-sizing:border-box;
    color:var(--vellum);font:15px/1.7 var(--serif);
    background:radial-gradient(ellipse 70% 55% at 50% 0%,rgba(214,138,58,.22),transparent 70%),
      radial-gradient(ellipse 120% 90% at 50% 110%,rgba(0,0,0,.85),transparent 60%),var(--soot);
  }
  .coop-panel *{box-sizing:border-box}
  .coop-panel [hidden]{display:none!important}
  .coop-card{
    position:relative;width:min(600px,100%);display:flex;flex-direction:column;gap:16px;padding:0 34px 30px;
    border:2px solid #17120d;border-radius:4px;
    background:
      radial-gradient(circle at 12px 12px,#8d8478 0 3px,#2a2622 4px,transparent 5px),
      radial-gradient(circle at calc(100% - 12px) 12px,#8d8478 0 3px,#2a2622 4px,transparent 5px),
      radial-gradient(circle at 12px calc(100% - 12px),#8d8478 0 3px,#2a2622 4px,transparent 5px),
      radial-gradient(circle at calc(100% - 12px) calc(100% - 12px),#8d8478 0 3px,#2a2622 4px,transparent 5px),
      repeating-linear-gradient(90deg,transparent 0 118px,rgba(0,0,0,.28) 118px 120px),
      linear-gradient(180deg,var(--oak-hi),var(--oak) 40%,#221a13);
    box-shadow:inset 0 0 0 6px rgba(0,0,0,.18),inset 0 0 0 7px rgba(200,155,76,.28),0 24px 60px rgba(0,0,0,.7);
  }
  .coop-card p{margin:0}
  .coop-banner{align-self:center;position:relative;margin:0 0 4px;padding:18px 40px 34px;min-width:min(320px,100%);text-align:center;
    background:linear-gradient(180deg,#8e241d,var(--banner) 60%,#5e1612);
    clip-path:polygon(0 0,100% 0,100% 100%,50% calc(100% - 18px),0 100%);
    box-shadow:inset 0 0 0 1px rgba(233,199,127,.35)}
  .coop-banner::before{content:"";position:absolute;inset:6px 8px 24px;border:1px solid rgba(233,199,127,.45);pointer-events:none}
  .coop-eyebrow{display:block;font:600 11px/1 var(--caps);letter-spacing:.32em;color:var(--brass-hi);margin-bottom:8px}
  .coop-card h1{margin:0;font:900 30px/1.2 var(--serif);letter-spacing:.18em;color:#f6e7c8;text-shadow:0 2px 0 rgba(0,0,0,.45)}
  .coop-muted{color:var(--vellum-dim);font-size:13.5px}
  .coop-intro{text-align:center}
  .coop-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  .coop-row input{flex:1;min-width:170px;padding:10px 12px;border-radius:2px;border:1px solid #4b3d2c;background:#14100b;color:var(--vellum);
    font:15px/1.4 ui-monospace,"Cascadia Mono",Consolas,monospace;box-shadow:inset 0 2px 4px rgba(0,0,0,.6)}
  .coop-row input::placeholder{color:#7d6d55;font-family:var(--serif)}
  .coop-btn{padding:10px 18px;border-radius:2px;border:1px solid #6e5126;cursor:pointer;font:700 15px/1.3 var(--serif);letter-spacing:.08em;color:#1d140b;
    background:linear-gradient(180deg,var(--brass-hi),var(--brass) 45%,#93692c);
    box-shadow:inset 0 1px 0 rgba(255,240,200,.6),inset 0 -2px 0 rgba(0,0,0,.25),0 2px 0 #120d08;transition:filter .15s,transform .15s}
  .coop-btn:hover:not(:disabled){filter:brightness(1.08)}
  .coop-btn:active:not(:disabled){transform:translateY(1px);box-shadow:inset 0 1px 3px rgba(0,0,0,.4)}
  .coop-btn:disabled{filter:grayscale(.7) brightness(.7);cursor:wait}
  .coop-btn.secondary{color:var(--vellum);background:transparent;border-color:var(--iron);box-shadow:none;font-weight:600}
  .coop-btn.secondary:hover{background:rgba(234,217,184,.06);border-color:#8a8174}
  .coop-btn:focus-visible,.coop-row input:focus-visible,.coop-rules summary:focus-visible{outline:2px solid var(--brass-hi);outline-offset:3px}
  .coop-host-row .coop-btn{flex:1}
  .coop-status{padding:11px 14px;background:rgba(10,8,6,.55);border-left:3px solid var(--brass);white-space:pre-line;font-size:14px}
  .coop-error{color:#f0a088;padding-left:14px;border-left:3px solid var(--wax)}
  .coop-rules summary{cursor:pointer;color:var(--brass);font-weight:700;letter-spacing:.08em;list-style:none}
  .coop-rules summary::before{content:"❧ ";color:var(--brass)}
  .coop-rules[open] summary{margin-bottom:6px}
  .coop-rules p{padding-left:1.2em}
  .coop-divider{display:flex;align-items:center;gap:12px;color:var(--iron);font:600 11px var(--caps);letter-spacing:.3em}
  .coop-divider::before,.coop-divider::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,transparent,#5a4a33,transparent)}
  .coop-footnote{font-size:12.5px;border-top:1px solid rgba(200,155,76,.18);padding-top:12px}

  .coop-table{position:relative;width:min(320px,82vw);aspect-ratio:1;margin:4px auto 6px}
  .coop-table-top{position:absolute;inset:26%;border-radius:50%;display:grid;place-items:center;text-align:center;
    background:radial-gradient(circle at 40% 35%,#5a4129,#3a2a1a 55%,#241910);
    box-shadow:inset 0 0 0 5px #1c140d,inset 0 0 0 7px rgba(200,155,76,.45),inset 0 0 30px rgba(0,0,0,.6),0 10px 26px rgba(0,0,0,.6)}
  .coop-table-count{font:900 34px/1 var(--serif);color:var(--brass-hi);letter-spacing:.06em}
  .coop-table-count small{display:block;margin-top:6px;font:600 11px var(--serif);letter-spacing:.3em;color:var(--vellum-dim)}
  .coop-seat{position:absolute;width:20%;display:flex;flex-direction:column;align-items:center;gap:3px;transform:translate(-50%,-50%)}
  .coop-seat[data-seat="0"]{left:50%;top:9%}
  .coop-seat[data-seat="1"]{left:91%;top:50%}
  .coop-seat[data-seat="2"]{left:50%;top:87%}
  .coop-seat[data-seat="3"]{left:9%;top:50%}
  .coop-seal{width:100%;aspect-ratio:1;border-radius:50%;display:grid;place-items:center;font:900 clamp(16px,5vw,22px)/1 var(--serif);
    color:rgba(234,217,184,.28);border:2px dashed rgba(234,217,184,.22);background:rgba(10,8,6,.35)}
  .coop-seat.filled .coop-seal{color:#f6dcc0;border:0;text-shadow:0 1px 0 rgba(0,0,0,.5);
    background:radial-gradient(circle at 38% 32%,#c8443a,var(--wax) 45%,#6d1611 80%);
    border-radius:47% 53% 50% 50% / 52% 48% 52% 48%;
    box-shadow:inset 0 0 0 4px rgba(0,0,0,.18),inset 0 0 0 6px rgba(255,190,170,.18),0 3px 8px rgba(0,0,0,.6)}
  .coop-seat.you .coop-seal{outline:2px solid var(--brass-hi);outline-offset:3px}
  .coop-seat-label{font-size:12px;letter-spacing:.08em;color:var(--vellum-dim);white-space:nowrap}
  .coop-seat.filled .coop-seat-label{color:var(--vellum)}
  .coop-seat.stamp .coop-seal{animation:coop-stamp .42s cubic-bezier(.2,1.6,.4,1)}
  @keyframes coop-stamp{0%{transform:scale(1.6) rotate(-14deg);opacity:0}60%{opacity:1}100%{transform:none}}
  @media (prefers-reduced-motion:reduce){.coop-seat.stamp .coop-seal{animation:none}.coop-btn{transition:none}}
  @media (max-width:520px){.coop-card{padding:0 18px 22px}.coop-banner{padding:16px 24px 30px}.coop-card h1{font-size:24px}}

  /* Rooms heard on this WiFi: each hangs as a pennant in its host's colours; the whole cloth is the join button. */
  .coop-rooms{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
  .coop-room{--cloth:#4a3a26;--trim:var(--brass);position:relative;width:100%;display:grid;grid-template-columns:46px 1fr auto;align-items:center;gap:14px;
    padding:10px 46px 10px 12px;border:0;cursor:pointer;text-align:left;color:var(--vellum);font:inherit;
    background:repeating-linear-gradient(0deg,rgba(255,255,255,.025) 0 1px,transparent 1px 3px),linear-gradient(90deg,rgba(0,0,0,.28),transparent 30%),var(--cloth);
    clip-path:polygon(0 0,100% 0,calc(100% - 26px) 50%,100% 100%,0 100%);box-shadow:inset 4px 0 0 var(--trim),inset 0 1px 0 rgba(255,255,255,.08);
    transform-origin:0 50%;transition:transform .45s cubic-bezier(.3,1.6,.5,1),filter .15s}
  .coop-room[data-faction=roman]{--cloth:#7a1d18;--trim:var(--brass-hi)}
  .coop-room[data-faction=viking]{--cloth:#22364d;--trim:#b9c3c9}
  .coop-room:not(:disabled):hover,.coop-room:not(:disabled):focus-visible{transform:skewY(-1deg) translateX(3px);filter:brightness(1.12)}
  .coop-room:focus-visible{outline:2px solid var(--brass-hi);outline-offset:3px}
  .coop-room:disabled{cursor:default;filter:saturate(.3) brightness(.7)}
  .coop-room-sigil{width:42px;height:42px;display:grid;place-items:center;border-radius:50%;border:2px solid var(--trim);color:var(--trim);font:900 19px/1 var(--serif);background:rgba(0,0,0,.25)}
  .coop-room-name{display:block;font:700 17px/1.3 var(--serif);letter-spacing:.05em}
  .coop-room-detail{display:block;font-size:12.5px;color:rgba(234,217,184,.72)}
  .coop-room-side{display:flex;flex-direction:column;align-items:flex-end;gap:5px}
  .coop-room-seats{display:flex;gap:5px}
  .coop-room-seats i{width:10px;height:10px;border-radius:50%;border:1.5px solid var(--trim)}
  .coop-room-seats i.taken{border:0;background:radial-gradient(circle at 38% 32%,#c8443a,var(--wax) 50%,#6d1611)}
  .coop-room-cta{font:700 13px/1 var(--serif);letter-spacing:.24em;color:var(--trim)}
  .coop-rooms-empty{padding:14px;text-align:center;color:var(--vellum-dim);font-size:13.5px;border:1px dashed rgba(234,217,184,.18)}
  .coop-rooms-empty strong{display:block;color:var(--vellum);font-size:15px;margin-bottom:2px}
  .coop-listening{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--vellum-dim)}
  .coop-listening::before{content:"";width:7px;height:7px;border-radius:50%;background:#f0a050;box-shadow:0 0 8px #f08a3c;animation:coop-ember 1.6s ease-in-out infinite}
  @keyframes coop-ember{50%{opacity:.35;box-shadow:0 0 2px #f08a3c}}
  .coop-manual summary{cursor:pointer;color:var(--brass);font-size:13.5px;list-style:none}
  .coop-manual summary::before{content:"❧ "}
  .coop-manual summary:focus-visible{outline:2px solid var(--brass-hi);outline-offset:3px}
  .coop-manual[open] summary{margin-bottom:8px}
  @media (prefers-reduced-motion:reduce){.coop-room{transition:none}.coop-room:not(:disabled):hover,.coop-room:not(:disabled):focus-visible{transform:none}.coop-listening::before{animation:none}}

  /* Quick start for a guest without a Career save: the muster roll beside the choices. */
  .coop-card.coop-card-wide{width:min(980px,100%)}
  .coop-qs{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px;align-items:start}
  @media (max-width:820px){.coop-qs{grid-template-columns:1fr}}
  .coop-qs-presets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;grid-column:1/-1}
  .coop-qs-preset{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:10px 12px;border:1px solid #4b3d2c;border-radius:2px;cursor:pointer;
    background:rgba(10,8,6,.45);color:var(--vellum);font:inherit;text-align:left}
  .coop-qs-preset b{font-size:15.5px;letter-spacing:.06em}
  .coop-qs-preset span{font-size:12.5px;color:var(--vellum-dim);line-height:1.45}
  .coop-qs-preset[aria-pressed=true]{border-color:var(--brass);box-shadow:inset 0 0 0 1px var(--brass);background:rgba(200,155,76,.12)}
  .coop-qs-preset.static{cursor:default}
  .coop-qs-rows{display:flex;flex-direction:column;gap:8px}
  .coop-qs-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 14px;padding:10px 12px;background:rgba(10,8,6,.45);border-left:3px solid #4b3d2c}
  .coop-qs-row h3{margin:0;font:700 15px/1.3 var(--serif);letter-spacing:.06em}
  .coop-qs-row p{font-size:12.5px;color:var(--vellum-dim)}
  .coop-qs-sub{flex-basis:100%;display:grid;grid-template-columns:52px minmax(0,1fr);gap:8px 10px;align-items:center;padding-top:8px;border-top:1px dashed rgba(200,155,76,.25)}
  .coop-qs-sub > span{font-size:13px;color:var(--vellum-dim)}
  .coop-seg{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
  .coop-seg button{min-height:34px;padding:0 12px;border-radius:2px;border:1px solid #5a4a33;background:transparent;color:var(--vellum);font:600 14px/1 var(--serif);cursor:pointer}
  .coop-seg button:disabled{opacity:.4;cursor:default}
  .coop-seg button[aria-pressed=true]{border-color:#6e5126;color:#1d140b;background:linear-gradient(180deg,var(--brass-hi),var(--brass) 45%,#93692c)}
  .coop-seg button:focus-visible,.coop-qs-preset:focus-visible{outline:2px solid var(--brass-hi);outline-offset:2px}
  .coop-qs-count{min-width:44px;text-align:center;font:700 17px/1 ui-monospace,Consolas,monospace}
  .coop-roll{position:sticky;top:0;display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:2px;color:#2a2118;
    background:linear-gradient(180deg,#eadbb9,#dcc89f);box-shadow:inset 0 0 0 1px rgba(0,0,0,.25),0 6px 18px rgba(0,0,0,.5)}
  .coop-roll h2{margin:0;font:900 20px/1.3 var(--serif);letter-spacing:.08em}
  .coop-roll dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:6px 10px;font-size:13.5px}
  .coop-roll dt{color:#6b5a3e}
  .coop-roll dd{margin:0;font-weight:700}
  .coop-roll .coop-btn{width:100%}
  .coop-roll-note{font-size:12.5px;color:#5d4c33}

  #coop-badge{position:fixed;top:8px;right:8px;z-index:9500;padding:4px 12px;border-radius:2px;background:rgba(18,15,12,.86);
    border:1px solid #8a6a3a;box-shadow:inset 0 0 0 1px rgba(0,0,0,.5);color:#ead9b8;
    font:12px/1.4 "Noto Serif TC","Songti TC","PMingLiU",Georgia,serif;letter-spacing:.06em;pointer-events:none}
`
function installStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = COOP_CSS
  document.head.append(style)
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

function banner(eyebrow: string, title: string): HTMLElement {
  return el('header', { className: 'coop-banner' }, el('span', { className: 'coop-eyebrow', textContent: eyebrow }), el('h1', { textContent: title }))
}

function statusText(): string {
  const link = coopSession(), state = link.state
  if (state.status === 'connecting') return '連線中…'
  if (!link.role) return state.error ? '' : '尚未建立連線。'
  if (state.status !== 'connected') return '連線已中斷。'
  if (link.isHost) {
    const addresses = state.addresses?.length ? state.addresses.map(a => `${a}`).join('、') : '（找不到區網 IP，請在系統設定查看本機 IP）'
    // A browser host: teammates first open this page from the host's machine, then the room is in their list.
    if (state.pagePort && state.addresses?.length) {
      const pages = state.addresses.map(a => `http://${a}:${state.pagePort}`).join('\n')
      const guests = link.peers.length
      return `房間已建立。請隊友用瀏覽器打開：\n${pages}\n再進「區網合作」，就會在列表看到這個房間。\n${guests
        ? `✔ ${guests}／${COOP_MAX_GUESTS} 位隊友已加入。進入生涯模式後，所有隊友都會跟著你進城鎮、戰場與競技場。`
        : `等待隊友加入…（最多 ${COOP_MAX_GUESTS} 位）`}`
    }
    const guests = link.peers.length
    return `房間已建立。隊友打開「區網合作」就會在列表看到這個房間。\n列表沒出現時，請隊友手動輸入這台電腦的 IP：${addresses}\n${guests
      ? `✔ ${guests}／${COOP_MAX_GUESTS} 位隊友已加入。進入生涯模式後，所有隊友都會跟著你進城鎮、戰場與競技場。`
      : `等待隊友加入…（最多 ${COOP_MAX_GUESTS} 位）`}`
  }
  const seat = link.seat ? `（隊友 ${link.seat}）` : ''
  return link.peerConnected ? `已連線到主機 ${state.address}${seat}。` : `已連上 ${state.address}，等待主機回應…`
}

const SEAT_SEALS = ['主', '壹', '貳', '參']

/** The council table: one wax seal per seat that is taken (host on top, guests clockwise). */
function councilTable(): { node: HTMLElement, render: () => void } {
  const count = el('div', { className: 'coop-table-count' })
  const seats = SEAT_SEALS.slice(0, COOP_MAX_GUESTS + 1).map((glyph, seat) => {
    const label = el('span', { className: 'coop-seat-label' })
    const node = el('div', { className: 'coop-seat' }, el('span', { className: 'coop-seal', textContent: glyph }), label)
    node.dataset.seat = String(seat)
    return { node, label }
  })
  const node = el('div', { className: 'coop-table', role: 'img' }, el('div', { className: 'coop-table-top' }, count), ...seats.map(s => s.node))
  const render = (): void => {
    const link = coopSession()
    const own = link.isHost ? 0 : link.seat
    const taken = new Set<number>(link.peers)
    if (link.connected && own !== null) taken.add(own)
    let filled = 0
    seats.forEach(({ node: seat, label }, index) => {
      const isTaken = taken.has(index)
      if (isTaken) filled++
      if (isTaken && !seat.classList.contains('filled')) seat.classList.add('stamp')
      if (!isTaken) seat.classList.remove('stamp')
      seat.classList.toggle('filled', isTaken)
      seat.classList.toggle('you', isTaken && index === own)
      const who = index === 0 ? '主機' : `隊友 ${index}`
      // A guest only hears from the host, so an unheard guest seat is unknown rather than empty.
      label.textContent = isTaken ? (index === own ? `你・${who}` : who) : (link.isGuest && index > 0 ? '' : index === 0 ? '主機' : '空位')
    })
    const total = seats.length
    // A guest cannot count the other guests, so its table shows the wait instead of a headcount.
    if (link.isGuest) count.replaceChildren('候令', el('small', { textContent: '等主機出發' }))
    else count.replaceChildren(`${filled}／${total}`, el('small', { textContent: '在席' }))
    node.setAttribute('aria-label', link.isGuest ? `議事桌：你坐在${own ? `隊友 ${own}` : '隊友'}的位子` : `議事桌：${total} 個座位，${filled} 人在席`)
  }
  return { node, render }
}

/** How this machine's room introduces itself: the host's Career faction and rank, when there is one. */
function ownRoomInfo(): CoopRoomInfo {
  try {
    const profile = new CareerProfileStore().loadChecked().profile
    if (!profile) return { detail: '尚未從軍' }
    return { faction: profile.faction, detail: `${profile.faction === 'roman' ? '羅馬' : '維京'}・${CAREER_RANK_LABELS[profile.rank] ?? ''}` }
  } catch { return {} }
}

const FACTION_SIGIL: Record<string, string> = { roman: '羅', viking: '維' }

/** One room as a pennant; disabled when it cannot be joined (full, another game version, or a join under way). */
function roomPennant(room: CoopRoom, onJoin?: () => void): HTMLLIElement {
  const cta = !room.compatible ? '版本不同' : room.full ? '已滿' : '加入'
  const seats = el('span', { className: 'coop-room-seats' })
  for (let i = 0; i < room.max; i++) seats.append(el('i', { className: i < room.players ? 'taken' : '' }))
  const button = el('button', { className: 'coop-room', type: 'button', disabled: !onJoin },
    el('span', { className: 'coop-room-sigil', textContent: FACTION_SIGIL[room.faction ?? ''] ?? '營' }),
    el('span', {}, el('span', { className: 'coop-room-name', textContent: room.name }),
      el('span', { className: 'coop-room-detail', textContent: [room.detail, room.address].filter(Boolean).join('・') })),
    el('span', { className: 'coop-room-side' }, seats, el('span', { className: 'coop-room-cta', textContent: cta })))
  if (room.faction) button.dataset.faction = room.faction
  button.setAttribute('aria-label', `${room.name}${room.detail ? `，${room.detail}` : ''}，${room.players}／${room.max} 人，${cta}`)
  if (onJoin) button.onclick = onJoin
  return el('li', {}, button)
}

/** Main-menu entry: create or join a room. */
export function showCoopLobby(onBack: () => void, onEnterCareer: () => void, onGuestJoined: () => void): () => void {
  installStyles()
  const link = coopSession()
  const panel = el('section', { className: 'coop-panel', id: 'coop-lobby' })
  const card = el('div', { className: 'coop-card' })
  const status = el('p', { className: 'coop-status' })
  const error = el('p', { className: 'coop-error' })
  const address = el('input', { placeholder: '主機 IP，例如 192.168.1.20', value: link.state.address && link.state.role === 'guest' ? link.state.address : '' })
  address.setAttribute('aria-label', '主機 IP')
  const hostButton = el('button', { className: 'coop-btn', textContent: '建立房間（我當主機）' })
  const joinButton = el('button', { className: 'coop-btn', textContent: '加入' })
  const careerButton = el('button', { className: 'coop-btn', textContent: '進入生涯模式' })
  const leaveButton = el('button', { className: 'coop-btn secondary', textContent: '中斷連線' })
  const backButton = el('button', { className: 'coop-btn secondary', textContent: '返回主選單' })
  const desktop = Boolean((window as unknown as { sagaburstCoop?: unknown }).sagaburstCoop)
  const table = councilTable()
  const own = ownRoomInfo()
  const rooms = el('ul', { className: 'coop-rooms' })
  rooms.setAttribute('aria-label', '同一個 WiFi 上的房間')
  const listening = el('p', { className: 'coop-listening', textContent: '正在找同一個 WiFi 上的房間…' })
  const roomsDivider = el('div', { className: 'coop-divider', textContent: '附近的營帳' })
  const manual = el('details', { className: 'coop-manual' },
    el('summary', { textContent: '列表裡找不到房間？手動輸入主機 IP' }),
    el('div', { className: 'coop-row' }, address, joinButton))
  card.append(
    banner('區網合作 · CO-OP', '同袍營帳'),
    el('p', { className: 'coop-muted coop-intro', textContent: '最多 4 人（主機＋3 位隊友）連同一個 WiFi，一起進城、上戰場、闖競技場。' }),
    table.node,
    el('div', { className: 'coop-row coop-host-row' }, hostButton),
    roomsDivider, rooms, listening, manual,
    status, error,
    el('div', { className: 'coop-row' }, careerButton, leaveButton, backButton),
    el('details', { className: 'coop-muted coop-rules' },
      el('summary', { textContent: '合作規則' }),
      ...['主機指揮任務部隊；隊友只指揮自己帶來的私兵。',
        '你拿到的軍功、熟練度，和你自己在城裡買的東西，都存進你自己的存檔。',
        '主機的任務進度和城鎮戰況，不會改到你的存檔。',
        '競技場單挑最多 4 打 1；賽馬只有第一名拿獎勵。'].map(line => el('p', { textContent: `・${line}` }))),
    el('p', { className: 'coop-muted coop-footnote', textContent: desktop
      ? `房間用連接埠 ${DEFAULT_COOP_PORT}、${DEFAULT_COOP_PORT + 1}。第一次開房或找房間時，系統若詢問是否允許區網連線，請選允許。`
      : '網頁版：主機用 npm run dev 開遊戲，按「建立房間」就會開房；隊友用主機畫面上顯示的網址打開遊戲，房間就會出現在列表。' }),
  )
  panel.append(card)
  document.body.append(panel)

  let heard: CoopRoom[] = []
  let scanError: string | null = null
  const renderRooms = (): void => {
    const busy = link.state.status === 'connecting'
    if (heard.length) rooms.replaceChildren(...heard.map(room => roomPennant(room, room.compatible && !room.full && !busy ? () => { void link.join(room.address, room.port) } : undefined)))
    else rooms.replaceChildren(el('li', { className: 'coop-rooms-empty' }, el('strong', { textContent: '還沒有房間' }),
      scanError ?? '請主機按「建立房間」，房間就會出現在這裡。'))
  }
  const render = (): void => {
    table.render()
    // The host's own room is the council table above; the list is for finding someone else's.
    const hosting = link.isHost
    roomsDivider.hidden = rooms.hidden = manual.hidden = hosting
    listening.hidden = hosting || Boolean(scanError)
    renderRooms()
    status.textContent = statusText()
    status.hidden = !status.textContent
    error.textContent = link.state.error ?? ''
    error.hidden = !link.state.error || link.connected
    const busy = link.state.status === 'connecting'
    hostButton.disabled = joinButton.disabled = busy
    careerButton.hidden = !(link.isHost && link.connected)
    hostButton.hidden = link.isHost && link.connected
    leaveButton.hidden = !link.role
    if (link.isGuest && link.connected) { dispose(); onGuestJoined() }
  }
  const offChange = link.onChange(render)
  let stopScan = (): void => {}
  stopScan = link.scanRooms(next => { heard = next; renderRooms() }, message => { scanError = message; render() })
  hostButton.onclick = () => { void link.host(DEFAULT_COOP_PORT, own) }
  const join = (): void => {
    const target = parseCoopAddress(address.value)
    if (!target) { error.textContent = '主機位址格式不正確，請輸入主機的 IP，例如 192.168.1.20'; error.hidden = false; return }
    void link.join(target.host, target.port, target.secure)
  }
  joinButton.onclick = join
  address.onkeydown = event => { if (event.key === 'Enter') join() }
  leaveButton.onclick = () => { void link.leave() }
  careerButton.onclick = () => { dispose(); onEnterCareer() }
  backButton.onclick = () => { dispose(); onBack() }
  let disposed = false
  function dispose(): void {
    if (disposed) return
    disposed = true
    offChange()
    stopScan()
    panel.remove()
  }
  render()
  return dispose
}

/** A row of choice buttons; the pressed one is the current value. */
function segmented<T>(label: string, options: readonly (readonly [T, string])[], current: T, pick: (value: T) => void): HTMLElement {
  const group = el('div', { className: 'coop-seg', role: 'group' })
  group.setAttribute('aria-label', label)
  for (const [value, text] of options) {
    const button = el('button', { type: 'button', textContent: text })
    button.setAttribute('aria-pressed', String(Object.is(value, current)))
    button.onclick = () => pick(value)
    group.append(button)
  }
  return group
}

function sameQuickStart(a: CoopGuestQuickStart, b: CoopGuestQuickStart): boolean { return JSON.stringify(a) === JSON.stringify(b) }

/**
 * The guest without a Career save picks its start here. A host scene that arrived first waits for the pick;
 * after it, the guest follows at once. The pick stays in this tab only.
 */
function quickStartPicker(): { node: HTMLElement, dispose: () => void } {
  let draft: CoopGuestQuickStart = readCoopGuestQuickStart(sessionStorage) ?? recruitQuickStart('roman')
  let saved = readCoopGuestQuickStart(sessionStorage)
  const root = el('div', { className: 'coop-qs' })
  const error = el('p', { className: 'coop-error' })
  error.hidden = true
  const update = (patch: Partial<CoopGuestQuickStart>): void => { draft = { ...draft, ...patch }; render() }
  const updateSquad = (patch: Partial<NonNullable<CoopGuestQuickStart['squad']>>): void => {
    if (draft.squad) update({ squad: { ...draft.squad, ...patch } })
  }
  const yesNo = (label: string, value: boolean, set: (next: boolean) => void) => segmented(label, [[false, '不要'], [true, '要']] as const, value, set)
  const row = (title: string, hint: string, control: HTMLElement, sub?: HTMLElement): HTMLElement => {
    const node = el('section', { className: 'coop-qs-row' }, el('div', {}, el('h3', { textContent: title }), el('p', { textContent: hint })), control)
    if (sub) node.append(sub)
    return node
  }
  const render = (): void => {
    const roman = draft.faction === 'roman'
    const full = fullQuickStart(draft.faction), bare = recruitQuickStart(draft.faction)
    const preset = sameQuickStart(draft, full) ? 'full' : sameQuickStart(draft, bare) ? 'bare' : 'custom'
    const presetButton = (key: string, title: string, detail: string, next?: CoopGuestQuickStart): HTMLElement => {
      const button = el('button', { type: 'button', className: `coop-qs-preset${next ? '' : ' static'}` }, el('b', { textContent: title }), el('span', { textContent: detail }))
      button.setAttribute('aria-pressed', String(preset === key))
      if (next) button.onclick = () => { draft = next; render() }
      else button.disabled = true
      return button
    }
    const squad = draft.squad
    const squadSub = squad ? el('div', { className: 'coop-qs-sub' },
      el('span', { textContent: '階級' }),
      el('div', { className: 'coop-seg' },
        segmented('私兵階級（T1 最弱，T5 最強）', ([1, 2, 3, 4, 5] as const).map(tier => [tier, tier === 5 ? 'T5 最強' : `T${tier}`] as const), squad.tier, tier => updateSquad({ tier: tier as CharacterTier })),
        el('span', { className: 'coop-muted', textContent: 'T1 最弱 → T5 最強' })),
      el('span', { textContent: '重騎' }),
      segmented('私兵重騎', [[false, '不要'], [true, `要（${roman ? '重甲戰馬' : '雪豹'}・騎槍・盾）`]] as const, squad.heavyCavalry, heavyCavalry => updateSquad({ heavyCavalry })),
      ...(squad.heavyCavalry ? [] : [el('span', { textContent: '兵種' }),
        segmented('私兵兵種', [['swordsman', '劍兵'], ['axeman', '斧兵'], ['spearman', '槍兵'], ['javelin', '標槍兵'], ['archer', '弓兵']] as const, squad.role, role => updateSquad({ role }))]),
      el('span', { textContent: '人數' }),
      (() => {
        const minus = el('button', { type: 'button', textContent: '−' }), plus = el('button', { type: 'button', textContent: '+' })
        minus.setAttribute('aria-label', '少 5 人'); plus.setAttribute('aria-label', '多 5 人')
        minus.disabled = squad.count <= 5; plus.disabled = squad.count >= PERSONAL_SQUAD_LIMIT
        minus.onclick = () => updateSquad({ count: Math.max(5, squad.count - 5) })
        plus.onclick = () => updateSquad({ count: Math.min(PERSONAL_SQUAD_LIMIT, squad.count + 5) })
        return el('div', { className: 'coop-seg' }, minus, el('span', { className: 'coop-qs-count', textContent: String(squad.count) }), plus,
          el('span', { className: 'coop-muted', textContent: `／ ${PERSONAL_SQUAD_LIMIT}` }))
      })()) : undefined
    const choices = el('div', { className: 'coop-qs-rows' },
      row('文明', '你的外觀與兵種；跟主機不同陣營也能並肩作戰。',
        segmented('文明', [['roman', '羅馬'], ['viking', '維京']] as const, draft.faction, faction => update({ faction }))),
      row('滿等指揮官', '直接任命為指揮官，所有兵種職業解鎖、技能全滿。', yesNo('滿等指揮官', draft.maxLevel, maxLevel => update({ maxLevel }))),
      row('全部最強裝備', '不分文明，所有 T5 武器與盾牌都放進背包（標槍沒有 T5，給最強的一把），進場後按 Tab 自己挑。', yesNo('全部最強裝備', draft.bestGear, bestGear => update({ bestGear }))),
      row('全部坐騎', '每種坐騎都放進背包，進場後按 Tab → 坐騎自己挑。', yesNo('全部坐騎', draft.allMounts, allMounts => update({ allMounts }))),
      row('私兵', '只有你能指揮的私兵，裝備照兵種預設。',
        yesNo('私兵', Boolean(squad), on => update({ squad: on ? fullQuickStart(draft.faction).squad : null })), squadSub))
    const lines = el('dl')
    for (const line of describeCoopGuestQuickStart(draft)) lines.append(el('dt', { textContent: line.label }), el('dd', { textContent: line.value }))
    const held = coopGuestHeldLaunch()
    const unchanged = saved !== null && sameQuickStart(saved, draft)
    const confirm = el('button', { type: 'button', className: 'coop-btn', textContent: held ? '以此配置出征' : unchanged ? '已選定，等主機出發' : '選定這個配置' })
    confirm.disabled = !held && unchanged
    confirm.onclick = () => {
      if (!writeCoopGuestQuickStart(sessionStorage, draft)) {
        error.textContent = '這個配置存不起來（瀏覽器拒絕寫入），請再按一次。'; error.hidden = false; return
      }
      error.hidden = true
      saved = draft
      render()
      releaseCoopGuestHeldLaunch()
    }
    const roll = el('aside', { className: 'coop-roll' },
      el('h2', { textContent: '出征名冊' }), lines, confirm,
      el('p', { className: 'coop-roll-note', textContent: held ? '主機已經出發，選定後馬上跟上。' : '這台電腦沒有生涯存檔；這個角色只在這次合作中使用，不會存檔。' }), error)
    root.replaceChildren(
      el('div', { className: 'coop-qs-presets' },
        presetButton('bare', '新兵起步', '新兵、背包空、沒有私兵', bare),
        presetButton('full', '全副武裝', '滿等指揮官、全部最強裝備與坐騎、30 名 T5（最強）重騎', full),
        presetButton('custom', '自訂', preset === 'custom' ? '目前是自訂配置' : '改下面任一項就會切到這裡')),
      choices, roll)
  }
  const offHeld = onCoopGuestHeldLaunch(render)
  render()
  return { node: root, dispose: offHeld }
}

/** Guest between missions: wait for the host's launch (a guest without a Career save first picks its start). */
export function showCoopGuestWaiting(onLeave: () => void): () => void {
  installStyles()
  const link = coopSession()
  const panel = el('section', { className: 'coop-panel', id: 'coop-guest-waiting' })
  const status = el('p', { className: 'coop-status' })
  const leave = el('button', { className: 'coop-btn secondary', textContent: '離開房間' })
  const table = councilTable()
  const picking = coopGuestHasNoCareerSave()
  const picker = picking ? quickStartPicker() : null
  panel.append(el('div', { className: picking ? 'coop-card coop-card-wide' : 'coop-card' },
    banner('區網合作 · CO-OP', picking ? '選擇出征身分' : '等待主機'),
    el('p', { className: 'coop-muted coop-intro', textContent: picking
      ? '這台電腦沒有生涯存檔。選好身分後，主機進入生涯模式時你就會跟著進城、出戰。'
      : '主機進入生涯模式後，你會自動進入主機的城鎮，並跟著主機出戰。' }),
    ...(picker ? [picker.node] : [table.node]), status, el('div', { className: 'coop-row' }, leave)))
  document.body.append(panel)
  const render = (): void => {
    table.render()
    status.textContent = link.connected ? statusText() : '與主機的連線已中斷；可離開房間後重新加入。'
  }
  const offChange = link.onChange(render)
  render()
  const close = (): void => { offChange(); picker?.dispose(); panel.remove() }
  leave.onclick = () => { close(); void link.leave().then(onLeave) }
  return close
}

let coopBadgeHidden = false
let renderCoopBadge: (() => void) | null = null

/** Hide or restore the persistent top-right co-op badge (used by single-player worker relay). */
export function setCoopBadgeHidden(hidden: boolean): void {
  coopBadgeHidden = hidden
  if (hidden) document.getElementById('coop-badge')?.remove()
  else renderCoopBadge?.()
}

/** Small persistent indicator of the co-op link in every scene. */
export function mountCoopBadge(): void {
  installStyles()
  const link = coopSession()
  const render = (): void => {
    let badge = document.getElementById('coop-badge')
    if (!link.role || coopBadgeHidden) { badge?.remove(); return }
    if (!badge) { badge = el('div', { id: 'coop-badge' }); document.body.append(badge) }
    const who = link.isHost ? '主機' : '隊友'
    const peers = link.isHost
      ? (link.peers.length ? `${link.peers.length} 位隊友已連線` : '等待隊友')
      : (link.peerConnected ? '主機已連線' : '等待主機')
    badge.textContent = !link.connected ? `CO-OP ${who} · 連線中斷` : `CO-OP ${who}${!link.isHost && link.seat ? ` ${link.seat}` : ''} · ${peers}`
  }
  renderCoopBadge = render
  link.onChange(render)
  render()
}

/** A short notice over any scene (co-op awards and results). */
export function showCoopToast(text: string, seconds = 8): void {
  installStyles()
  const toast = el('div', { className: 'coop-toast', textContent: text })
  toast.style.cssText = 'position:fixed;top:48px;left:50%;transform:translateX(-50%);z-index:9600;padding:10px 18px;border-radius:8px;background:rgba(20,16,12,.9);border:1px solid #a07a3e;color:#f6e9cf;font:15px/1.6 "Noto Serif TC","Songti TC","PMingLiU",Georgia,serif;pointer-events:none;max-width:min(90vw,640px);text-align:center'
  document.body.append(toast)
  setTimeout(() => toast.remove(), seconds * 1000)
}
