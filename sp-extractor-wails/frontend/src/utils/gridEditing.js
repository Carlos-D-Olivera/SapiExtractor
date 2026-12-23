// Pure state and SQLDbx-convention helpers for batch inline editing in result grids.
// Zero DOM/React dependencies so every rule is unit-tested with node --test.

export function createEmptyPendingEdits() {
  return {}
}

export function valuesEqual(a, b) {
  const na = a === undefined ? null : a
  const nb = b === undefined ? null : b
  if (na === null || nb === null) return na === nb
  return String(na) === String(nb)
}

/**
 * Parses text typed in a grid cell using SQLDbx conventions:
 * - Completely empty text ("") -> SQL NULL
 * - Two single quotes ("''")   -> empty string ("")
 * - Any other text             -> literal string value (no surrounding quotes needed)
 */
export function parseSqlDbxInput(rawText, colMeta = null) {
  const text = rawText === null || rawText === undefined ? '' : String(rawText)
  if (text === '') {
    return {
      value: null,
      isNull: true,
      notNullError: Boolean(colMeta && colMeta.nullable === false),
    }
  }
  if (text === "''") {
    return {
      value: '',
      isNull: false,
      notNullError: false,
    }
  }
  return {
    value: text,
    isNull: false,
    notNullError: false,
  }
}

/**
 * Formats an existing cell value for the inline editor so round-tripping
 * without edits preserves both NULL and empty string (''):
 * - null / undefined -> ""
 * - ""               -> "''"
 * - other            -> String(value)
 */
export function formatCellForEditor(value) {
  if (value === null || value === undefined) return ''
  if (value === '') return "''"
  return String(value)
}

export function hasPendingCell(pending, rowIdx, colIdx) {
  if (!pending) return false
  const rowEdits = pending[rowIdx]
  return Boolean(rowEdits && Object.prototype.hasOwnProperty.call(rowEdits, colIdx))
}

export function hasPendingRow(pending, rowIdx) {
  if (!pending) return false
  const rowEdits = pending[rowIdx]
  return Boolean(rowEdits && Object.keys(rowEdits).length > 0)
}

export function setPendingEdit(pending, rowIdx, colIdx, originalValue, nextValue) {
  const base = pending || {}
  const normalizedNext = nextValue === undefined ? null : nextValue

  if (valuesEqual(originalValue, normalizedNext)) {
    return revertPendingCell(base, rowIdx, colIdx)
  }

  const prevRow = base[rowIdx] || {}
  if (Object.prototype.hasOwnProperty.call(prevRow, colIdx) && valuesEqual(prevRow[colIdx], normalizedNext)) {
    return base
  }
  return {
    ...base,
    [rowIdx]: {
      ...prevRow,
      [colIdx]: normalizedNext,
    },
  }
}

export function revertPendingCell(pending, rowIdx, colIdx) {
  if (!hasPendingCell(pending, rowIdx, colIdx)) return pending || {}
  const nextRow = { ...pending[rowIdx] }
  delete nextRow[colIdx]
  const next = { ...pending }
  if (Object.keys(nextRow).length === 0) {
    delete next[rowIdx]
  } else {
    next[rowIdx] = nextRow
  }
  return next
}

export function revertPendingRow(pending, rowIdx) {
  if (!hasPendingRow(pending, rowIdx)) return pending || {}
  const next = { ...pending }
  delete next[rowIdx]
  return next
}

export function getEffectiveCellValue(rows, pending, rowIdx, colIdx) {
  if (hasPendingCell(pending, rowIdx, colIdx)) {
    return pending[rowIdx][colIdx]
  }
  const val = rows?.[rowIdx]?.[colIdx]
  return val === undefined ? null : val
}

export function buildEffectiveRows(rows, pending) {
  if (!rows || rows.length === 0) return rows || []
  if (!pending) return rows
  const dirtyRowKeys = Object.keys(pending)
  if (dirtyRowKeys.length === 0) return rows

  const out = rows.slice()
  for (const rKey of dirtyRowKeys) {
    const r = Number(rKey)
    const rowEdits = pending[rKey]
    if (!Number.isInteger(r) || r < 0 || r >= out.length || !rowEdits) continue
    const nextRow = out[r].slice()
    for (const [cKey, val] of Object.entries(rowEdits)) {
      const c = Number(cKey)
      if (Number.isInteger(c) && c >= 0 && c < nextRow.length) {
        nextRow[c] = val
      }
    }
    out[r] = nextRow
  }
  return out
}

export function getPendingSummary(pending) {
  if (!pending) return { cellCount: 0, rowCount: 0, rowIndices: [] }
  const rowIndices = []
  let cellCount = 0
  for (const [rKey, rowEdits] of Object.entries(pending)) {
    if (!rowEdits) continue
    const count = Object.keys(rowEdits).length
    if (count > 0) {
      rowIndices.push(Number(rKey))
      cellCount += count
    }
  }
  rowIndices.sort((a, b) => a - b)
  return {
    cellCount,
    rowCount: rowIndices.length,
    rowIndices,
  }
}

