import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createEmptySelection,
  cellText,
  isCellSelected,
  isAllSelectedFast,
  getRowSelectionState,
  getColSelectionState,
  startCellPointerSelection,
  startRowPointerSelection,
  startColPointerSelection,
  updateDragSelection,
  commitDragSelection,
  selectAllCells,
  moveSelectionByArrow,
  getSelectionSummary,
  getSelectedRowIndices,
  formatSelectionText,
  formatRowsText,
  formatColumnText,
  formatAllText,
  formatSelectionLabel,
  formatCopiedFeedback,
} from '../src/utils/gridSelection.js'
import { UI_THEMES } from '../src/utils/uiThemes.js'

const COLUMNS = ['id', 'nombre', 'rol', 'activo']
const ROWS = [
  ['1', 'Ana', 'Admin', 'true'],
  ['2', 'Bruno', 'Editor', 'false'],
  ['3', 'Carla', null, 'true'],
  ['4', 'Diego', '', 'true'],
]
const DIMS = { rowCount: ROWS.length, colCount: COLUMNS.length }

test('single cell click selects one cell and replaces previous selection', () => {
  let { selection } = startCellPointerSelection(createEmptySelection(), 1, 2, DIMS)
  selection = commitDragSelection(selection)
  assert.equal(isCellSelected(selection, 1, 2), true)
  assert.equal(isCellSelected(selection, 0, 0), false)
  assert.equal(formatSelectionText(selection, COLUMNS, ROWS), 'Editor')

  ;({ selection } = startCellPointerSelection(selection, 2, 1, DIMS))
  selection = commitDragSelection(selection)
  assert.equal(isCellSelected(selection, 1, 2), false)
  assert.equal(isCellSelected(selection, 2, 1), true)
  assert.equal(formatSelectionText(selection, COLUMNS, ROWS), 'Carla')
})

test('click and drag across cells selects rectangular range in any direction without trails', () => {
  // Drag downwards and rightwards from (0, 1) to (2, 3), then shrink back to (1, 2)
  let { selection, drag } = startCellPointerSelection(createEmptySelection(), 0, 1, DIMS)
  selection = updateDragSelection(selection, drag, 2, 3, DIMS)
  assert.equal(isCellSelected(selection, 2, 3), true)
  selection = updateDragSelection(selection, drag, 1, 2, DIMS)
  selection = commitDragSelection(selection)

  // (2, 3) must NOT remain selected after shrinking the drag
  assert.equal(isCellSelected(selection, 2, 3), false)
  assert.equal(isCellSelected(selection, 0, 1), true)
  assert.equal(isCellSelected(selection, 0, 2), true)
  assert.equal(isCellSelected(selection, 1, 1), true)
  assert.equal(isCellSelected(selection, 1, 2), true)
  assert.equal(formatSelectionText(selection, COLUMNS, ROWS), 'Ana\tAdmin\nBruno\tEditor')
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS, { includeHeaders: true }),
    'nombre\trol\nAna\tAdmin\nBruno\tEditor'
  )

  // Reverse drag: bottom-right (3, 3) to top-left (2, 1)
  ;({ selection, drag } = startCellPointerSelection(createEmptySelection(), 3, 3, DIMS))
  selection = updateDragSelection(selection, drag, 2, 1, DIMS)
  selection = commitDragSelection(selection)
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS),
    'Carla\t\ttrue\nDiego\t\ttrue'
  )
})

test('row header # click and drag selects single and multiple full rows', () => {
  // Single row click on # row 1
  let { selection, drag } = startRowPointerSelection(createEmptySelection(), 1, DIMS)
  selection = commitDragSelection(selection)
  assert.equal(getRowSelectionState(selection, 1, DIMS.colCount), 'full')
  assert.equal(getRowSelectionState(selection, 0, DIMS.colCount), 'none')
  assert.equal(formatSelectionText(selection, COLUMNS, ROWS), '2\tBruno\tEditor\tfalse')

  // Drag from # row 1 to # row 3
  ;({ selection, drag } = startRowPointerSelection(createEmptySelection(), 1, DIMS))
  selection = updateDragSelection(selection, drag, 3, 0, DIMS)
  selection = commitDragSelection(selection)

  const summary = getSelectionSummary(selection, DIMS.rowCount, DIMS.colCount)
  assert.equal(summary.fullRowCount, 3)
  assert.equal(summary.rowCount, 3)
  assert.equal(summary.cellCount, 12)
  assert.equal(formatSelectionLabel(summary), '3 filas seleccionadas')
  assert.equal(formatCopiedFeedback(summary), '3 filas copiadas')
  assert.deepEqual(getSelectedRowIndices(selection, DIMS.rowCount, DIMS.colCount), [1, 2, 3])
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS),
    '2\tBruno\tEditor\tfalse\n3\tCarla\t\ttrue\n4\tDiego\t\ttrue'
  )
})

