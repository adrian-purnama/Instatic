/**
 * What counts as a text. The server (reading HTML) and the visitor's browser
 * (reading the page) must agree on this, or a translation never matches.
 */

/** Elements whose content is not shown as text, or is the visitor's own. */
export const SKIPPED = /^(script|style|noscript|template|textarea|title|iframe)$/i

/** Attributes people read or hear. */
export const TEXT_ATTRIBUTES = ['alt', 'title', 'placeholder', 'aria-label'] as const

/** Buttons made with <input> show their value. */
export const BUTTON_INPUT = /^(submit|button|reset)$/i

export function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Leaves out prices, numbers, times, addresses of pages and email addresses. */
export function isTranslatable(text: string): boolean {
  if (!/\p{L}/u.test(text)) return false
  if (/^(?:Rp|IDR|USD|EUR|SGD|MYR)?\.?\s*[\d.,:%+\s–-]+$/i.test(text)) return false
  return !/^(?:https?:\/\/\S+|www\.\S+|[^\s@]+@[^\s@]+\.[^\s@]+)$/i.test(text)
}