/**
 * Builds the Go gridedit.ApplyRequest payload from original rows (for WHERE keys)
 * and pending edits (for SET columns, mapped back to real sourceColumn names).
 */
export function buildApplyRequest(editMeta, originalRows, pending) {
  if (!editMeta?.editable) {
    throw new Error(editMeta?.reason || 'Esta consulta no admite edición directa.')
  }
  const keyCols = editMeta.keyColumns || []
  const keyIndices = editMeta.keyColumnIndices || []
  const cols = editMeta.columns || []
  if (keyCols.length === 0 || keyCols.length !== keyIndices.length) {
    throw new Error('No se pudo determinar la llave primaria o índice único de la tabla.')
  }

  const summary = getPendingSummary(pending)
  const rows = []
  for (const r of summary.rowIndices) {
    const origRow = originalRows?.[r]
    if (!origRow) continue
    const rowEdits = pending[r] || {}

    const keys = keyCols.map((colName, k) => {
      const idx = keyIndices[k]
      const v = origRow[idx]
      return { column: colName, value: v === undefined ? null : v }
    })

    const changes = Object.keys(rowEdits)
      .map(Number)
      .sort((a, b) => a - b)
      .map(c => {
        const cm = cols[c]
        if (!cm || !cm.sourceColumn) {
          throw new Error(`La columna en posición ${c + 1} no corresponde a una columna editable de la tabla.`)
        }
        const v = rowEdits[c]
        return { column: cm.sourceColumn, value: v === undefined ? null : v }
      })

    if (changes.length > 0) {
      rows.push({ rowIndex: r, keys, changes })
    }
  }

  return {
    schema: editMeta.schema || '',
    table: editMeta.table || '',
    rows,
    selectColumns: cols.map(c => c.sourceColumn || ''),
  }
}

/**
 * Applies committed edits (and optional DB-refreshed rows) onto a ResultSet immutably.
 */
export function applyCommittedUpdates(set, pending, refreshedRows = []) {
  if (!set || !Array.isArray(set.rows)) return set
  const refreshedMap = new Map()
  for (const rr of refreshedRows || []) {
    if (rr && Number.isInteger(rr.rowIndex) && Array.isArray(rr.values)) {
      refreshedMap.set(rr.rowIndex, rr.values)
    }
  }

  const summary = getPendingSummary(pending)
  const touched = new Set([...summary.rowIndices, ...refreshedMap.keys()])
  if (touched.size === 0) return set

  const editCols = set.editMeta?.columns || []
  const nextRows = set.rows.slice()

  for (const r of touched) {
    if (r < 0 || r >= nextRows.length) continue
    const nextRow = nextRows[r].slice()

    const rowEdits = pending?.[r]
    if (rowEdits) {
      for (const [cKey, val] of Object.entries(rowEdits)) {
        const c = Number(cKey)
        if (c >= 0 && c < nextRow.length) {
          nextRow[c] = val === undefined ? null : val
        }
      }
    }

    const refreshed = refreshedMap.get(r)
    if (refreshed) {
      for (let c = 0; c < nextRow.length && c < refreshed.length; c += 1) {
        // Only overwrite real table columns; keep expression columns untouched.
        if (editCols[c]?.sourceColumn) {
          nextRow[c] = refreshed[c] === undefined ? null : refreshed[c]
        }
      }
    }

    nextRows[r] = nextRow
  }

  return {
    ...set,
    rows: nextRows,
  }
}

export function formatCellValuePreview(val) {
  if (val === null || val === undefined) return 'NULL'
  if (val === '') return '(vacío)'
  const s = String(val)
  return s.length > 60 ? `${s.slice(0, 60)}…` : s
}

export function isMultilineOrLongValue(val) {
  if (typeof val !== 'string') return false
  return val.includes('\n') || val.includes('\r') || val.length > 120
}

export function isStringLikeColumnType(dataType) {
  if (!dataType) return true
  const base = String(dataType).toUpperCase().split('(')[0].trim()
  return (
    base.includes('CHAR') ||
    base.includes('TEXT') ||
    base.includes('CLOB') ||
    base === 'XML' ||
    base === 'JSON' ||
    base === 'JSONB' ||
    base === 'SYSNAME' ||
    base === 'NAME'
  )
}

export function findNextEditableCell(editMeta, rowCount, fromR, fromC, dir = 1) {
  const cols = editMeta?.columns || []
  const colCount = cols.length
  if (rowCount <= 0 || colCount <= 0) return null

  let r = fromR
  let c = fromC
  const total = rowCount * colCount
  for (let step = 0; step < total; step += 1) {
    c += dir
    if (c >= colCount) {
      c = 0
      r += 1
    } else if (c < 0) {
      c = colCount - 1
      r -= 1
    }
    if (r < 0 || r >= rowCount) return null
    if (cols[c]?.editable) {
      return { r, c }
    }
  }
  return null
}
