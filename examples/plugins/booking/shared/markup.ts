/**
 * The standard pieces. An empty `<div data-booking></div>` on a page is filled
 * with these; an owner who wants their own design copies them from the README
 * and changes them. The script treats both the same.
 */
const box = (key: string, control: string) => `<label data-booking-box="${key}"><span data-booking-text="${key}"></span>${control}</label>`

export const BOOK_MARKUP = `
<p data-booking-when="test" data-booking-text="test" hidden></p>
<div data-booking-kinds hidden>
  <button type="button" data-booking-kind="time" data-booking-text="byTime"></button>
  <button type="button" data-booking-kind="night" data-booking-text="byNight"></button>
</div>
<div data-booking-fields>
  ${box('date', '<input type="date" name="date" data-booking-input="date">')}
  ${box('start', '<select name="start" data-booking-input="start"></select>')}
  ${box('length', '<select name="length" data-booking-input="length"></select>')}
  ${box('from', '<input type="date" name="from" data-booking-input="from">')}
  ${box('to', '<input type="date" name="to" data-booking-input="to">')}
  ${box('people', '<input type="number" name="people" min="1" data-booking-input="people">')}
</div>
<div data-booking-areas hidden><button type="button" data-booking-area></button></div>
<div data-booking-map role="group"></div>
<ul data-booking-legend><li data-booking-state="free" data-booking-text="free"></li><li data-booking-state="taken" data-booking-text="taken"></li><li data-booking-state="unfit" data-booking-text="unfit"></li></ul>
<div data-booking-choice hidden>
  <h3 data-booking-field="place"></h3>
  <p data-booking-field="about"></p>
  <p data-booking-field="seats"></p>
  <p data-booking-field="when"></p>
  <dl>
    <div><dt data-booking-text="total"></dt><dd data-booking-field="total"></dd></div>
    <div><dt data-booking-text="due"></dt><dd data-booking-field="due"></dd></div>
    <div><dt data-booking-text="rest"></dt><dd data-booking-field="rest"></dd></div>
  </dl>
</div>
<a data-booking-login data-booking-text="login" href="#" hidden></a>
<form data-booking-form>
  <div data-booking-fields>
    ${box('name', '<input name="name" autocomplete="name" maxlength="100" data-booking-input="name">')}
    ${box('email', '<input type="email" name="email" autocomplete="email" maxlength="200" data-booking-input="email">')}
    ${box('phone', '<input type="tel" name="phone" autocomplete="tel" maxlength="40" data-booking-input="phone">')}
    ${box('note', '<textarea name="note" rows="2" maxlength="500" data-booking-input="note"></textarea>')}
  </div>
  <button type="submit" data-booking-submit data-booking-text="book"></button>
</form>
<p role="status" data-booking-message hidden></p>
`

export const VIEW_MARKUP = `
<div data-booking-details hidden>
  <p data-booking-field="status"></p>
  <h2 data-booking-field="place"></h2>
  <p data-booking-field="when"></p>
  <p data-booking-timer hidden><span data-booking-field="timerLabel"></span> <b data-booking-field="timer"></b></p>
  <p data-booking-field="message"></p>
  <dl>
    <div><dt>#</dt><dd data-booking-field="ref"></dd></div>
    <div><dt data-booking-text="name"></dt><dd data-booking-field="name"></dd></div>
    <div><dt data-booking-text="people"></dt><dd data-booking-field="people"></dd></div>
    <div><dt data-booking-text="total"></dt><dd data-booking-field="total"></dd></div>
    <div><dt data-booking-text="due"></dt><dd data-booking-field="due"></dd></div>
    <div><dt data-booking-text="rest"></dt><dd data-booking-field="rest"></dd></div>
  </dl>
  <a data-booking-pay data-booking-text="pay" href="#" hidden></a>
  <button type="button" data-booking-cancel data-booking-text="cancel" hidden></button>
</div>
<p role="status" data-booking-message hidden></p>
`

export const MINE_MARKUP = `
<ul><li data-booking-row><a data-booking-open href="#"><b data-booking-field="place"></b> <span data-booking-field="when"></span> <span data-booking-field="status"></span></a></li></ul>
<p data-booking-when="none" data-booking-text="none" hidden></p>
`

