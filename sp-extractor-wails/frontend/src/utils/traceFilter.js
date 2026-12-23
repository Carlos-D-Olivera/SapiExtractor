export const oneLine = (s) => (s || '').replace(/\s+/g, ' ').trim()

/**
 * Formats the text displayed in the "Consulta" column of the trace table.
 * Includes error code/message for error events and object/SP name for RPC events.
 */
export function formatTraceQueryDisplay(event) {
  if (!event) return ''
  const sql = oneLine(event.text)
  if (event.kind === 'error') {
    const errHeader = [
      event.errorNumber !== undefined && event.errorNumber !== null && event.errorNumber !== ''
        ? `#${event.errorNumber}`
        : '',
      oneLine(event.object),
    ].filter(Boolean).join(' ')
    if (errHeader && sql) return `${errHeader} — ${sql}`
    return errHeader || sql
  }
  const obj = oneLine(event.object)
  if (obj && sql) return `${obj} · ${sql}`
  return obj || sql
}

/**
 * Checks whether a captured trace event matches a case-insensitive query text filter.
 * Evaluates only query content (SQL text, object/SP name, and displayed Consulta text).
 */
export function matchesTraceQuery(event, queryText) {
  const rawQuery = (queryText || '').trim().toLowerCase()
  if (!rawQuery) return true
  const normalizedQuery = oneLine(queryText).toLowerCase()

  const rawText = (event?.text || '').toLowerCase()
  const rawObject = (event?.object || '').toLowerCase()
  const displayText = formatTraceQueryDisplay(event).toLowerCase()

  return rawText.includes(rawQuery)
    || rawObject.includes(rawQuery)
    || displayText.includes(normalizedQuery)
}

/**
 * Filters captured trace events for display without mutating the source array.
 */
export function filterTraceEvents(events, { queryText = '', onlyErrors = false } = {}) {
  return (events || []).filter((e) => {
    if (onlyErrors && e.kind !== 'error' && (e.result === 'OK' || e.result === '')) {
      return false
    }
    return matchesTraceQuery(e, queryText)
  })
}