test('Ctrl+Click toggles individual cells and copies non-contiguous cells in compact per-row order', () => {
  // Select (3, 3) first, then Ctrl+Click (0, 0), then Ctrl+Click (1, 2), then Ctrl+Click (0, 2)
  let { selection } = startCellPointerSelection(createEmptySelection(), 3, 3, DIMS)
  selection = commitDragSelection(selection)

  ;({ selection } = startCellPointerSelection(selection, 0, 0, { ...DIMS, ctrlKey: true }))
  selection = commitDragSelection(selection)
  ;({ selection } = startCellPointerSelection(selection, 1, 2, { ...DIMS, ctrlKey: true }))
  selection = commitDragSelection(selection)
  ;({ selection } = startCellPointerSelection(selection, 0, 2, { ...DIMS, ctrlKey: true }))
  selection = commitDragSelection(selection)

  // Compact per-row copy (Ctrl+C): sorted top-to-bottom, left-to-right regardless of click order
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS, { includeHeaders: false }),
    '1\tAdmin\nEditor\ntrue'
  )

  // Copy with headers aligns values under the union of selected column headers [id, rol, activo]
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS, { includeHeaders: true }),
    'id\trol\tactivo\n1\tAdmin\t\n\tEditor\t\n\t\ttrue'
  )

  // Ctrl+Click an already selected cell (1, 2) removes it
  ;({ selection } = startCellPointerSelection(selection, 1, 2, { ...DIMS, ctrlKey: true }))
  selection = commitDragSelection(selection)
  assert.equal(isCellSelected(selection, 1, 2), false)
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS),
    '1\tAdmin\ntrue'
  )
})

test('Ctrl+Click on # toggles full rows and Ctrl+Drag adds or removes ranges', () => {
  // Select row 3, then Ctrl+Click row 0 -> rows 0 and 3 selected
  let { selection, drag } = startRowPointerSelection(createEmptySelection(), 3, DIMS)
  selection = commitDragSelection(selection)
  ;({ selection } = startRowPointerSelection(selection, 0, { ...DIMS, ctrlKey: true }))
  selection = commitDragSelection(selection)

  assert.equal(getRowSelectionState(selection, 0, DIMS.colCount), 'full')
  assert.equal(getRowSelectionState(selection, 1, DIMS.colCount), 'none')
  assert.equal(getRowSelectionState(selection, 3, DIMS.colCount), 'full')
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS),
    '1\tAna\tAdmin\ttrue\n4\tDiego\t\ttrue'
  )

  // Ctrl+Drag across (0, 1)..(0, 2) starts on a selected cell so it subtracts those 2 cells from row 0
  ;({ selection, drag } = startCellPointerSelection(selection, 0, 1, { ...DIMS, ctrlKey: true }))
  selection = updateDragSelection(selection, drag, 0, 2, DIMS)
  selection = commitDragSelection(selection)

  assert.equal(getRowSelectionState(selection, 0, DIMS.colCount), 'partial')
  assert.equal(isCellSelected(selection, 0, 0), true)
  assert.equal(isCellSelected(selection, 0, 1), false)
  assert.equal(isCellSelected(selection, 0, 2), false)
  assert.equal(isCellSelected(selection, 0, 3), true)
  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS),
    '1\ttrue\n4\tDiego\t\ttrue'
  )

  // Ctrl+Click row 3 toggles row 3 off
  ;({ selection } = startRowPointerSelection(selection, 3, { ...DIMS, ctrlKey: true }))
  selection = commitDragSelection(selection)
  assert.equal(getRowSelectionState(selection, 3, DIMS.colCount), 'none')
})

test('deselecting the last selected cell leaves an empty selection', () => {
  let { selection } = startCellPointerSelection(createEmptySelection(), 1, 1, DIMS)
  selection = commitDragSelection(selection)
  ;({ selection } = startCellPointerSelection(selection, 1, 1, { ...DIMS, ctrlKey: true }))
  selection = commitDragSelection(selection)

  const summary = getSelectionSummary(selection, DIMS.rowCount, DIMS.colCount)
  assert.equal(summary.cellCount, 0)
  assert.equal(formatSelectionText(selection, COLUMNS, ROWS), '')
})

test('Shift+Click extends cell and row ranges from anchor', () => {
  let { selection } = startCellPointerSelection(createEmptySelection(), 0, 0, DIMS)
  selection = commitDragSelection(selection)
  ;({ selection } = startCellPointerSelection(selection, 2, 1, { ...DIMS, shiftKey: true }))
  selection = commitDragSelection(selection)

  assert.equal(
    formatSelectionText(selection, COLUMNS, ROWS),
    '1\tAna\n2\tBruno\n3\tCarla'
  )

  // Shift+Click on row header extends full rows from anchor.r (0) to row 2
  ;({ selection } = startRowPointerSelection(selection, 2, { ...DIMS, shiftKey: true }))
  selection = commitDragSelection(selection)
  assert.equal(getSelectionSummary(selection, DIMS.rowCount, DIMS.colCount).fullRowCount, 3)
})

