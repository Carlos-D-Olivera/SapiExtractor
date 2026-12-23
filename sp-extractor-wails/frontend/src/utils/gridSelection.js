// Pure selection and TSV formatting engine for tabular result grids.
// Models selections as ordered rectangular add/remove operations plus a live
// draft operation during pointer dragging so updates stay O(1) even on large sets.

export const EMPTY_SELECTION = Object.freeze({
  ops: Object.freeze([]),
  draftOp: null,
  anchor: null,
  focus: null,
})

export function createEmptySelection() {
  return {
    ops: [],
    draftOp: null,
    anchor: null,
    focus: null,
  }
}

export function cellText(v) {
  return v === null || v === undefined ? '' : String(v)
}

function clamp(n, min, max) {
  if (n < min) return min
  if (n > max) return max
  return n
}

function makeRectOp(r1, r2, c1, c2, op = 'add') {
  return {
    r1: Math.min(r1, r2),
    r2: Math.max(r1, r2),
    c1: Math.min(c1, c2),
    c2: Math.max(c1, c2),
    op,
  }
}

function rectContainsCell(rect, r, c) {
  return r >= rect.r1 && r <= rect.r2 && c >= rect.c1 && c <= rect.c2
}

function rectCoversRect(outer, inner) {
  return outer.r1 <= inner.r1 && outer.r2 >= inner.r2 && outer.c1 <= inner.c1 && outer.c2 >= inner.c2
}

function rectEquals(a, b) {
  if (!a || !b) return false
  return a.r1 === b.r1 && a.r2 === b.r2 && a.c1 === b.c1 && a.c2 === b.c2 && a.op === b.op
}

function getAllOps(selection) {
  if (!selection) return []
  const base = selection.ops || []
  if (!selection.draftOp) return base
  return base.length === 0 ? [selection.draftOp] : [...base, selection.draftOp]
}

function appendAndPruneOp(ops, nextOp) {
  const filtered = (ops || []).filter(prev => !rectCoversRect(nextOp, prev))
  const last = filtered[filtered.length - 1]
  if (!last || last.op !== nextOp.op || !rectCoversRect(last, nextOp)) {
    filtered.push(nextOp)
  }
  // Leading remove operations before any add operation have no effect.
  let firstAddIdx = 0
  while (firstAddIdx < filtered.length && filtered[firstAddIdx].op !== 'add') {
    firstAddIdx += 1
  }
  return firstAddIdx === 0 ? filtered : filtered.slice(firstAddIdx)
}

export function isCellSelected(selection, r, c) {
  if (!selection) return false
  if (selection.draftOp && rectContainsCell(selection.draftOp, r, c)) {
    return selection.draftOp.op === 'add'
  }
  const ops = selection.ops
  if (!ops || ops.length === 0) return false
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    if (rectContainsCell(ops[i], r, c)) {
      return ops[i].op === 'add'
    }
  }
  return false
}

export function getRowSelectionState(selection, r, colCount) {
  if (!selection || colCount <= 0) return 'none'
  const ops = getAllOps(selection)
  if (ops.length === 0) return 'none'

  if (ops.length === 1) {
    const op = ops[0]
    if (op.op !== 'add' || r < op.r1 || r > op.r2) return 'none'
    const c1 = Math.max(0, op.c1)
    const c2 = Math.min(colCount - 1, op.c2)
    if (c1 > c2) return 'none'
    return c1 === 0 && c2 === colCount - 1 ? 'full' : 'partial'
  }

  let anyAddCoversRow = false
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i].op === 'add' && r >= ops[i].r1 && r <= ops[i].r2) {
      anyAddCoversRow = true
      break
    }
  }
  if (!anyAddCoversRow) return 'none'

  let hasSelected = false
  let hasUnselected = false
  for (let c = 0; c < colCount; c += 1) {
    if (isCellSelected(selection, r, c)) {
      hasSelected = true
    } else {
      hasUnselected = true
    }
    if (hasSelected && hasUnselected) return 'partial'
  }
  return hasSelected ? 'full' : 'none'
}

export function isRowFullySelected(selection, r, colCount) {
  return getRowSelectionState(selection, r, colCount) === 'full'
}

