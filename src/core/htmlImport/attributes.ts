/**
 * Readers for the attributes of an element being imported. A missing attribute
 * reads as an empty string, so the mapping rules never deal with null.
 */

export function attr(el: Element, name: string): string {
  return el.getAttribute(name) ?? ''
}

export function normalizedAttr(el: Element, name: string): string {
  return attr(el, name).trim().toLowerCase()
}

/**
 * `{ [propName]: value }` when the attribute holds one of `allowed`
 * (case-insensitively), else `{}` so the module default applies.
 */
export function enumAttr<T extends string>(
  el: Element,
  attrName: string,
  propName: string,
  allowed: readonly T[],
): Record<string, T> {
  const value = normalizedAttr(el, attrName)
  return (allowed as readonly string[]).includes(value) ? { [propName]: value as T } : {}
}

export function numberAttr(el: Element, name: string, fallback: number = 0): number {
  const raw = attr(el, name).trim()
  if (!raw) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

export function integerAttr(el: Element, name: string, fallback: number, min: number): number {
  return Math.max(min, Math.floor(numberAttr(el, name, fallback)))
}