/** Plain, and weaker than any rule of the site: \`:where\` counts for nothing. */
export const BOOKING_CSS = `
:where([data-booking],[data-booking-view],[data-booking-mine]){display:grid;gap:20px;--booking-free:#15803d;--booking-taken:#9ca3af;--booking-chosen:#b45309}
:where([data-booking],[data-booking-view],[data-booking-mine]) [hidden]{display:none!important}
:where([data-booking],[data-booking-view]) :where(p,h2,h3,dl,dd,ul){margin:0}
:where([data-booking-fields]){display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:14px}
:where([data-booking-box]){display:grid;gap:6px;align-content:start;font-size:.9em}
:where([data-booking-box="note"]){grid-column:1/-1}
:where([data-booking-input]){box-sizing:border-box;width:100%;min-height:46px;padding:9px 11px;font:inherit;font-size:16px;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 35%,transparent);border-radius:8px}
:where([data-booking-input] option){color:#111;background:#fff}
:where([data-booking-input][aria-invalid="true"]){border-color:#dc2626;outline:1px solid #dc2626}
:where([data-booking-form]){display:grid;gap:16px}
:where([data-booking-kinds],[data-booking-areas]){display:flex;flex-wrap:wrap;gap:8px}
:where([data-booking-kind],[data-booking-area],[data-booking-cancel]){min-height:44px;padding:8px 16px;font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 35%,transparent);border-radius:8px;cursor:pointer}
:where([data-booking-kind],[data-booking-area])[aria-pressed="true"]{border-color:currentColor;box-shadow:inset 0 0 0 1px currentColor;font-weight:600}
:where([data-booking-submit],[data-booking-pay]){justify-self:start;min-height:48px;padding:12px 24px;font:inherit;font-weight:600;color:#fff;text-decoration:none;background:var(--booking-chosen);border:0;border-radius:8px;cursor:pointer}
:where([data-booking-submit]:disabled){opacity:.6;cursor:default}
:where([data-booking-cancel]){justify-self:start}
:where([data-booking-map]){position:relative;width:100%;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:12px;background:color-mix(in srgb,currentColor 4%,transparent)}
:where([data-booking-place],[data-booking-mark]){position:absolute;box-sizing:border-box;display:grid;place-content:center;padding:2px;margin:0;overflow:hidden;font-family:inherit;font-size:clamp(11px,1.6vw,14px);font-weight:600;line-height:1.15;text-align:center;overflow-wrap:anywhere;border-radius:8px}
:where([data-booking-place]){color:#fff;background:var(--booking-free);border:0;cursor:pointer}
:where([data-booking-place][data-booking-round]){border-radius:50%}
:where([data-booking-mark]){color:inherit;opacity:.65;border:1px dashed currentColor;font-weight:400}
:where([data-booking-place][data-booking-state="taken"]){background:var(--booking-taken);cursor:not-allowed}
:where([data-booking-place][data-booking-state="unfit"]){color:inherit;background:transparent;border:1px solid var(--booking-taken);cursor:not-allowed}
:where([data-booking-place][aria-pressed="true"]){background:var(--booking-chosen);box-shadow:0 0 0 3px color-mix(in srgb,var(--booking-chosen) 40%,transparent)}
:where([data-booking-place]:focus-visible){outline:3px solid currentColor;outline-offset:2px}
:where([data-booking-legend]){display:flex;flex-wrap:wrap;gap:6px 18px;padding:0;list-style:none;font-size:.85em}
:where([data-booking-legend] li)::before{content:"";display:inline-block;width:.8em;height:.8em;margin-inline-end:.5em;border-radius:3px;background:var(--booking-free);vertical-align:-.05em}
:where([data-booking-legend] li[data-booking-state="taken"])::before{background:var(--booking-taken)}
:where([data-booking-legend] li[data-booking-state="unfit"])::before{background:transparent;box-shadow:inset 0 0 0 1px var(--booking-taken)}
:where([data-booking-choice],[data-booking-details]){display:grid;gap:8px;padding:18px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:12px}
:where([data-booking-details]){gap:14px}
:where([data-booking-choice],[data-booking-details]) :where(dl){display:grid;gap:6px}
:where([data-booking-choice],[data-booking-details]) :where(dl > div){display:flex;justify-content:space-between;gap:16px}
:where([data-booking-choice],[data-booking-details]) :where(dd){font-weight:600;text-align:end}
:where([data-booking-timer] b){font-size:1.5em;font-variant-numeric:tabular-nums}
:where([data-booking-mine]) :where(ul){display:grid;gap:10px;padding:0;margin:0;list-style:none}
:where([data-booking-open]){display:flex;flex-wrap:wrap;gap:4px 14px;padding:14px;color:inherit;text-decoration:none;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:10px}
`
