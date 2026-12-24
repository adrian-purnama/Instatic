/** The admin's own design tokens, so the screen follows its light and dark theme. */
export const STYLES = `
.os-store { display: flex; flex-direction: column; gap: 20px; box-sizing: border-box; width: 100%; max-width: 1000px; margin: 0 auto; padding: 24px 24px 96px; color: var(--text); font-family: var(--font-sans); font-size: 14px }
.os-store header, .os-store .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px }
.os-store header { justify-content: space-between }
.os-store .bar > .grow { flex: 1 1 220px }
.os-store .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border-muted) }
.os-store .tabs button { padding: 10px 14px; font: inherit; font-weight: 600; color: var(--text-muted); background: none; border: 0; border-bottom: 2px solid transparent; cursor: pointer }
.os-store .tabs button:hover { color: var(--text) }
.os-store .tabs button[aria-selected="true"] { color: var(--text); border-color: var(--text) }
.os-store button:focus-visible, .os-store summary:focus-visible, .os-store a:focus-visible { outline: 2px solid var(--text); outline-offset: 2px }
.os-store .card { display: grid; gap: 16px; padding: 18px 20px; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.os-store .card h2 { margin: 0; font-size: 15px }
.os-store .card p, .os-store .note { margin: 0; line-height: 1.5; color: var(--text-muted) }
.os-store .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 20px }
.os-store .checks { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none }
.os-store .checks li { display: flex; align-items: center; gap: 10px; line-height: 1.45 }
.os-store .checks svg { flex: none }
.os-store .checks .go { margin-inline-start: auto }
.os-store .count { display: inline-block; min-width: 18px; margin-inline-start: 6px; padding: 1px 5px; font-size: 11px; line-height: 16px; text-align: center; color: var(--bg-surface); background: var(--text); border-radius: 99px }
.os-store h3 { margin: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere }
.os-store .head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px }
.os-store .head p { margin-top: 4px }
.os-store .head > button { flex: none }
.os-store .part { display: grid; gap: 12px; padding-top: 14px; border-top: 1px solid var(--border-muted) }
.os-store .part .head { align-items: center; min-height: 28px }
.os-store .part .bar { gap: 4px 12px }
.os-store .three { display: grid; grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr)); gap: 16px 20px }
.os-store .ticks { display: flex; flex-wrap: wrap; gap: 8px 24px }
.os-store .picks { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px 20px }
.os-store .form { display: grid; gap: 14px; padding: 14px; background: var(--bg-surface-2); border-radius: 10px }
.os-store .menu { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px }
.os-store .menu button { display: grid; align-content: start; gap: 3px; padding: 12px 14px; font: inherit; line-height: 1.4; text-align: start; color: var(--text); background: none; border: 1px solid var(--border-muted); border-radius: 10px; cursor: pointer }
.os-store .menu button:hover { background: var(--bg-surface-2); border-color: var(--border-strong) }
.os-store .menu b { font-weight: 600 }
.os-store .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto auto; align-items: end; gap: 10px 16px }
.os-store .detail > :nth-child(3) { margin-block-end: 7px }
.os-store .detail > button { margin-block-end: 2px }
.os-store .entries { display: grid; margin: 0; padding: 0; list-style: none }
.os-store .entries > li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 16px; padding: 10px 0 }
.os-store .entries > li + li { border-top: 1px solid var(--border-muted) }
.os-store .entries .form { flex: 1 }
.os-store .entries b { font-weight: 600; overflow-wrap: anywhere }
.os-store .acts { display: flex; align-items: center; gap: 4px }
.os-store .inside li .pill { margin-inline-start: 8px }
.os-store .rows { display: grid; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.os-store .rows > * + * { border-top: 1px solid var(--border-muted) }
.os-store details > summary { display: grid; align-items: center; gap: 4px 16px; padding: 14px 18px; list-style: none; cursor: pointer }
.os-store details > summary::-webkit-details-marker { display: none }
.os-store details > summary:hover { background: var(--bg-surface-2) }
.os-store .order > summary { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.6fr) auto auto }
.os-store .product > summary { grid-template-columns: minmax(0, 1fr) auto auto }
.os-store details.texts > summary { justify-content: start; grid-template-columns: auto auto; padding-inline: 0; font-weight: 600 }
.os-store details.texts > summary::before { content: '+'; width: 1ch }
.os-store details.texts[open] > summary::before { content: '−' }
.os-store summary b { font-weight: 600; overflow-wrap: anywhere }
.os-store small { display: block; font-size: 12px; font-weight: 400; color: var(--text-muted); overflow-wrap: anywhere }
.os-store .amount { font-variant-numeric: tabular-nums; text-align: end }
.os-store .pill { padding: 3px 9px; font-size: 12px; font-weight: 600; white-space: nowrap; border: 1px solid var(--border-strong); border-radius: 99px }
.os-store .pill[data-strong] { color: var(--bg-surface); background: var(--text); border-color: var(--text) }
.os-store .pill[data-quiet] { color: var(--text-muted) }
.os-store .inside { display: grid; gap: 14px; padding: 4px 18px 18px }
.os-store .inside ul { margin: 0; padding-inline-start: 18px; line-height: 1.6 }
.os-store .facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 16px; margin: 0 }
.os-store .facts > div { display: contents }
.os-store .facts dt { color: var(--text-muted) }
.os-store .facts dd { margin: 0; overflow-wrap: anywhere; white-space: pre-line }
.os-store .item { display: grid; grid-template-columns: 110px minmax(0, 1fr) auto; align-items: start; gap: 10px; padding: 12px; border: 1px solid var(--border-muted); border-radius: 10px }
.os-store .item .value { grid-column: 2 }
.os-store .item .move { display: flex; gap: 4px }
.os-store .link { display: inline-flex; align-items: center; min-height: 28px; font-weight: 600; color: var(--text) }
.os-store code { padding: 2px 6px; font: 12px var(--font-mono); background: var(--bg-surface-3); border-radius: 4px; overflow-wrap: anywhere; user-select: all }
.os-store footer { position: fixed; z-index: 5; right: 24px; bottom: 24px; display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 18px; background: var(--bg-surface-2); border: 1px solid var(--border-strong); border-radius: var(--panel-radius); box-shadow: 0 6px 24px rgb(0 0 0 / .25) }
@media (max-width: 700px) {
  .os-store { padding: 16px 16px 110px }
  .os-store .two, .os-store .three, .os-store .detail { grid-template-columns: minmax(0, 1fr) }
  .os-store .detail { justify-items: start }
  .os-store .tabs { gap: 0 }
  .os-store .tabs button { padding-inline: 10px }
  .os-store .detail > :nth-child(-n+2) { justify-self: stretch }
  .os-store .facts { grid-template-columns: minmax(0, 1fr); gap: 2px }
  .os-store .facts dd { margin-block-end: 8px }
  .os-store .order > summary { grid-template-columns: minmax(0, 1fr) auto }
  .os-store .order > summary > :nth-child(-n+2) { grid-column: 1 / -1 }
  .os-store .order .amount { text-align: start }
  .os-store .item { grid-template-columns: minmax(0, 1fr) }
  .os-store .item .value { grid-column: 1 }
}
`