export function isAllSelectedFast(selection, rowCount, colCount) {
  if (!selection || rowCount <= 0 || colCount <= 0) return false
  const ops = getAllOps(selection)
  if (ops.length !== 1) return false
  const op = ops[0]
  return op.op === 'add' && op.r1 <= 0 && op.r2 >= rowCount - 1 && op.c1 <= 0 && op.c2 >= colCount - 1
}

function getMergedAddRowIntervals(ops, rowCount) {
  const raw = []
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]
    if (op.op !== 'add') continue
    const r1 = Math.max(0, op.r1)
    const r2 = Math.min(rowCount - 1, op.r2)
    if (r1 <= r2) raw.push([r1, r2])
  }
  if (raw.length <= 1) return raw
  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged = [raw[0]]
  for (let i = 1; i < raw.length; i += 1) {
    const prev = merged[merged.length - 1]
    const cur = raw[i]
    if (cur[0] <= prev[1] + 1) {
      if (cur[1] > prev[1]) prev[1] = cur[1]
    } else {
      merged.push(cur)
    }
  }
  return merged
}

export function getColSelectionState(selection, c, rowCount) {
  if (!selection || rowCount <= 0) return 'none'
  const ops = getAllOps(selection)
  if (ops.length === 0) return 'none'

  if (ops.length === 1) {
    const op = ops[0]
    if (op.op !== 'add' || c < op.c1 || c > op.c2) return 'none'
    const r1 = Math.max(0, op.r1)
    const r2 = Math.min(rowCount - 1, op.r2)
    if (r1 > r2) return 'none'
    return r1 === 0 && r2 === rowCount - 1 ? 'full' : 'partial'
  }

  const colAddOps = []
  let minR = Infinity
  let maxR = -1
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]
    if (op.op === 'add' && c >= op.c1 && c <= op.c2) {
      const r1 = Math.max(0, op.r1)
      const r2 = Math.min(rowCount - 1, op.r2)
      if (r1 <= r2) {
        colAddOps.push(op)
        if (r1 < minR) minR = r1
        if (r2 > maxR) maxR = r2
      }
    }
  }
  if (colAddOps.length === 0) return 'none'

  let hasSelected = false
  let hasUnselected = minR > 0 || maxR < rowCount - 1

  // Probe boundary rows of add ops first for fast O(ops) partial detection.
  for (let i = 0; i < colAddOps.length; i += 1) {
    const r1 = Math.max(0, colAddOps[i].r1)
    const r2 = Math.min(rowCount - 1, colAddOps[i].r2)
    if (isCellSelected(selection, r1, c)) hasSelected = true
    else hasUnselected = true
    if (hasSelected && hasUnselected) return 'partial'
    if (r2 !== r1) {
      if (isCellSelected(selection, r2, c)) hasSelected = true
      else hasUnselected = true
      if (hasSelected && hasUnselected) return 'partial'
    }
  }

  const intervals = getMergedAddRowIntervals(colAddOps, rowCount)
  for (let iv = 0; iv < intervals.length; iv += 1) {
    const [r1, r2] = intervals[iv]
    if (iv > 0 && r1 > intervals[iv - 1][1] + 1) {
      hasUnselected = true
      if (hasSelected) return 'partial'
    }
    for (let r = r1; r <= r2; r += 1) {
      if (isCellSelected(selection, r, c)) hasSelected = true
      else hasUnselected = true
      if (hasSelected && hasUnselected) return 'partial'
    }
  }
  return hasSelected ? 'full' : 'none'
}

