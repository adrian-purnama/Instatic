/** The admin's own design tokens, so the screen follows its light and dark theme. */
export const STYLES = `
.fa { display: flex; flex-direction: column; gap: 20px; box-sizing: border-box; width: 100%; max-width: 960px; margin: 0 auto; padding: 24px 24px 64px; color: var(--text); font-family: var(--font-sans); font-size: 14px }
.fa [hidden] { display: none !important }
.fa header, .fa .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px }
.fa header { justify-content: space-between }
.fa .tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border-muted) }
.fa .tabs button { padding: 10px 14px; font: inherit; font-weight: 600; color: var(--text-muted); background: none; border: 0; border-bottom: 2px solid transparent; cursor: pointer }
.fa .tabs button:hover { color: var(--text) }
.fa .tabs button[aria-selected="true"] { color: var(--text); border-color: var(--text) }
.fa button:focus-visible, .fa a:focus-visible { outline: 2px solid var(--text); outline-offset: 2px }
.fa .stack { display: grid; gap: 20px }
.fa .card { display: grid; gap: 16px; padding: 18px 20px; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.fa h2 { margin: 0; font-size: 15px }
.fa p { margin: 0; line-height: 1.5; color: var(--text-muted) }
.fa a { font-weight: 600; color: var(--text) }
.fa .rows { display: grid; margin: 0; padding: 0; list-style: none; background: var(--bg-surface); border: 1px solid var(--border-muted); border-radius: var(--panel-radius) }
.fa .rows > li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px 16px; padding: 14px 18px }
.fa .rows > li + li { border-top: 1px solid var(--border-muted) }
.fa .rows b { font-weight: 600; overflow-wrap: anywhere }
.fa .rows small { display: block; margin-top: 3px; line-height: 1.5; font-size: 12px; color: var(--text-muted); overflow-wrap: anywhere }
.fa .rows .problem { color: var(--text) }
.fa .pill { margin-inline-start: 8px; padding: 2px 8px; font-size: 12px; font-weight: 600; white-space: nowrap; border: 1px solid var(--border-strong); border-radius: 99px }
.fa .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 20px }
.fa .channel { display: grid; gap: 14px; padding-top: 16px; border-top: 1px solid var(--border-muted) }
.fa .fields { display: flex; flex-wrap: wrap; gap: 6px }
.fa .fields button { padding: 4px 10px; font: 12px var(--font-mono); color: var(--text); background: var(--bg-surface-2); border: 1px solid var(--border-muted); border-radius: 99px; cursor: pointer }
.fa .fields button:hover { border-color: var(--border-strong) }
.fa .fields button[data-extra] { font-family: var(--font-sans) }
.fa .fields, .fa .picked { margin-top: 8px }
.fa .picked { display: flex; flex-wrap: wrap; gap: 8px; padding: 0; margin-bottom: 0; list-style: none }
.fa .picked li { display: inline-flex; align-items: center; gap: 4px; padding: 4px 6px 4px 12px; font-weight: 600; background: var(--bg-surface-2); border: 1px solid var(--border-strong); border-radius: 99px }
.fa .picked button { width: 24px; height: 24px; font: 16px/1 var(--font-sans); color: var(--text-muted); background: none; border: 0; border-radius: 99px; cursor: pointer }
.fa .picked button:hover { color: var(--text) }
.fa .write { display: grid; align-content: start; gap: 14px }
.fa .example { display: grid; align-content: start; gap: 6px }
.fa .example > span { font-size: 12px; font-weight: 600; color: var(--text-muted) }
.fa .example > div { min-height: 96px; padding: 12px 14px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--bg-surface-2); border: 1px solid var(--border-muted); border-radius: 10px }
.fa .example strong { display: block; margin-bottom: 8px }
.fa .example u { display: inline-block; margin-top: 10px }
.fa ol { display: grid; gap: 14px; margin: 0; padding-inline-start: 20px; line-height: 1.5 }
.fa ol .bar { margin-top: 8px }
.fa .bar:has(> .grow) { align-items: flex-end }
.fa .grow { flex: 1 1 260px }
@media (max-width: 700px) {
  .fa { padding: 16px 16px 48px }
  .fa .two, .fa .rows > li { grid-template-columns: minmax(0, 1fr) }
}
`
