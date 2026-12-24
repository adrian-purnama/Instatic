/**
 * Runs on every public page: gets the visitor's language, puts the
 * translations in place of the base texts, and shows the language switcher.
 * Texts are only ever set as plain text, never as HTML.
 */
import { BUTTON_INPUT, normalize, SKIPPED, TEXT_ATTRIBUTES } from '../shared/text'

interface Answer {
  base: string
  lang: string
  side: 'left' | 'right' | 'off'
  /** The base language first. */
  languages: string[]
  texts: [string, string][]
}

const ENDPOINT = '/_instatic/plugins/fedier.translation/page'
const CHOICE = 'site-language'
const RIGHT_TO_LEFT = /^(ar|fa|he|ur)\b/
/** Search engines and link previews keep the base language, the only one they can index. */
const BOT = /bot\b|crawl|spider|slurp|bingpreview|mediapartners|facebookexternalhit|embedly|whatsapp|lighthouse/i

const page = document.documentElement
const ownLanguage = page.lang
const ownDirection = page.dir

/** The base text of everything that can change, and what we last showed for it. */
interface Shown { base: string; now: string }
const nodes = new WeakMap<Text, Shown>()
const attributes = new WeakMap<Element, Map<string, Shown>>()
let translations = new Map<string, string>()
let switcher: HTMLElement | null = null
let titleShown: Shown | undefined
let requests = 0
let current: Answer | null = null

function translated(base: string): string {
  const translation = translations.get(normalize(base))
  if (translation === undefined) return base
  return /^\s*/.exec(base)![0] + translation + /\s*$/.exec(base)![0]
}

/** A value the site's own script changed since we set it is a new base text. */
function next(shown: Shown | undefined, current: string): Shown {
  const base = shown && shown.now === current ? shown.base : current
  return { base, now: translated(base) }
}

function translateText(node: Text): void {
  const parent = node.parentElement
  if (!parent || SKIPPED.test(parent.nodeName) || !node.data.trim()) return
  const shown = next(nodes.get(node), node.data)
  nodes.set(node, shown)
  if (node.data === shown.now) return
  // Without a value of its own, an option sends its text: keep sending the base text.
  if (parent instanceof HTMLOptionElement && !parent.hasAttribute('value')) parent.value = parent.text
  node.data = shown.now
}

function translateAttributes(element: Element): void {
  const names: string[] = TEXT_ATTRIBUTES.filter((name) => element.hasAttribute(name))
  if (element instanceof HTMLInputElement && BUTTON_INPUT.test(element.type) && element.hasAttribute('value')) names.push('value')
  if (names.length === 0) return
  const known = attributes.get(element) ?? new Map<string, Shown>()
  attributes.set(element, known)
  for (const name of names) {
    const current = element.getAttribute(name)!
    const shown = next(known.get(name), current)
    known.set(name, shown)
    if (current !== shown.now) element.setAttribute(name, shown.now)
  }
}

function translateTree(root: Node): void {
  if (root === switcher) return
  if (root instanceof Text) return translateText(root)
  if (!(root instanceof Element)) return
  translateAttributes(root)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) translateText(node)
    else translateAttributes(node as Element)
  }
}

// Texts the site's own scripts show later, such as "Thank you" after a form.
const observer = new MutationObserver((changes) => {
  for (const change of changes) {
    if (change.type === 'characterData') translateTree(change.target)
    else if (change.type === 'attributes') translateAttributes(change.target as Element)
    else change.addedNodes.forEach(translateTree)
  }
})

function show(answer: Answer): void {
  current = answer
  translations = new Map(answer.texts)
  const changed = answer.lang !== answer.base
  page.lang = changed ? answer.lang : ownLanguage
  page.dir = changed ? (RIGHT_TO_LEFT.test(answer.lang) ? 'rtl' : 'ltr') : ownDirection
  titleShown = next(titleShown, document.title)
  if (document.title !== titleShown.now) document.title = titleShown.now
  translateTree(document.body)
  observer.disconnect()
  if (changed) {
    observer.observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...TEXT_ATTRIBUTES, 'value'],
    })
  }
  showSwitcher(answer)
}

/**
 * The site's own language links: any link to `#lang-en` changes to English, and
 * `#lang` to the next language. Undefined for other links, '' for the next one.
 */
function linkedLanguage(href: string | null): string | undefined {
  const match = /^#lang(?:-([a-z0-9-]+))?$/i.exec(href ?? '')
  return match ? (match[1] ?? '').toLowerCase() : undefined
}