export function startCellPointerSelection(selection, r, c, { ctrlKey = false, shiftKey = false, rowCount, colCount }) {
  if (rowCount <= 0 || colCount <= 0) {
    return { selection: createEmptySelection(), drag: null }
  }
  const cr = clamp(r, 0, rowCount - 1)
  const cc = clamp(c, 0, colCount - 1)

  if (shiftKey && selection?.anchor) {
    const ar = clamp(selection.anchor.r, 0, rowCount - 1)
    const ac = clamp(selection.anchor.c, 0, colCount - 1)
    const baseOps = ctrlKey ? (selection.ops || []) : []
    const draftOp = makeRectOp(ar, cr, ac, cc, 'add')
    return {
      selection: {
        ops: baseOps,
        draftOp,
        anchor: { r: ar, c: ac },
        focus: { r: cr, c: cc },
      },
      drag: { kind: 'cell', startR: ar, startC: ac, op: 'add', initialR: cr, initialC: cc },
    }
  }

  if (ctrlKey) {
    const wasSelected = isCellSelected(selection, cr, cc)
    const op = wasSelected ? 'remove' : 'add'
    const baseOps = selection?.ops || []
    const draftOp = makeRectOp(cr, cr, cc, cc, op)
    return {
      selection: {
        ops: baseOps,
        draftOp,
        anchor: { r: cr, c: cc },
        focus: { r: cr, c: cc },
      },
      drag: { kind: 'cell', startR: cr, startC: cc, op, initialR: cr, initialC: cc },
    }
  }

  const draftOp = makeRectOp(cr, cr, cc, cc, 'add')
  return {
    selection: {
      ops: [],
      draftOp,
      anchor: { r: cr, c: cc },
      focus: { r: cr, c: cc },
    },
    drag: { kind: 'cell', startR: cr, startC: cc, op: 'add', initialR: cr, initialC: cc },
  }
}

export function startRowPointerSelection(selection, r, { ctrlKey = false, shiftKey = false, rowCount, colCount }) {
  if (rowCount <= 0 || colCount <= 0) {
    return { selection: createEmptySelection(), drag: null }
  }
  const cr = clamp(r, 0, rowCount - 1)
  const lastCol = colCount - 1

  if (shiftKey && selection?.anchor) {
    const ar = clamp(selection.anchor.r, 0, rowCount - 1)
    const baseOps = ctrlKey ? (selection.ops || []) : []
    const draftOp = makeRectOp(ar, cr, 0, lastCol, 'add')
    return {
      selection: {
        ops: baseOps,
        draftOp,
        anchor: { r: ar, c: 0 },
        focus: { r: cr, c: 0 },
      },
      drag: { kind: 'row', startR: ar, startC: 0, op: 'add', initialR: cr, initialC: 0 },
    }
  }

  if (ctrlKey) {
    const wasFull = isRowFullySelected(selection, cr, colCount)
    const op = wasFull ? 'remove' : 'add'
    const baseOps = selection?.ops || []
    const draftOp = makeRectOp(cr, cr, 0, lastCol, op)
    return {
      selection: {
        ops: baseOps,
        draftOp,
        anchor: { r: cr, c: 0 },
        focus: { r: cr, c: 0 },
      },
      drag: { kind: 'row', startR: cr, startC: 0, op, initialR: cr, initialC: 0 },
    }
  }

  const draftOp = makeRectOp(cr, cr, 0, lastCol, 'add')
  return {
    selection: {
      ops: [],
      draftOp,
      anchor: { r: cr, c: 0 },
      focus: { r: cr, c: 0 },
    },
    drag: { kind: 'row', startR: cr, startC: 0, op: 'add', initialR: cr, initialC: 0 },
  }
}

export function startColPointerSelection(selection, c, { ctrlKey = false, shiftKey = false, rowCount, colCount }) {
  if (rowCount <= 0 || colCount <= 0) {
    return { selection: createEmptySelection(), drag: null }
  }
  const cc = clamp(c, 0, colCount - 1)
  const lastRow = rowCount - 1

  if (shiftKey && selection?.anchor) {
    const ac = clamp(selection.anchor.c, 0, colCount - 1)
    const baseOps = ctrlKey ? (selection.ops || []) : []
    const draftOp = makeRectOp(0, lastRow, ac, cc, 'add')
    return {
      selection: {
        ops: baseOps,
        draftOp,
        anchor: { r: 0, c: ac },
        focus: { r: 0, c: cc },
      },
      drag: { kind: 'col', startR: 0, startC: ac, op: 'add', initialR: 0, initialC: cc },
    }
  }

  if (ctrlKey) {
    const wasFull = getColSelectionState(selection, cc, rowCount) === 'full'
    const op = wasFull ? 'remove' : 'add'
    const baseOps = selection?.ops || []
    const draftOp = makeRectOp(0, lastRow, cc, cc, op)
    return {
      selection: {
        ops: baseOps,
        draftOp,
        anchor: { r: 0, c: cc },
        focus: { r: 0, c: cc },
      },
      drag: { kind: 'col', startR: 0, startC: cc, op, initialR: 0, initialC: cc },
    }
  }

  const draftOp = makeRectOp(0, lastRow, cc, cc, 'add')
  return {
    selection: {
      ops: [],
      draftOp,
      anchor: { r: 0, c: cc },
      focus: { r: 0, c: cc },
    },
    drag: { kind: 'col', startR: 0, startC: cc, op: 'add', initialR: 0, initialC: cc },
  }
}

