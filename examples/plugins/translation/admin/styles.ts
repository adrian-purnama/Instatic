/** The admin's own design tokens, so the screen follows its light and dark theme. */
export const STYLES = `
.fedier-tr { display: flex; flex-direction: column; gap: 20px; max-width: 1200px; margin: 0 auto; padding: 24px 24px 96px; color: var(--text); font-family: var(--font-sans) }
.fedier-tr header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px }
.fedier-tr .fields, .fedier-tr .filters { display: flex; flex-wrap: wrap; align-items: end; gap: 12px }
.fedier-tr .fields > *, .fedier-tr .filters > * { flex: 0 1 auto; min-width: 150px }
.fedier-tr .filters .search { flex: 1 1 220px }
.fedier-tr nav { display: flex; flex-wrap: wrap; align-items: center; gap: 8px }
.fedier-tr nav button { display: grid; gap: 2px; padding: 8px 14px; text-align: start; font: inherit; font-size: 13px; color: var(--text); background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--panel-radius); cursor: pointer }
.fedier-tr nav button:hover { border-color: var(--border-strong) }
.fedier-tr nav button[aria-current] { border-color: var(--text) }
.fedier-tr nav button:focus-visible, .fedier-tr textarea:focus-visible { outline: 2px solid var(--text); outline-offset: 1px }
.fedier-tr nav button span, .fedier-tr small { color: var(--text-muted); font-size: 12px }
.fedier-tr nav .add { min-width: 170px }
.fedier-tr .language, .fedier-tr .confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 12px }
.fedier-tr .language { gap: 12px 24px }
.fedier-tr .title { display: flex; align-items: center; gap: 12px }
.fedier-tr .space { flex: 1 }
.fedier-tr .settings { display: grid; padding: 4px 16px; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.fedier-tr .setting { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 12px 0; font-size: 13px }
.fedier-tr .setting + .setting { border-top: 1px solid var(--border-muted) }
.fedier-tr .setting > :first-child { font-weight: 600 }
.fedier-tr .setting > div { flex: 0 0 200px; width: 200px }
.fedier-tr .setting > [data-tone] { flex: 1 0 100% }
.fedier-tr .codes, .fedier-tr .check { display: flex; flex-wrap: wrap; align-items: center; gap: 8px }
.fedier-tr .info { position: relative; display: inline-flex; vertical-align: middle }
.fedier-tr .info button { display: grid; place-items: center; width: 28px; height: 28px; margin: -6px 0; padding: 0; color: var(--text-muted); background: none; border: 0; border-radius: 50%; cursor: pointer }
.fedier-tr .info button:hover, .fedier-tr .info button[aria-expanded="true"] { color: var(--text) }
.fedier-tr .info button:focus-visible { outline: 2px solid var(--text) }
.fedier-tr .bubble { position: absolute; z-index: 6; top: calc(100% + 8px); left: 0; box-sizing: border-box; width: min(300px, 80vw); padding: 12px 14px; font-size: 13px; font-weight: 400; line-height: 1.5; color: var(--text); background: var(--bg-surface-2); border: 1px solid var(--border-strong); border-radius: 10px; box-shadow: 0 6px 24px rgb(0 0 0 / .25) }
.fedier-tr .bubble[hidden] { display: none }
.fedier-tr .check .bubble { left: auto; right: 0 }
.fedier-tr .ai { display: flex; align-items: center; gap: 12px }
.fedier-tr .ai p { white-space: nowrap }
.fedier-tr progress { flex: 0 1 240px; accent-color: var(--text) }
.fedier-tr a { color: var(--text) }
.fedier-tr code { padding: 2px 6px; font: 12px var(--font-mono); color: var(--text); background: var(--bg-surface-3); border-radius: 4px; user-select: all }
.fedier-tr .rows { display: flex; flex-direction: column }
.fedier-tr .heads, .fedier-tr .row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; padding: 12px 0; border-bottom: 1px solid var(--border-muted) }
.fedier-tr .heads { font-size: 12px; font-weight: 600; color: var(--text-muted) }
.fedier-tr .rows > button { align-self: center; margin-top: 16px }
.fedier-tr .row p { margin: 0; font-size: 14px; line-height: 1.5; overflow-wrap: anywhere }
.fedier-tr .row small { display: block; margin-top: 4px; line-height: 1.4; overflow-wrap: anywhere }
.fedier-tr textarea { align-self: start; box-sizing: border-box; width: 100%; min-height: 38px; padding: 8px 10px; font: 14px/1.5 var(--font-sans); color: var(--text); background: var(--bg-surface); border: 1px solid var(--border); border-radius: 8px; resize: vertical }
.fedier-tr textarea::placeholder { color: var(--text-muted) }
.fedier-tr textarea[data-changed] { border-color: var(--text) }
.fedier-tr footer { position: fixed; z-index: 5; right: 24px; bottom: 24px; display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 18px; background: var(--bg-surface-2); border: 1px solid var(--border-strong); border-radius: var(--panel-radius); box-shadow: 0 6px 24px rgb(0 0 0 / .25) }
@media (max-width: 700px) {
  .fedier-tr { padding: 16px 16px 110px }
  .fedier-tr .heads { display: none }
  .fedier-tr .info { position: static }
  .fedier-tr .setting, .fedier-tr .ai, .fedier-tr .check { position: relative }
  .fedier-tr .bubble, .fedier-tr .check .bubble { left: 0; right: 0; width: auto; min-width: 220px }
  .fedier-tr .row { grid-template-columns: minmax(0, 1fr); gap: 8px }
  .fedier-tr textarea { font-size: 16px }
  .fedier-tr footer { left: 16px; right: 16px; bottom: 16px }
  .fedier-tr footer > :first-child { flex: 1 }
}
`