test('column selection, selectAllCells, and arrow key navigation work within bounds', () => {
  let { selection } = startColPointerSelection(createEmptySelection(), 1, DIMS)
  selection = commitDragSelection(selection)
  assert.equal(getColSelectionState(selection, 1, DIMS.rowCount), 'full')
  assert.equal(formatSelectionText(selection, COLUMNS, ROWS), 'Ana\nBruno\nCarla\nDiego')

  const all = selectAllCells(DIMS.rowCount, DIMS.colCount)
  assert.equal(getSelectionSummary(all, DIMS.rowCount, DIMS.colCount).cellCount, 16)
  assert.equal(
    formatSelectionText(all, COLUMNS, ROWS, { includeHeaders: true }),
    formatAllText(COLUMNS, ROWS)
  )

  // Arrow navigation starts at (0, 0) when empty, moves and clamps
  let nav = moveSelectionByArrow(createEmptySelection(), 1, 0, DIMS)
  assert.deepEqual(nav.focus, { r: 0, c: 0 })
  nav = moveSelectionByArrow(nav, 1, 2, DIMS)
  assert.deepEqual(nav.focus, { r: 1, c: 2 })
  nav = moveSelectionByArrow(nav, 1, 1, { ...DIMS, shiftKey: true })
  assert.equal(isCellSelected(nav, 1, 2), true)
  assert.equal(isCellSelected(nav, 2, 3), true)
  assert.equal(getSelectionSummary(nav, DIMS.rowCount, DIMS.colCount).cellCount, 4)
})

test('helper formatters handle rows, columns, and null/empty values accurately', () => {
  assert.equal(cellText(null), '')
  assert.equal(cellText(undefined), '')
  assert.equal(cellText(0), '0')
  assert.equal(formatRowsText([2, 0], COLUMNS, ROWS), '1\tAna\tAdmin\ttrue\n3\tCarla\t\ttrue')
  assert.equal(formatColumnText(2, COLUMNS, ROWS, { includeHeaders: true }), 'rol\nAdmin\nEditor\n\n')
})

test('every UI theme defines dedicated cell and header selection CSS variables', () => {
  const requiredVars = [
    '--grid-cell-selected-bg',
    '--grid-cell-selected-border',
    '--grid-cell-active-bg',
    '--grid-cell-active-border',
    '--grid-header-selected-bg',
    '--grid-header-selected-text',
  ]
  assert.ok(UI_THEMES.length >= 8)
  const uniqueBorders = new Set()
  const uniqueBgs = new Set()
  for (const theme of UI_THEMES) {
    for (const varName of requiredVars) {
      assert.ok(
        typeof theme.vars[varName] === 'string' && theme.vars[varName].trim().length > 0,
        `${theme.id} should define ${varName}`
      )
    }
    uniqueBorders.add(theme.vars['--grid-cell-selected-border'])
    uniqueBgs.add(theme.vars['--grid-cell-selected-bg'])
  }
  assert.ok(uniqueBorders.size >= 5, 'themes should have distinct selection border colors')
  assert.ok(uniqueBgs.size >= 6, 'themes should have distinct selection background colors')
})

test('handles 10,000-row datasets efficiently for Ctrl+Click, select-all, and column states', () => {
  const bigCols = Array.from({ length: 12 }, (_, i) => `col_${i}`)
  const bigRows = Array.from({ length: 10000 }, (_, r) => bigCols.map((_, c) => `${r}_${c}`))
  const bigDims = { rowCount: bigRows.length, colCount: bigCols.length }

  const t0 = performance.now()
  const all = selectAllCells(bigDims.rowCount, bigDims.colCount)
  assert.equal(isAllSelectedFast(all, bigDims.rowCount, bigDims.colCount), true)
  assert.equal(getSelectionSummary(all, bigDims.rowCount, bigDims.colCount).cellCount, 120000)

  // Ctrl+Click first and last rows (far apart) should only inspect merged intervals, not all 10,000 rows
  let { selection } = startCellPointerSelection(createEmptySelection(), 0, 1, bigDims)
  selection = commitDragSelection(selection)
  ;({ selection } = startCellPointerSelection(selection, 9999, 10, { ...bigDims, ctrlKey: true }))
  selection = commitDragSelection(selection)

  assert.equal(isAllSelectedFast(selection, bigDims.rowCount, bigDims.colCount), false)
  assert.equal(getColSelectionState(selection, 1, bigDims.rowCount), 'partial')
  assert.equal(getColSelectionState(selection, 10, bigDims.rowCount), 'partial')
  assert.equal(getColSelectionState(selection, 5, bigDims.rowCount), 'none')
  assert.equal(getSelectionSummary(selection, bigDims.rowCount, bigDims.colCount).cellCount, 2)
  assert.equal(formatSelectionText(selection, bigCols, bigRows), '0_1\n9999_10')
  const elapsedMs = performance.now() - t0
  assert.ok(elapsedMs < 200, `expected < 200ms for 10,000-row operations, got ${elapsedMs.toFixed(2)}ms`)
})