export function updateDragSelection(selection, drag, targetR, targetC, { rowCount, colCount }) {
  if (!selection || !drag || rowCount <= 0 || colCount <= 0) return selection

  if (drag.kind === 'cell') {
    const cr = clamp(targetR, 0, rowCount - 1)
    const cc = clamp(targetC, 0, colCount - 1)
    const nextDraft = makeRectOp(drag.startR, cr, drag.startC, cc, drag.op)
    if (rectEquals(selection.draftOp, nextDraft) && selection.focus?.r === cr && selection.focus?.c === cc) {
      return selection
    }
    return { ...selection, draftOp: nextDraft, focus: { r: cr, c: cc } }
  }

  if (drag.kind === 'row') {
    const cr = clamp(targetR, 0, rowCount - 1)
    const nextDraft = makeRectOp(drag.startR, cr, 0, colCount - 1, drag.op)
    const fc = selection.focus?.c ?? 0
    if (rectEquals(selection.draftOp, nextDraft) && selection.focus?.r === cr) {
      return selection
    }
    return { ...selection, draftOp: nextDraft, focus: { r: cr, c: fc } }
  }

  if (drag.kind === 'col') {
    const cc = clamp(targetC, 0, colCount - 1)
    const nextDraft = makeRectOp(0, rowCount - 1, drag.startC, cc, drag.op)
    const fr = selection.focus?.r ?? 0
    if (rectEquals(selection.draftOp, nextDraft) && selection.focus?.c === cc) {
      return selection
    }
    return { ...selection, draftOp: nextDraft, focus: { r: fr, c: cc } }
  }

  return selection
}

export function commitDragSelection(selection) {
  if (!selection || !selection.draftOp) return selection || createEmptySelection()
  const nextOps = appendAndPruneOp(selection.ops, selection.draftOp)
  if (nextOps.length === 0) return createEmptySelection()
  return {
    ...selection,
    ops: nextOps,
    draftOp: null,
  }
}

export function selectAllCells(rowCount, colCount) {
  if (rowCount <= 0 || colCount <= 0) return createEmptySelection()
  return {
    ops: [makeRectOp(0, rowCount - 1, 0, colCount - 1, 'add')],
    draftOp: null,
    anchor: { r: 0, c: 0 },
    focus: { r: 0, c: 0 },
  }
}

export function selectSingleCell(r, c, rowCount, colCount) {
  if (rowCount <= 0 || colCount <= 0) return createEmptySelection()
  const cr = clamp(r, 0, rowCount - 1)
  const cc = clamp(c, 0, colCount - 1)
  return {
    ops: [makeRectOp(cr, cr, cc, cc, 'add')],
    draftOp: null,
    anchor: { r: cr, c: cc },
    focus: { r: cr, c: cc },
  }
}

export function selectSingleRow(r, rowCount, colCount) {
  if (rowCount <= 0 || colCount <= 0) return createEmptySelection()
  const cr = clamp(r, 0, rowCount - 1)
  return {
    ops: [makeRectOp(cr, cr, 0, colCount - 1, 'add')],
    draftOp: null,
    anchor: { r: cr, c: 0 },
    focus: { r: cr, c: 0 },
  }
}

export function moveSelectionByArrow(selection, dr, dc, { shiftKey = false, rowCount, colCount }) {
  if (rowCount <= 0 || colCount <= 0) return createEmptySelection()
  const base = selection?.focus || selection?.anchor
  if (!base) {
    return selectSingleCell(0, 0, rowCount, colCount)
  }
  const nextR = clamp(base.r + dr, 0, rowCount - 1)
  const nextC = clamp(base.c + dc, 0, colCount - 1)
  if (shiftKey) {
    const anchor = selection?.anchor || base
    const ar = clamp(anchor.r, 0, rowCount - 1)
    const ac = clamp(anchor.c, 0, colCount - 1)
    return {
      ops: [makeRectOp(ar, nextR, ac, nextC, 'add')],
      draftOp: null,
      anchor: { r: ar, c: ac },
      focus: { r: nextR, c: nextC },
    }
  }
  return selectSingleCell(nextR, nextC, rowCount, colCount)
}