/** Marks the current language, hides links to languages not offered. True when the page has one that works. */
function prepareLinks(answer: Answer): boolean {
  let usable = false
  for (const link of document.querySelectorAll<HTMLElement>('a[href^="#lang"]')) {
    const code = linkedLanguage(link.getAttribute('href'))
    if (code === undefined) continue
    const offered = answer.languages.length > 1 && (!code || answer.languages.some((item) => item.toLowerCase() === code))
    if (offered) link.style.removeProperty('display')
    else link.style.setProperty('display', 'none', 'important')
    if (code && code === answer.lang.toLowerCase()) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
    usable ||= offered
  }
  return usable
}

function change(code: string, focus = false): void {
  // Left in the address, it would undo a later choice on the next reload.
  if (linkedLanguage(location.hash) !== undefined) history.replaceState(history.state, '', location.pathname + location.search)
  remember(CHOICE, code, 'local')
  void load(code, focus)
}

document.addEventListener('click', (event) => {
  const link = event.target instanceof Element ? event.target.closest('a[href^="#lang"]') : null
  const code = linkedLanguage(link?.getAttribute('href') ?? null)
  if (code === undefined || !current) return
  event.preventDefault()
  const { languages, lang } = current
  const next = code
    ? languages.find((item) => item.toLowerCase() === code)
    : languages[(languages.indexOf(lang) + 1) % languages.length]
  if (next && next !== lang) change(next)
})

function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

function showSwitcher(answer: Answer): void {
  switcher?.remove()
  switcher = null
  // A site with its own language links does not need ours.
  if (prepareLinks(answer) || answer.side === 'off' || answer.languages.length < 2) return

  switcher = document.createElement('div')
  switcher.setAttribute('translate', 'no')
  // In a shadow root, so the site's styles and ours do not touch each other.
  const root = switcher.attachShadow({ mode: 'open' })
  const styles = new CSSStyleSheet()
  styles.replaceSync(`
    :host { all: initial; position: fixed; bottom: calc(16px + env(safe-area-inset-bottom)); ${answer.side}: 16px; z-index: 2147483000 }
    label { position: relative; display: flex; align-items: center; color: #1c1c1c; background: #fff; border: 1px solid rgb(0 0 0 / .16); border-radius: 22px; box-shadow: 0 2px 10px rgb(0 0 0 / .14) }
    label:hover { border-color: rgb(0 0 0 / .4) }
    label:focus-within { outline: 2px solid #1c1c1c; outline-offset: 2px }
    svg { position: absolute; left: 14px; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.6; pointer-events: none }
    select { appearance: none; box-sizing: border-box; height: 44px; margin: 0; padding: 0 16px 0 40px; border: 0; outline: 0; border-radius: 22px; background: none; color: inherit; font: 500 16px/1 system-ui, sans-serif; cursor: pointer }
    option { color: #1c1c1c; background: #fff }
    @media print { :host { display: none } }
  `)
  root.adoptedStyleSheets = [styles]
  const label = document.createElement('label')
  label.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18"/></svg>'
  const select = document.createElement('select')
  select.setAttribute('aria-label', 'Language')
  for (const code of answer.languages) {
    const option = new Option(languageName(code), code, false, code === answer.lang)
    option.lang = code
    select.append(option)
  }
  select.addEventListener('change', () => {
    change(select.value, true)
  })
  label.append(select)
  root.append(label)
  document.body.append(switcher)
}

/** Storage can be blocked; the page then works without it. */
function remember(key: string, value: string, where: 'local' | 'session'): void {
  try {
    window[`${where}Storage`].setItem(key, value)
  } catch { /* blocked */ }
}
function recall(key: string, where: 'local' | 'session'): string | null {
  try {
    return window[`${where}Storage`].getItem(key)
  } catch {
    return null
  }
}

async function load(chosen: string | null, focus = false): Promise<void> {
  const request = ++requests
  const path = location.pathname.replace(/(.)\/+$/, '$1')
  const saved = `site-language ${path} ${chosen ?? ''}`
  // What this page showed last time, at once; then what is true now.
  const before = recall(saved, 'session')
  if (before) {
    try {
      show(JSON.parse(before) as Answer)
    } catch { /* not ours */ }
  }
  const query = new URLSearchParams({ path, browser: navigator.languages.join(',') })
  if (chosen) query.set('chosen', chosen)
  try {
    const response = await fetch(`${ENDPOINT}?${query}`)
    if (!response.ok) return
    const text = await response.text()
    if (request !== requests) return
    if (text !== before) {
      show(JSON.parse(text) as Answer)
      remember(saved, text, 'session')
    }
    if (focus) switcher?.shadowRoot?.querySelector('select')?.focus()
  } catch {
    // Offline or refused: the page stays as it is.
  }
}

if (!BOT.test(navigator.userAgent)) {
  // An address ending in #lang-en opens the page in English.
  const asked = linkedLanguage(location.hash)
  if (asked) change(asked)
  else void load(recall(CHOICE, 'local'))
}
