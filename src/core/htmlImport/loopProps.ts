/**
 * `<instatic-loop>` attributes → `base.loop` props.
 */

import { CELL_FILTER_OPERATORS } from '@core/loops/cellFilter'
import { attr, integerAttr, normalizedAttr } from './attributes'

/**
 * A loop's `filters` bag: its table, plus the one condition on a row's own
 * cell that the Properties panel offers. An operator is matched whatever its
 * case; one the loop does not know is kept as written so the import can warn
 * about it instead of quietly listing something else.
 */
function mapLoopFilters(el: Element): Record<string, string> {
  const operator = attr(el, 'data-cell-operator').trim()
  const bag = {
    tableId: attr(el, 'data-table-id'),
    cellField: attr(el, 'data-cell-field').trim(),
    cellOperator: CELL_FILTER_OPERATORS.find((known) => known.toLowerCase() === operator.toLowerCase()) ?? operator,
    cellValue: attr(el, 'data-cell-value'),
  }
  return Object.fromEntries(Object.entries(bag).filter(([, value]) => value !== ''))
}

export function mapLoopProps(el: Element): Record<string, unknown> {
  const customTag = attr(el, 'data-custom-tag')
  const tag = attr(el, 'data-tag')
  const direction = normalizedAttr(el, 'data-direction')
  return {
    sourceId: attr(el, 'data-source-id'),
    filters: mapLoopFilters(el),
    orderBy: attr(el, 'data-order-by'),
    // No `data-direction`: the loop follows its source's default order.
    ...(direction === 'asc' || direction === 'desc' ? { direction } : {}),
    limit: integerAttr(el, 'data-limit', 10, 1),
    offset: integerAttr(el, 'data-offset', 0, 0),
    pagination: normalizedAttr(el, 'data-pagination') === 'infinite' ? 'infinite' : 'none',
    pageSize: integerAttr(el, 'data-page-size', 10, 1),
    ...(customTag ? { tag: 'custom', customTag } : tag ? { tag } : {}),
  }
}