function getAddOpsBounds(ops, rowCount, colCount) {
  let minR = Infinity
  let maxR = -1
  let minC = Infinity
  let maxC = -1
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]
    if (op.op !== 'add') continue
    if (op.r1 < minR) minR = op.r1
    if (op.r2 > maxR) maxR = op.r2
    if (op.c1 < minC) minC = op.c1
    if (op.c2 > maxC) maxC = op.c2
  }
  if (minR === Infinity) return null
  minR = Math.max(0, minR)
  maxR = Math.min(rowCount - 1, maxR)
  minC = Math.max(0, minC)
  maxC = Math.min(colCount - 1, maxC)
  if (minR > maxR || minC > maxC) return null
  return { minR, maxR, minC, maxC }
}

export function getSelectionSummary(selection, rowCount, colCount) {
  const empty = {
    cellCount: 0,
    rowCount: 0,
    fullRowCount: 0,
    isSingleCell: false,
    singleCell: null,
  }
  if (!selection || rowCount <= 0 || colCount <= 0) return empty
  const ops = getAllOps(selection)
  if (ops.length === 0) return empty

  // O(1) fast path for a single rectangular selection
  if (ops.length === 1) {
    const op = ops[0]
    if (op.op !== 'add') return empty
    const r1 = Math.max(0, op.r1)
    const r2 = Math.min(rowCount - 1, op.r2)
    const c1 = Math.max(0, op.c1)
    const c2 = Math.min(colCount - 1, op.c2)
    if (r1 > r2 || c1 > c2) return empty
    const rSpan = r2 - r1 + 1
    const cSpan = c2 - c1 + 1
    const cellCount = rSpan * cSpan
    return {
      cellCount,
      rowCount: rSpan,
      fullRowCount: cSpan === colCount ? rSpan : 0,
      isSingleCell: cellCount === 1,
      singleCell: cellCount === 1 ? { r: r1, c: c1 } : null,
    }
  }

  const bounds = getAddOpsBounds(ops, rowCount, colCount)
  if (!bounds) return empty
  const rowIntervals = getMergedAddRowIntervals(ops, rowCount)

  let cellCount = 0
  let selectedRows = 0
  let fullRowCount = 0
  let firstCell = null

  for (let iv = 0; iv < rowIntervals.length; iv += 1) {
    const [r1, r2] = rowIntervals[iv]
    for (let r = r1; r <= r2; r += 1) {
      let rowSelectedCells = 0
      for (let c = bounds.minC; c <= bounds.maxC; c += 1) {
        if (isCellSelected(selection, r, c)) {
          rowSelectedCells += 1
          cellCount += 1
          if (!firstCell) firstCell = { r, c }
        }
      }
      if (rowSelectedCells > 0) {
        selectedRows += 1
        if (rowSelectedCells === colCount) fullRowCount += 1
      }
    }
  }

  return {
    cellCount,
    rowCount: selectedRows,
    fullRowCount,
    isSingleCell: cellCount === 1,
    singleCell: cellCount === 1 ? firstCell : null,
  }
}

export function getSelectedRowIndices(selection, rowCount, colCount) {
  if (!selection || rowCount <= 0 || colCount <= 0) return []
  const ops = getAllOps(selection)
  const bounds = getAddOpsBounds(ops, rowCount, colCount)
  if (!bounds) return []
  const rowIntervals = getMergedAddRowIntervals(ops, rowCount)

  const indices = []
  for (let iv = 0; iv < rowIntervals.length; iv += 1) {
    const [r1, r2] = rowIntervals[iv]
    for (let r = r1; r <= r2; r += 1) {
      for (let c = bounds.minC; c <= bounds.maxC; c += 1) {
        if (isCellSelected(selection, r, c)) {
          indices.push(r)
          break
        }
      }
    }
  }
  return indices
}

