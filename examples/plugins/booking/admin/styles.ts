/** The admin's own design tokens, so the screen follows its light and dark theme. */
export const STYLES = `
.os-booking { display: flex; flex-direction: column; gap: 20px; box-sizing: border-box; width: 100%; max-width: 1180px; margin: 0 auto; padding: 24px 24px 96px; color: var(--text); font-family: var(--font-sans); font-size: 14px }
.os-booking header, .os-booking .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px }
.os-booking header { justify-content: space-between }
.os-booking .bar > .grow { flex: 1 1 220px }
.os-booking .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border-muted) }
.os-booking .tabs button { padding: 10px 14px; font: inherit; font-weight: 600; color: var(--text-muted); background: none; border: 0; border-bottom: 2px solid transparent; cursor: pointer }
.os-booking .tabs button:hover { color: var(--text) }
.os-booking .tabs button[aria-selected="true"] { color: var(--text); border-color: var(--text) }
.os-booking button:focus-visible, .os-booking summary:focus-visible, .os-booking a:focus-visible { outline: 2px solid var(--text); outline-offset: 2px }
.os-booking .card { display: grid; gap: 16px; padding: 18px 20px; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.os-booking .card h2 { margin: 0; font-size: 15px }
.os-booking .card p, .os-booking .note { margin: 0; line-height: 1.5; color: var(--text-muted) }
.os-booking .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 20px }
.os-booking .checks { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none }
.os-booking .checks li { display: flex; align-items: center; gap: 10px; line-height: 1.45 }
.os-booking .checks svg { flex: none }
.os-booking .checks .go { margin-inline-start: auto }
.os-booking .count { display: inline-block; min-width: 18px; margin-inline-start: 6px; padding: 1px 5px; font-size: 11px; line-height: 16px; text-align: center; color: var(--bg-surface); background: var(--text); border-radius: 99px }
.os-booking h3 { margin: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere }
.os-booking .head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px }
.os-booking .head p { margin-top: 4px }
.os-booking .head > button { flex: none }
.os-booking .part { display: grid; gap: 12px; padding-top: 14px; border-top: 1px solid var(--border-muted) }
.os-booking .part .head { align-items: center; min-height: 28px }
.os-booking .part .bar { gap: 4px 12px }
.os-booking .three { display: grid; grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr)); gap: 16px 20px }
.os-booking .ticks { display: flex; flex-wrap: wrap; gap: 8px 24px }
.os-booking .picks { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px 20px }
.os-booking .form { display: grid; gap: 14px; padding: 14px; background: var(--bg-surface-2); border-radius: 10px }
.os-booking .menu { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px }
.os-booking .menu button { display: grid; align-content: start; gap: 3px; padding: 12px 14px; font: inherit; line-height: 1.4; text-align: start; color: var(--text); background: none; border: 1px solid var(--border-muted); border-radius: 10px; cursor: pointer }
.os-booking .menu button:hover { background: var(--bg-surface-2); border-color: var(--border-strong) }
.os-booking .menu b { font-weight: 600 }
.os-booking .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto auto; align-items: end; gap: 10px 16px }
.os-booking .detail > :nth-child(3) { margin-block-end: 7px }
.os-booking .detail > button { margin-block-end: 2px }
.os-booking .entries { display: grid; margin: 0; padding: 0; list-style: none }
.os-booking .entries > li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 16px; padding: 10px 0 }
.os-booking .entries > li + li { border-top: 1px solid var(--border-muted) }
.os-booking .entries .form { flex: 1 }
.os-booking .entries b { font-weight: 600; overflow-wrap: anywhere }
.os-booking .acts { display: flex; align-items: center; gap: 4px }
.os-booking .inside li .pill { margin-inline-start: 8px }
.os-booking .rows { display: grid; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.os-booking .rows > * + * { border-top: 1px solid var(--border-muted) }
.os-booking details > summary { display: grid; align-items: center; gap: 4px 16px; padding: 14px 18px; list-style: none; cursor: pointer }
.os-booking details > summary::-webkit-details-marker { display: none }
.os-booking details > summary:hover { background: var(--bg-surface-2) }
.os-booking .order > summary { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.6fr) auto auto }
.os-booking .product > summary { grid-template-columns: minmax(0, 1fr) auto auto }
.os-booking details.texts > summary { justify-content: start; grid-template-columns: auto auto; padding-inline: 0; font-weight: 600 }
.os-booking details.texts > summary::before { content: '+'; width: 1ch }
.os-booking details.texts[open] > summary::before { content: '−' }
.os-booking summary b { font-weight: 600; overflow-wrap: anywhere }
.os-booking small { display: block; font-size: 12px; font-weight: 400; color: var(--text-muted); overflow-wrap: anywhere }
.os-booking .amount { font-variant-numeric: tabular-nums; text-align: end }
.os-booking .pill { padding: 3px 9px; font-size: 12px; font-weight: 600; white-space: nowrap; border: 1px solid var(--border-strong); border-radius: 99px }
.os-booking .pill[data-strong] { color: var(--bg-surface); background: var(--text); border-color: var(--text) }
.os-booking .pill[data-quiet] { color: var(--text-muted) }
.os-booking .inside { display: grid; gap: 14px; padding: 4px 18px 18px }
.os-booking .inside ul { margin: 0; padding-inline-start: 18px; line-height: 1.6 }
.os-booking .facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 16px; margin: 0 }
.os-booking .facts > div { display: contents }
.os-booking .facts dt { color: var(--text-muted) }
.os-booking .facts dd { margin: 0; overflow-wrap: anywhere; white-space: pre-line }
.os-booking .item { display: grid; grid-template-columns: 110px minmax(0, 1fr) auto; align-items: start; gap: 10px; padding: 12px; border: 1px solid var(--border-muted); border-radius: 10px }
.os-booking .item .value { grid-column: 2 }
.os-booking .item .move { display: flex; gap: 4px }
.os-booking .link { display: inline-flex; align-items: center; min-height: 28px; font-weight: 600; color: var(--text) }
.os-booking code { padding: 2px 6px; font: 12px var(--font-mono); background: var(--bg-surface-3); border-radius: 4px; overflow-wrap: anywhere; user-select: all }
.os-booking footer { position: fixed; z-index: 5; right: 24px; bottom: 24px; display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 18px; background: var(--bg-surface-2); border: 1px solid var(--border-strong); border-radius: var(--panel-radius); box-shadow: 0 6px 24px rgb(0 0 0 / .25) }
@media (max-width: 700px) {
  .os-booking { padding: 16px 16px 110px }
  .os-booking .two, .os-booking .three, .os-booking .detail { grid-template-columns: minmax(0, 1fr) }
  .os-booking .detail { justify-items: start }
  .os-booking .tabs { gap: 0 }
  .os-booking .tabs button { padding-inline: 10px }
  .os-booking .detail > :nth-child(-n+2) { justify-self: stretch }
  .os-booking .facts { grid-template-columns: minmax(0, 1fr); gap: 2px }
  .os-booking .facts dd { margin-block-end: 8px }
  .os-booking .order > summary { grid-template-columns: minmax(0, 1fr) auto }
  .os-booking .order > summary > :nth-child(-n+2) { grid-column: 1 / -1 }
  .os-booking .order .amount { text-align: start }
  .os-booking .item { grid-template-columns: minmax(0, 1fr) }
  .os-booking .item .value { grid-column: 1 }
}
.os-booking .field { display: grid; gap: 6px; font-size: 13px }
.os-booking .field > input { box-sizing: border-box; width: 100%; min-height: 34px; padding: 5px 10px; font: inherit; color: var(--text); color-scheme: light dark; background: var(--bg-surface-2); border: 1px solid var(--border-muted); border-radius: 8px }
.os-booking .field > small { line-height: 1.4 }
.os-booking .days { display: grid; gap: 8px }
.os-booking .day { display: grid; grid-template-columns: 130px 110px auto 110px minmax(0, 1fr); align-items: center; gap: 10px }
.os-booking .split { display: grid; grid-template-columns: minmax(0, 1fr) 320px; align-items: start; gap: 20px }
.os-booking .side { position: sticky; top: 16px }
.os-booking .floor { position: relative; width: 100%; overflow: hidden; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.os-booking .floor.grid { background-image: linear-gradient(var(--border-muted) 1px, transparent 1px), linear-gradient(90deg, var(--border-muted) 1px, transparent 1px); touch-action: none }
.os-booking .tile { position: absolute; box-sizing: border-box; display: grid; place-content: center; gap: 1px; padding: 3px; overflow: hidden; font: 600 12px/1.2 var(--font-sans); text-align: center; overflow-wrap: anywhere; color: #fff; background: #15803d; border: 0; border-radius: 9px; cursor: pointer }
.os-booking .tile[data-round] { border-radius: 50% }
.os-booking .tile small { font-size: 11px; font-weight: 500; color: inherit; font-variant-numeric: tabular-nums }
.os-booking .tile[data-state="off"], .os-booking .tile[data-state="mark"] { color: var(--text-muted); background: var(--bg-surface-2); border: 1px dashed var(--border-strong) }
.os-booking .tile[data-state="mark"] { font-weight: 400 }
.os-booking .tile[data-state="soon"] { background: #a16207 }
.os-booking .tile[data-state="paying"] { background: #6d28d9 }
.os-booking .tile[data-state="busy"] { background: #1d4ed8 }
.os-booking .tile[data-state="late"] { background: #b91c1c }
.os-booking .floor.grid .tile { cursor: grab; user-select: none; touch-action: none }
.os-booking .floor.grid .tile[aria-pressed="true"] { overflow: visible }
.os-booking .tile[aria-pressed="true"] { z-index: 1; box-shadow: 0 0 0 2px var(--bg-surface), 0 0 0 5px var(--text) }
.os-booking .tile .corner { position: absolute; right: -9px; bottom: -9px; width: 20px; height: 20px; box-sizing: border-box; cursor: nwse-resize; background: var(--text); border: 4px solid var(--bg-surface); border-radius: 50%; touch-action: none }
.os-booking .legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12px; color: var(--text-muted) }
.os-booking .legend span::before { content: ''; display: inline-block; width: 10px; height: 10px; margin-inline-end: 6px; border-radius: 3px; background: var(--dot) }
.os-booking .clock { font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums }
.os-booking .clock[data-late] { color: #dc2626 }
.os-booking .areas { display: flex; flex-wrap: wrap; align-items: center; gap: 6px }
.os-booking .areas > button.area { min-height: 32px; padding: 5px 13px; font: inherit; color: var(--text); background: none; border: 1px solid var(--border-muted); border-radius: 99px; cursor: pointer }
.os-booking .areas > button.area[aria-pressed="true"] { font-weight: 600; border-color: var(--text) }
.os-booking .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px }
@media (max-width: 900px) {
  .os-booking .split { grid-template-columns: minmax(0, 1fr) }
  .os-booking .side { position: static }
  .os-booking .tile { font-size: 10px; border-radius: 6px }
  .os-booking .tile small { font-size: 9px }
}
@media (max-width: 700px) {
  .os-booking .roll { overflow-x: auto }
  .os-booking .roll > .floor { min-width: 620px }
  .os-booking .day { grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) }
  .os-booking .day > :first-child, .os-booking .day > :last-child { grid-column: 1 / -1 }
}
`