export function formatSelectionText(selection, columns, rows, { includeHeaders = false } = {}) {
  const rowCount = rows?.length || 0
  const colCount = columns?.length || 0
  if (!selection || rowCount === 0 || colCount === 0) return ''

  const ops = getAllOps(selection)
  const bounds = getAddOpsBounds(ops, rowCount, colCount)
  if (!bounds) return ''
  const rowIntervals = getMergedAddRowIntervals(ops, rowCount)

  const selectedRows = []
  const colSet = includeHeaders ? new Set() : null

  for (let iv = 0; iv < rowIntervals.length; iv += 1) {
    const [r1, r2] = rowIntervals[iv]
    for (let r = r1; r <= r2; r += 1) {
      const cols = []
      for (let c = bounds.minC; c <= bounds.maxC; c += 1) {
        if (isCellSelected(selection, r, c)) {
          cols.push(c)
          if (colSet) colSet.add(c)
        }
      }
      if (cols.length > 0) {
        selectedRows.push({ r, cols })
      }
    }
  }

  if (selectedRows.length === 0) return ''

  if (!includeHeaders) {
    // Compact per-row format: only selected cells in each row separated by tabs.
    return selectedRows
      .map(({ r, cols }) => cols.map(c => cellText(rows[r]?.[c])).join('\t'))
      .join('\n')
  }

  const sortedCols = Array.from(colSet).sort((a, b) => a - b)
  const headerLine = sortedCols.map(c => cellText(columns[c])).join('\t')
  const uniformCols = selectedRows.every(({ cols }) => cols.length === sortedCols.length)

  const bodyLines = uniformCols
    ? selectedRows.map(({ r, cols }) => cols.map(c => cellText(rows[r]?.[c])).join('\t'))
    : selectedRows.map(({ r }) =>
        sortedCols.map(c => (isCellSelected(selection, r, c) ? cellText(rows[r]?.[c]) : '')).join('\t')
      )

  return [headerLine, ...bodyLines].join('\n')
}

export function formatRowsText(rowIndices, columns, rows, { includeHeaders = false } = {}) {
  if (!rowIndices?.length || !rows?.length) return ''
  const uniqueSorted = Array.from(new Set(rowIndices))
    .filter(r => r >= 0 && r < rows.length)
    .sort((a, b) => a - b)
  if (uniqueSorted.length === 0) return ''

  const bodyLines = uniqueSorted.map(r => (rows[r] || []).map(cellText).join('\t'))
  if (!includeHeaders) return bodyLines.join('\n')
  return [(columns || []).map(cellText).join('\t'), ...bodyLines].join('\n')
}

export function formatColumnText(colIndex, columns, rows, { includeHeaders = false } = {}) {
  if (colIndex < 0 || !columns || colIndex >= columns.length) return ''
  const lines = (rows || []).map(row => cellText(row?.[colIndex]))
  if (includeHeaders) {
    return [cellText(columns[colIndex]), ...lines].join('\n')
  }
  return lines.join('\n')
}

export function formatAllText(columns, rows) {
  const header = (columns || []).map(cellText).join('\t')
  const body = (rows || []).map(row => (row || []).map(cellText).join('\t'))
  return [header, ...body].join('\n')
}

export function formatSelectionLabel(summary) {
  if (!summary || summary.cellCount === 0) return ''
  if (summary.isSingleCell) return '1 celda seleccionada'
  if (summary.fullRowCount > 0 && summary.fullRowCount === summary.rowCount) {
    return summary.fullRowCount === 1
      ? '1 fila seleccionada'
      : `${summary.fullRowCount} filas seleccionadas`
  }
  if (summary.rowCount > 1) {
    return `${summary.cellCount} celdas · ${summary.rowCount} filas`
  }
  return `${summary.cellCount} celdas seleccionadas`
}

export function formatCopiedFeedback(summary) {
  if (!summary || summary.cellCount === 0) return ''
  if (summary.isSingleCell) return 'Celda copiada'
  if (summary.fullRowCount > 0 && summary.fullRowCount === summary.rowCount) {
    return summary.fullRowCount === 1
      ? '1 fila copiada'
      : `${summary.fullRowCount} filas copiadas`
  }
  return `${summary.cellCount} celdas copiadas`
}
