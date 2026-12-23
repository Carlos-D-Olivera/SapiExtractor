import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useImperativeHandle,
  useId,
  forwardRef,
  memo,
} from 'react'
import { createPortal } from 'react-dom'
import { KeyRound, Lock } from 'lucide-react'
import clsx from 'clsx'
import { detectType } from '../utils/structured'
import { writeClipboardText } from '../utils/editorClipboard'
import {
  parseSqlDbxInput,
  formatCellForEditor,
  hasPendingCell,
  hasPendingRow,
  getEffectiveCellValue,
  buildEffectiveRows,
  formatCellValuePreview,
  isMultilineOrLongValue,
  isStringLikeColumnType,
  findNextEditableCell,
} from '../utils/gridEditing'
import {
  cellText,
  createEmptySelection,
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
  selectSingleCell,
  selectSingleRow,
  moveSelectionByArrow,
  getSelectionSummary,
  getSelectedRowIndices,
  formatSelectionText,
  formatRowsText,
  formatColumnText,
  formatAllText,
  formatCopiedFeedback,
} from '../utils/gridSelection'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

// A JSON / XML cell shows only its beginning on one line; the whole value opens in the viewer.
const SUMMARY_CHARS = 100
function summarize(value) {
  const oneLine = value.slice(0, SUMMARY_CHARS * 2).replace(/\s+/g, ' ').trim()
  return oneLine.length > SUMMARY_CHARS || value.length > SUMMARY_CHARS * 2 ? `${oneLine.slice(0, SUMMARY_CHARS)}…` : oneLine
}

// Plain values are cut to a fixed width so one long value (a hex signature, a text blob)
// does not widen its whole column; the full value stays in the tooltip and is what gets copied.
const MAX_CELL_CHARS = 60
const TOOLTIP_CHARS = 600
function clip(value) {
  return value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value
}

const VIRTUALIZE_THRESHOLD = 120
const OVERSCAN_ROWS = 18
const RECALC_MARGIN_ROWS = 6
const EDGE_SCROLL_ZONE = 26
const MAX_SCROLL_STEP = 18
const MENU_EST_WIDTH = 240
const MENU_EST_HEIGHT = 270
const MAX_WIDTH_SCAN_ROWS = 4000

const EMPTY_ARRAY = Object.freeze([])

const EMPTY_SUMMARY = Object.freeze({
  cellCount: 0,
  rowCount: 0,
  fullRowCount: 0,
  isSingleCell: false,
  singleCell: null,
})

function estimateColumnMinCh(columns, rows, clipValues) {
  const colCount = columns.length
  const rowCount = rows.length
  const maxLens = columns.map(c => Math.min(36, Math.max(4, String(c ?? '').length)))
  if (rowCount === 0 || colCount === 0) return maxLens.map(n => n + 3)

  const stride = rowCount > MAX_WIDTH_SCAN_ROWS ? Math.ceil(rowCount / MAX_WIDTH_SCAN_ROWS) : 1
  const cap = clipValues ? 36 : 42

  for (let r = 0; r < rowCount; r += stride) {
    const row = rows[r]
    if (!row) continue
    for (let c = 0; c < colCount; c += 1) {
      const val = row[c]
      if (val === null || val === undefined) {
        if (maxLens[c] < 4) maxLens[c] = 4
      } else {
        const len = Math.min(cap, String(val).length)
        if (len > maxLens[c]) maxLens[c] = len
      }
    }
  }
  return maxLens.map(n => n + 3)
}

// Purely static / virtual-windowed table body. Selection classes are patched directly
// onto the DOM so clicking, dragging and Ctrl+Clicking trigger ZERO React re-renders.
const ResultTableContent = memo(function ResultTableContent({
  columns,
  rows,
  types,
  fontSize,
  clipValues,
  hasOpenCell,
  editMode,
  editMeta,
  pendingEdits,
  errorRow,
  editingCell,
  onEditingValueChange,
  onEditingCommit,
  onEditingCancel,
  tableClassName,
  headerCellClassName,
  cellPaddingClassName,
  rowNumberWidthClass,
  emptyText,
  emptyClassName,
  rowStripeClass,
  evenRowClass,
  isVirtualized,
  startRow,
  endRow,
  rowHeight,
  colMinCh,
  tableElRef,
  onTablePointerDown,
  onTablePointerMove,
  onTableClick,
  onTableDoubleClick,
  onTableContextMenu,
}) {
  const rowCount = rows.length
  const colCount = columns.length
  const topPad = isVirtualized && startRow > 0 ? startRow * rowHeight : 0
  const bottomPad = isVirtualized && endRow < rowCount ? (rowCount - endRow) * rowHeight : 0
  const editCols = editMode ? (editMeta?.columns || EMPTY_ARRAY) : EMPTY_ARRAY

  const renderedRows = []
  const sliceStart = isVirtualized ? startRow : 0
  const sliceEnd = isVirtualized ? endRow : rowCount

  for (let r = sliceStart; r < sliceEnd; r += 1) {
    const row = rows[r]
    const rowDirty = editMode && hasPendingRow(pendingEdits, r)
    const rowHasError = editMode && errorRow === r
    renderedRows.push(
      <tr
        key={r}
        data-grid-row={r}
        className={clsx(
          r % 2 === 0 ? evenRowClass : rowStripeClass,
          'hover:bg-surface-700/30',
          rowHasError && 'result-grid-row-error'
        )}
      >
        <td
          data-grid-row={r}
          data-grid-row-header="1"
          className={clsx(
            'px-2 py-1 text-right text-slate-500 font-mono border-r border-surface-700/60 hover:text-slate-200',
            rowDirty && 'result-grid-row-header-dirty'
          )}
          title={
            rowHasError
              ? 'Esta fila produjo un error al guardar'
              : rowDirty
              ? 'Fila con cambios pendientes · clic derecho para revertir'
              : 'Clic o arrastra para seleccionar fila(s) · Ctrl+Clic para sumar o quitar filas'
          }
        >
          {r + 1}
        </td>
        {row.map((origCell, c) => {
          const isLast = c === colCount - 1
          const colMeta = editMode ? editCols[c] : null
          const isDirty = editMode && hasPendingCell(pendingEdits, r, c)
          const cell = isDirty ? pendingEdits[r][c] : origCell
          const isInlineEditing =
            editMode &&
            editingCell &&
            !editingCell.multiline &&
            editingCell.r === r &&
            editingCell.c === c
          const isReadOnlyInEdit = editMode && colMeta && !colMeta.editable
          const structured = hasOpenCell ? detectType(cell, types[c]) : null

          let cellTitle
          if (isDirty) {
            cellTitle = `Modificada · Original: ${formatCellValuePreview(origCell)} → Nuevo: ${formatCellValuePreview(cell)}`
          } else if (isReadOnlyInEdit) {
            cellTitle = `Solo lectura: ${colMeta.readOnlyReason || 'columna no editable'}`
          } else if (structured && !editMode) {
            cellTitle = `Clic para ver como ${structured.toUpperCase()} · Ctrl+Clic o arrastra para seleccionar`
          } else if (structured && editMode) {
            cellTitle = `Doble clic o F2 para editar · Clic derecho para ver como ${structured.toUpperCase()}`
          } else if (clipValues && typeof cell === 'string' && cell.length > MAX_CELL_CHARS) {
            cellTitle = `${cell.slice(0, TOOLTIP_CHARS)}${cell.length > TOOLTIP_CHARS ? '…' : ''}`
          } else if (editMode && colMeta?.editable) {
            cellTitle = 'Doble clic o F2 para editar · Vacío = NULL · \'\' = vacío'
          }

          return (
            <td
              key={c}
              data-grid-row={r}
              data-grid-col={c}
              data-structured={structured || undefined}
              className={clsx(
                cellPaddingClassName,
                'font-mono whitespace-nowrap align-top',
                isLast ? 'border-r-0' : 'border-r border-surface-700/60',
                isInlineEditing
                  ? 'result-grid-cell-editing'
                  : isDirty
                  ? 'result-grid-cell-dirty'
                  : isReadOnlyInEdit
                  ? 'result-grid-cell-readonly'
                  : structured && !editMode
                  ? 'max-w-[320px] overflow-hidden text-ellipsis text-sky-300 hover:bg-sky-500/10 underline decoration-dotted underline-offset-2'
                  : 'text-slate-200',
                editMode && colMeta?.editable && !isInlineEditing && 'cursor-text'
              )}
              title={cellTitle}
            >
              {isInlineEditing ? (
                <InlineCellInput
                  value={editingCell.value}
                  selectAll={editingCell.selectAll}
                  fontSize={fontSize}
                  onChange={onEditingValueChange}
                  onCommit={onEditingCommit}
                  onCancel={onEditingCancel}
                />
              ) : cell === null ? (
                <span className="result-grid-null text-slate-500 italic">NULL</span>
              ) : cell === '' ? (
                <span className="result-grid-null text-slate-500 italic">(vacío)</span>
              ) : structured ? (
                summarize(cell)
              ) : clipValues && typeof cell === 'string' ? (
                clip(cell)
              ) : (
                cell
              )}
            </td>
          )
        })}
      </tr>
    )
  }

  return (
    <table
      ref={tableElRef}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={onTablePointerDown}
      onPointerMove={onTablePointerMove}
      onClick={onTableClick}
      onDoubleClick={onTableDoubleClick}
      onContextMenu={onTableContextMenu}
      className={clsx('border-collapse min-w-full cursor-default', tableClassName)}
      style={fontSize ? { fontSize: `${fontSize}px` } : undefined}
    >
      <thead className="sticky top-0 z-10">
        <tr className="bg-surface-700 border-b border-surface-600">
          <th
            data-grid-corner="1"
            className={clsx(
              'px-2 py-1.5 text-right text-slate-500 font-normal border-r border-surface-600/80 hover:text-slate-200',
              rowNumberWidthClass
            )}
            title="Clic para seleccionar toda la tabla (Ctrl+A)"
          >
            #
          </th>
          {columns.map((c, i) => {
            const isLast = i === colCount - 1
            const colMeta = editMode ? editCols[i] : null
            const headerTitle = colMeta
              ? [
                  colMeta.sourceColumn && colMeta.sourceColumn !== c ? `Columna origen: ${colMeta.sourceColumn}` : c,
                  colMeta.dataType ? `Tipo: ${colMeta.dataType}` : null,
                  colMeta.isKey ? 'Llave identificadora (WHERE)' : null,
                  colMeta.editable ? (colMeta.nullable ? 'Editable (admite NULL)' : 'Editable (NOT NULL)') : `Solo lectura: ${colMeta.readOnlyReason || 'no editable'}`,
                ].filter(Boolean).join(' · ')
              : 'Clic o arrastra para seleccionar columna · Ctrl+Clic para combinar'
            return (
              <th
                key={i}
                data-grid-col={i}
                data-grid-col-header="1"
                className={clsx(
                  headerCellClassName,
                  'text-left font-medium text-slate-300 whitespace-nowrap hover:text-white',
                  isLast ? 'w-full border-r-0' : 'border-r border-surface-600/80'
                )}
                style={colMinCh ? { minWidth: `${colMinCh[i]}ch` } : undefined}
                title={headerTitle}
              >
                <span className="inline-flex items-center gap-1.5">
                  {colMeta?.isKey && (
                    <KeyRound className="w-3 h-3 text-amber-400 flex-shrink-0" aria-label="Llave" />
                  )}
                  {colMeta && !colMeta.editable && (
                    <Lock className="w-3 h-3 text-slate-500 flex-shrink-0" aria-label="Solo lectura" />
                  )}
                  <span>{c}</span>
                </span>
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {rowCount === 0 ? (
          <tr>
            <td colSpan={colCount + 1} className={emptyClassName}>
              {emptyText}
            </td>
          </tr>
        ) : (
          <>
            {topPad > 0 && (
              <tr aria-hidden="true" className="pointer-events-none">
                <td colSpan={colCount + 1} style={{ height: `${topPad}px`, padding: 0, border: 0 }} />
              </tr>
            )}
            {renderedRows}
            {bottomPad > 0 && (
              <tr aria-hidden="true" className="pointer-events-none">
                <td colSpan={colCount + 1} style={{ height: `${bottomPad}px`, padding: 0, border: 0 }} />
              </tr>
            )}
          </>
        )}
      </tbody>
    </table>
  )
})

function InlineCellInput({ value, selectAll, fontSize, onChange, onCommit, onCancel }) {
  const inputRef = useRef(null)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    if (selectAll) {
      el.select()
    } else {
      const len = el.value.length
      el.setSelectionRange(len, len)
    }
  }, [selectAll])

  return (
    <input
      ref={inputRef}
      type="text"
      data-grid-editor="1"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') {
          e.preventDefault()
          onCommit({ move: 'down' })
        } else if (e.key === 'Tab') {
          e.preventDefault()
          onCommit({ move: e.shiftKey ? 'prev' : 'next' })
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onCancel()
        }
      }}
      onBlur={() => onCommit({ move: null })}
      className="w-full min-w-[8ch] bg-transparent text-white font-mono outline-none px-2.5 py-0.5 select-text"
      style={fontSize ? { fontSize: `${fontSize}px`, lineHeight: '1.35' } : undefined}
      placeholder="NULL ('' = vacío)"
      spellCheck={false}
      autoComplete="off"
    />
  )
}

function MultilineCellPopover({ value, anchorRect, colName, nullable, fontSize, onChange, onCommit, onCancel }) {
  const taRef = useRef(null)

  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.select()
  }, [])

  const width = Math.min(520, Math.max(320, (anchorRect?.width || 320) + 40))
  const height = 210
  const left = Math.min(Math.max(8, anchorRect?.left || 40), Math.max(8, (window.innerWidth || 1200) - width - 12))
  const top = Math.min(Math.max(8, anchorRect?.top || 40), Math.max(8, (window.innerHeight || 800) - height - 12))

  return createPortal(
    <div
      data-grid-editor="1"
      className="fixed z-50 rounded-xl border border-amber-400/60 bg-surface-900 shadow-2xl shadow-black/70 flex flex-col overflow-hidden"
      style={{ top, left, width }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-surface-700 bg-surface-800/80 text-[11px] text-slate-300 select-none">
        <span className="font-mono font-semibold text-amber-300 truncate">{colName}</span>
        <span className="text-[10px] text-slate-400">
          {nullable ? "Vacío = NULL · '' = vacío" : "NOT NULL · '' = vacío"}
        </span>
      </div>
      <textarea
        ref={taRef}
        data-grid-editor="1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            onCommit({ move: null })
          }
        }}
        rows={6}
        spellCheck={false}
        className="w-full p-2.5 bg-[#0b111d] text-slate-100 font-mono outline-none resize-y select-text"
        style={fontSize ? { fontSize: `${fontSize}px`, minHeight: 120 } : { minHeight: 120 }}
      />
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-surface-700 bg-surface-800/60 text-[11px]">
        <span className="text-[10px] text-slate-500">Ctrl+Enter aplica · Esc cancela</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-2 py-0.5 rounded border border-surface-600 text-slate-300 hover:text-white hover:bg-surface-700/60"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => onCommit({ move: null })}
            className="px-2.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-amber-200 hover:bg-amber-500/30 font-medium"
          >
            Aplicar
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

const SelectableResultTable = forwardRef(function SelectableResultTable(
  {
    columns = EMPTY_ARRAY,
    rows = EMPTY_ARRAY,
    types = EMPTY_ARRAY,
    fontSize,
    height = null,
    maxHeight = '45vh',
    clipValues = false,
    datasetKey,
    editMode = false,
    editMeta = null,
    pendingEdits = null,
    errorRow = -1,
    onCellChange,
    onRevertCell,
    onRevertRow,
    onEditNotice,
    onOpenCell,
    onCopyFeedback,
    onSelectionChange,
    gridId,
    containerClassName = 'overflow-auto rounded-xl border border-surface-600 outline-none',
    tableClassName = '',
    headerCellClassName = 'px-3 py-1.5',
    cellPaddingClassName = 'px-3 py-1',
    rowNumberWidthClass = 'w-10',
    emptyText = 'Sin filas.',
    emptyClassName = 'text-center py-6 text-slate-500',
    rowStripeClass = 'bg-surface-800/30',
    evenRowClass = '',
    scrollRef,
  },
  ref
) {
  const autoId = useId()
  const effectiveGridId = gridId || autoId
  const rowCount = rows.length
  const colCount = columns.length
  const isVirtualized = rowCount > VIRTUALIZE_THRESHOLD

  const defaultRowHeight = Math.max(22, Math.round((fontSize || 12) * 1.45 + 9))
  const [rowHeight, setRowHeight] = useState(defaultRowHeight)
  const [viewportHeight, setViewportHeight] = useState(420)
  const [visibleRange, setVisibleRange] = useState(() => ({
    start: 0,
    end: isVirtualized ? Math.min(rowCount, 60) : rowCount,
  }))

  const selectionRef = useRef(createEmptySelection())
  const [hasActiveSelection, setHasActiveSelection] = useState(false)
  const hasActiveSelectionRef = useRef(false)
  const lastSummaryKeyRef = useRef('0:0:0')

  const [isDragging, setIsDragging] = useState(false)
  const dragRef = useRef(null)
  const didDragRef = useRef(false)
  const lastDragTargetRef = useRef(null)
  const lastPointerRef = useRef({ x: 0, y: 0 })

  const [menu, setMenu] = useState(null) // { x, y, r, c, target: 'cell'|'row'|'col', summary, selectedRows }
  const menuRef = useRef(null)
  const menuOpenRef = useRef(false)
  menuOpenRef.current = Boolean(menu)

  const [editingCell, setEditingCell] = useState(null) // { r, c, value, selectAll, multiline, anchorRect }
  const editingCellRef = useRef(null)
  editingCellRef.current = editingCell

  const localScrollRef = useRef(null)
  const containerRef = scrollRef || localScrollRef
  const tableElRef = useRef(null)

  const onOpenCellRef = useRef(onOpenCell)
  onOpenCellRef.current = onOpenCell
  const onCopyFeedbackRef = useRef(onCopyFeedback)
  onCopyFeedbackRef.current = onCopyFeedback
  const onSelectionChangeRef = useRef(onSelectionChange)
  onSelectionChangeRef.current = onSelectionChange
  const onCellChangeRef = useRef(onCellChange)
  onCellChangeRef.current = onCellChange
  const onRevertCellRef = useRef(onRevertCell)
  onRevertCellRef.current = onRevertCell
  const onRevertRowRef = useRef(onRevertRow)
  onRevertRowRef.current = onRevertRow
  const onEditNoticeRef = useRef(onEditNotice)
  onEditNoticeRef.current = onEditNotice

  const effectiveRows = useMemo(
    () => (editMode && pendingEdits ? buildEffectiveRows(rows, pendingEdits) : rows),
    [editMode, rows, pendingEdits]
  )

  const colMinCh = useMemo(
    () => (isVirtualized ? estimateColumnMinCh(columns, rows, clipValues) : null),
    [isVirtualized, columns, rows, clipValues]
  )

  const computeWindowForScroll = useCallback(
    (scrollTop, vpHeight, rHeight) => {
      if (!isVirtualized) return { start: 0, end: rowCount }
      const visibleCount = Math.max(12, Math.ceil(vpHeight / Math.max(16, rHeight)))
      const firstVisible = Math.max(0, Math.floor(scrollTop / Math.max(16, rHeight)))
      const start = Math.max(0, firstVisible - OVERSCAN_ROWS)
      const end = Math.min(rowCount, firstVisible + visibleCount + OVERSCAN_ROWS)
      return { start, end }
    },
    [isVirtualized, rowCount]
  )

  // Measure real rendered row height once rows/fontSize change.
  useIsomorphicLayoutEffect(() => {
    if (!isVirtualized) return
    const container = containerRef.current
    const table = tableElRef.current
    if (!container || !table) return
    const firstRowEl = table.querySelector('tbody tr[data-grid-row]')
    const measuredRow = firstRowEl ? Math.round(firstRowEl.getBoundingClientRect().height) : defaultRowHeight
    const nextRowH = measuredRow >= 16 ? measuredRow : defaultRowHeight
    const nextVpH = container.clientHeight > 40 ? container.clientHeight : viewportHeight
    if (nextRowH !== rowHeight) setRowHeight(nextRowH)
    if (nextVpH !== viewportHeight) setViewportHeight(nextVpH)
    const nextWin = computeWindowForScroll(container.scrollTop, nextVpH, nextRowH)
    setVisibleRange(prev => (prev.start === nextWin.start && prev.end === nextWin.end ? prev : nextWin))
  }, [isVirtualized, rows, columns, fontSize, height, defaultRowHeight])

  // Observe container resize when virtualized (e.g. when user drags bottom resize handle).
  useEffect(() => {
    if (!isVirtualized || typeof ResizeObserver === 'undefined') return
    const container = containerRef.current
    if (!container) return
    const observer = new ResizeObserver(() => {
      const nextVpH = container.clientHeight
      if (nextVpH <= 40) return
      setViewportHeight(nextVpH)
      setVisibleRange(prev => {
        const next = computeWindowForScroll(container.scrollTop, nextVpH, rowHeight)
        return prev.start === next.start && prev.end === next.end ? prev : next
      })
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [isVirtualized, containerRef, rowHeight, computeWindowForScroll])

  const handleScroll = useCallback(() => {
    if (!isVirtualized) return
    const container = containerRef.current
    if (!container) return
    const scrollTop = container.scrollTop
    const vpH = container.clientHeight > 40 ? container.clientHeight : viewportHeight
    const rH = Math.max(16, rowHeight)
    const firstVisible = Math.max(0, Math.floor(scrollTop / rH))
    const visibleCount = Math.max(12, Math.ceil(vpH / rH))
    const lastVisible = Math.min(rowCount, firstVisible + visibleCount)

    setVisibleRange(prev => {
      const needsTop = firstVisible < prev.start + RECALC_MARGIN_ROWS && prev.start > 0
      const needsBottom = lastVisible > prev.end - RECALC_MARGIN_ROWS && prev.end < rowCount
      if (!needsTop && !needsBottom) return prev
      const nextStart = Math.max(0, firstVisible - OVERSCAN_ROWS)
      const nextEnd = Math.min(rowCount, lastVisible + OVERSCAN_ROWS)
      if (nextStart === prev.start && nextEnd === prev.end) return prev
      return { start: nextStart, end: nextEnd }
    })
  }, [isVirtualized, containerRef, viewportHeight, rowHeight, rowCount])

  // Directly patch selection CSS classes on mounted table rows/cells in O(visible/changed rows).
  const syncSelectionDom = useCallback(() => {
    const table = tableElRef.current
    if (!table) return
    const sel = selectionRef.current
    const isAll = isAllSelectedFast(sel, rowCount, colCount)
    const focus = sel?.focus || null

    table.classList.toggle('result-grid-all-selected', isAll)

    const thead = table.tHead
    if (thead && thead.rows.length > 0) {
      const headerCells = thead.rows[0].cells
      if (headerCells.length > 0) {
        headerCells[0].classList.toggle('result-grid-col-header-selected', isAll)
      }
      for (let c = 0; c < colCount; c += 1) {
        const th = headerCells[c + 1]
        if (!th) continue
        if (isAll) {
          th.classList.remove('result-grid-col-header-selected', 'result-grid-row-header-partial')
        } else {
          const state = getColSelectionState(sel, c, rowCount)
          th.classList.toggle('result-grid-col-header-selected', state === 'full')
          th.classList.toggle('result-grid-row-header-partial', state === 'partial')
        }
      }
    }

    const tbody = table.tBodies[0]
    if (!tbody) return
    const domRows = tbody.rows
    for (let i = 0; i < domRows.length; i += 1) {
      const tr = domRows[i]
      const rAttr = tr.dataset.gridRow
      if (rAttr === undefined) continue
      const r = Number(rAttr)
      const cells = tr.cells
      const rowHeader = cells[0]

      if (isAll) {
        if (tr.dataset.hadSel === '1') {
          tr.classList.remove('result-grid-row-selected')
          if (rowHeader) {
            rowHeader.classList.remove('result-grid-row-header-selected', 'result-grid-row-header-partial')
          }
          for (let c = 0; c < colCount; c += 1) {
            const td = cells[c + 1]
            if (td) td.classList.remove('result-grid-cell-selected', 'result-grid-cell-active')
          }
          tr.dataset.hadSel = ''
          tr.dataset.hadCellSel = ''
        }
        if (focus && focus.r === r && cells[focus.c + 1]) {
          cells[focus.c + 1].classList.add('result-grid-cell-active')
          tr.dataset.hadSel = '1'
          tr.dataset.hadCellSel = '1'
        }
        continue
      }

      const rowState = getRowSelectionState(sel, r, colCount)
      if (rowState === 'none') {
        if (tr.dataset.hadSel === '1') {
          tr.classList.remove('result-grid-row-selected')
          if (rowHeader) {
            rowHeader.classList.remove('result-grid-row-header-selected', 'result-grid-row-header-partial')
          }
          for (let c = 0; c < colCount; c += 1) {
            const td = cells[c + 1]
            if (td) td.classList.remove('result-grid-cell-selected', 'result-grid-cell-active')
          }
          tr.dataset.hadSel = ''
          tr.dataset.hadCellSel = ''
        }
        continue
      }

      if (rowState === 'full') {
        tr.classList.add('result-grid-row-selected')
        if (rowHeader) {
          rowHeader.classList.remove('result-grid-row-header-partial')
        }
        if (tr.dataset.hadCellSel === '1' || (focus && focus.r === r)) {
          for (let c = 0; c < colCount; c += 1) {
            const td = cells[c + 1]
            if (!td) continue
            td.classList.remove('result-grid-cell-selected')
            td.classList.toggle('result-grid-cell-active', Boolean(focus && focus.r === r && focus.c === c))
          }
          tr.dataset.hadCellSel = focus && focus.r === r ? '1' : ''
        }
        tr.dataset.hadSel = '1'
        continue
      }

      // rowState === 'partial'
      tr.classList.remove('result-grid-row-selected')
      if (rowHeader) {
        rowHeader.classList.remove('result-grid-row-header-selected')
        rowHeader.classList.add('result-grid-row-header-partial')
      }
      for (let c = 0; c < colCount; c += 1) {
        const td = cells[c + 1]
        if (!td) continue
        const selected = isCellSelected(sel, r, c)
        const active = selected && Boolean(focus && focus.r === r && focus.c === c)
        td.classList.toggle('result-grid-cell-selected', selected && !active)
        td.classList.toggle('result-grid-cell-active', active)
      }
      tr.dataset.hadSel = '1'
      tr.dataset.hadCellSel = '1'
    }
  }, [rowCount, colCount])

  // Re-apply selection classes right before paint whenever virtualized rows mount/unmount.
  useIsomorphicLayoutEffect(() => {
    syncSelectionDom()
  }, [syncSelectionDom, visibleRange, rows, columns])

  const notifySummary = useCallback(
    (forceEmpty = false) => {
      const summary = forceEmpty
        ? EMPTY_SUMMARY
        : getSelectionSummary(selectionRef.current, rowCount, colCount)
      const active = summary.cellCount > 0
      if (hasActiveSelectionRef.current !== active) {
        hasActiveSelectionRef.current = active
        setHasActiveSelection(active)
      }
      const key = `${summary.cellCount}:${summary.rowCount}:${summary.fullRowCount}`
      if (lastSummaryKeyRef.current !== key) {
        lastSummaryKeyRef.current = key
        onSelectionChangeRef.current?.(summary)
      }
      return summary
    },
    [rowCount, colCount]
  )

  const clearSelection = useCallback(() => {
    const sel = selectionRef.current
    const hadSelection = Boolean(sel?.draftOp || (sel?.ops && sel.ops.length > 0))
    selectionRef.current = createEmptySelection()
    dragRef.current = null
    lastDragTargetRef.current = null
    setIsDragging(false)
    if (menuOpenRef.current) setMenu(null)
    if (hadSelection) {
      syncSelectionDom()
    }
    notifySummary(true)
  }, [syncSelectionDom, notifySummary])

  // Close inline editor whenever editMode is turned off.
  useEffect(() => {
    if (!editMode && editingCellRef.current) {
      editingCellRef.current = null
      setEditingCell(null)
    }
  }, [editMode])

  // Reset scroll, virtual window and selection when a new result dataset loads.
  // When datasetKey is provided, in-place row updates (e.g. after saving grid edits)
  // preserve scroll position and selection instead of jumping to the top.
  const resetToken = datasetKey !== undefined ? datasetKey : rows
  useEffect(() => {
    selectionRef.current = createEmptySelection()
    dragRef.current = null
    lastDragTargetRef.current = null
    editingCellRef.current = null
    setEditingCell(null)
    setIsDragging(false)
    setMenu(null)
    hasActiveSelectionRef.current = false
    setHasActiveSelection(false)
    if (lastSummaryKeyRef.current !== '0:0:0') {
      lastSummaryKeyRef.current = '0:0:0'
      onSelectionChangeRef.current?.(EMPTY_SUMMARY)
    }
    if (containerRef.current) {
      containerRef.current.scrollTop = 0
      containerRef.current.scrollLeft = 0
    }
    setVisibleRange({
      start: 0,
      end: rowCount > VIRTUALIZE_THRESHOLD ? Math.min(rowCount, 60) : rowCount,
    })
  }, [resetToken, columns, containerRef])

  const copyText = useCallback(async (text, feedback) => {
    if (text === null || text === undefined) return false
    try {
      await writeClipboardText(text)
      if (feedback) onCopyFeedbackRef.current?.(feedback)
      return true
    } catch {
      return false
    }
  }, [])

  const copyCurrentSelection = useCallback(
    async ({ includeHeaders = false } = {}) => {
      const cur = selectionRef.current
      const curSummary = getSelectionSummary(cur, rowCount, colCount)
      if (curSummary.cellCount === 0) return false
      const text = formatSelectionText(cur, columns, effectiveRows, { includeHeaders })
      const baseFeedback = formatCopiedFeedback(curSummary)
      const feedback = includeHeaders ? `${baseFeedback} (con encabezados)` : baseFeedback
      return copyText(text, feedback)
    },
    [columns, effectiveRows, rowCount, colCount, copyText]
  )

  const copyAll = useCallback(async () => {
    if (colCount === 0) return false
    const text = formatAllText(columns, effectiveRows)
    return copyText(text, `Tabla copiada (${rowCount} fila${rowCount === 1 ? '' : 's'})`)
  }, [columns, effectiveRows, rowCount, colCount, copyText])

  useImperativeHandle(
    ref,
    () => ({
      copySelection: copyCurrentSelection,
      copyAll,
      clearSelection,
      selectAll: () => {
        selectionRef.current = selectAllCells(rowCount, colCount)
        syncSelectionDom()
        notifySummary()
      },
      getSummary: () => getSelectionSummary(selectionRef.current, rowCount, colCount),
    }),
    [copyCurrentSelection, copyAll, clearSelection, syncSelectionDom, notifySummary, rowCount, colCount]
  )

  const isWithinGridControl = useCallback(
    (node) => {
      if (!node) return false
      if (containerRef.current?.contains(node)) return true
      if (menuRef.current?.contains(node)) return true
      if (typeof Element !== 'undefined' && node instanceof Element) {
        if (node.closest('[data-grid-editor="1"]')) return true
        if (node.closest(`[data-grid-keep-selection="${effectiveGridId}"]`)) return true
      }
      return false
    },
    [containerRef, effectiveGridId]
  )

  const focusContainer = useCallback(() => {
    containerRef.current?.focus({ preventScroll: true })
  }, [containerRef])

  const scrollCellIntoView = useCallback(
    (r, c) => {
      const container = containerRef.current
      if (!container) return
      const el = container.querySelector(`td[data-grid-row="${r}"][data-grid-col="${c}"]`)
      if (el) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        return
      }
      if (isVirtualized) {
        const headerH = tableElRef.current?.tHead?.getBoundingClientRect().height || 26
        const targetTop = r * rowHeight
        const targetBottom = targetTop + rowHeight
        const viewTop = container.scrollTop
        const viewBottom = viewTop + Math.max(40, container.clientHeight - headerH)
        if (targetTop < viewTop) {
          container.scrollTop = targetTop
        } else if (targetBottom > viewBottom) {
          container.scrollTop = Math.max(0, targetBottom - (container.clientHeight - headerH))
        }
      }
    },
    [containerRef, isVirtualized, rowHeight]
  )

  const startEditingCell = useCallback(
    (r, c, initialOverride = null) => {
      if (!editMode || !editMeta?.editable) return false
      if (r < 0 || r >= rowCount || c < 0 || c >= colCount) return false
      const colMeta = editMeta.columns?.[c]
      if (!colMeta || !colMeta.editable) {
        onEditNoticeRef.current?.(colMeta?.readOnlyReason || 'Esta columna es de solo lectura')
        return false
      }

      const curVal = getEffectiveCellValue(rows, pendingEdits, r, c)
      const value = initialOverride !== null ? initialOverride : formatCellForEditor(curVal)
      const multiline = initialOverride === null && isMultilineOrLongValue(curVal)
      let anchorRect = null
      if (multiline && containerRef.current) {
        const td = containerRef.current.querySelector(`td[data-grid-row="${r}"][data-grid-col="${c}"]`)
        if (td) anchorRect = td.getBoundingClientRect()
      }

      selectionRef.current = selectSingleCell(r, c, rowCount, colCount)
      syncSelectionDom()
      notifySummary()

      const nextEdit = { r, c, value, selectAll: initialOverride === null, multiline, anchorRect }
      editingCellRef.current = nextEdit
      setEditingCell(nextEdit)
      return true
    },
    [editMode, editMeta, rowCount, colCount, rows, pendingEdits, containerRef, syncSelectionDom, notifySummary]
  )

  const commitEditingCell = useCallback(
    ({ move = null } = {}) => {
      const cur = editingCellRef.current
      if (!cur) return
      editingCellRef.current = null
      setEditingCell(null)

      const colMeta = editMeta?.columns?.[cur.c] || null
      const parsed = parseSqlDbxInput(cur.value, colMeta)
      if (parsed.notNullError) {
        onEditNoticeRef.current?.(`La columna "${columns[cur.c]}" no admite NULL. Escribe '' para cadena vacía.`)
      } else {
        onCellChangeRef.current?.(cur.r, cur.c, parsed.value)
      }

      if (move === 'down') {
        const nextR = Math.min(rowCount - 1, cur.r + 1)
        selectionRef.current = selectSingleCell(nextR, cur.c, rowCount, colCount)
        syncSelectionDom()
        notifySummary()
        scrollCellIntoView(nextR, cur.c)
        focusContainer()
      } else if (move === 'next' || move === 'prev') {
        const target = findNextEditableCell(editMeta, rowCount, cur.r, cur.c, move === 'next' ? 1 : -1)
        if (target) {
          selectionRef.current = selectSingleCell(target.r, target.c, rowCount, colCount)
          syncSelectionDom()
          notifySummary()
          scrollCellIntoView(target.r, target.c)
        }
        focusContainer()
      } else if (move === 'stay') {
        focusContainer()
      }
    },
    [editMeta, columns, rowCount, colCount, syncSelectionDom, notifySummary, scrollCellIntoView, focusContainer]
  )

  const cancelEditingCell = useCallback(() => {
    if (!editingCellRef.current) return
    editingCellRef.current = null
    setEditingCell(null)
    focusContainer()
  }, [focusContainer])

  const handleEditingValueChange = useCallback((nextValue) => {
    setEditingCell(prev => {
      if (!prev) return prev
      const updated = { ...prev, value: nextValue }
      editingCellRef.current = updated
      return updated
    })
  }, [])

  // Clear selection immediately when clicking outside the grid or when the window loses focus.
  useEffect(() => {
    if (!hasActiveSelection && !menu && !editingCell) return

    const onDocPointerDown = (e) => {
      if (isWithinGridControl(e.target)) return
      if (editingCellRef.current) {
        commitEditingCell({ move: null })
      }
      clearSelection()
    }
    const onWindowBlur = () => {
      if (editingCellRef.current) {
        commitEditingCell({ move: null })
      }
      clearSelection()
    }
    const onDocKeyDown = (e) => {
      if (menuOpenRef.current && e.key === 'Escape') {
        setMenu(null)
        containerRef.current?.focus({ preventScroll: true })
      }
    }

    document.addEventListener('pointerdown', onDocPointerDown, true)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('keydown', onDocKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('keydown', onDocKeyDown)
    }
  }, [hasActiveSelection, menu, editingCell, isWithinGridControl, clearSelection, commitEditingCell, containerRef])

  const handleContainerBlur = useCallback(
    (e) => {
      if (dragRef.current || menuOpenRef.current || editingCellRef.current) return
      const nextTarget = e.relatedTarget
      if (nextTarget && isWithinGridControl(nextTarget)) return
      clearSelection()
    },
    [isWithinGridControl, clearSelection]
  )

  const extendDragToTarget = useCallback(
    (targetR, targetC) => {
      const drag = dragRef.current
      if (!drag) return
      const prevTarget = lastDragTargetRef.current
      if (prevTarget && prevTarget.r === targetR && prevTarget.c === targetC) return
      lastDragTargetRef.current = { r: targetR, c: targetC }

      if (
        (drag.kind === 'cell' && (targetR !== drag.initialR || targetC !== drag.initialC)) ||
        (drag.kind === 'row' && targetR !== drag.initialR) ||
        (drag.kind === 'col' && targetC !== drag.initialC)
      ) {
        drag.didDrag = true
        didDragRef.current = true
      }

      const nextSel = updateDragSelection(selectionRef.current, drag, targetR, targetC, { rowCount, colCount })
      if (nextSel !== selectionRef.current) {
        selectionRef.current = nextSel
        syncSelectionDom()
      }
    },
    [rowCount, colCount, syncSelectionDom]
  )

  // Global drag finish + on-demand edge auto-scroll (only runs rAF when pointer is in edge zone).
  useEffect(() => {
    if (!isDragging) return

    let rafId = null
    let scrollVel = { dx: 0, dy: 0 }

    const stopAutoScroll = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      scrollVel = { dx: 0, dy: 0 }
    }

    const finishDrag = () => {
      stopAutoScroll()
      const wasDragging = dragRef.current?.didDrag || false
      dragRef.current = null
      lastDragTargetRef.current = null
      setIsDragging(false)
      selectionRef.current = commitDragSelection(selectionRef.current)
      syncSelectionDom()
      notifySummary()
      if (wasDragging) {
        didDragRef.current = true
        setTimeout(() => {
          didDragRef.current = false
        }, 0)
      }
    }

    const hitTestAndExtend = (clientX, clientY) => {
      const container = containerRef.current
      const drag = dragRef.current
      if (!container || !drag) return
      const rect = container.getBoundingClientRect()
      const headerHeight = tableElRef.current?.tHead?.getBoundingClientRect().height || 26
      const clampedX = Math.max(rect.left + 4, Math.min(rect.right - 4, clientX))
      const minY = drag.kind === 'col' ? rect.top + 4 : rect.top + headerHeight + 2
      const clampedY = Math.max(minY, Math.min(rect.bottom - 4, clientY))
      const el = document.elementFromPoint(clampedX, clampedY)
      if (!el || !container.contains(el)) return

      const cellEl = el.closest('[data-grid-row], [data-grid-col]')
      if (!cellEl) return
      const rAttr = cellEl.getAttribute('data-grid-row')
      const cAttr = cellEl.getAttribute('data-grid-col')

      if (drag.kind === 'row' && rAttr !== null) {
        extendDragToTarget(Number(rAttr), 0)
      } else if (drag.kind === 'col' && cAttr !== null) {
        extendDragToTarget(0, Number(cAttr))
      } else if (drag.kind === 'cell' && rAttr !== null) {
        const nextC = cAttr !== null ? Number(cAttr) : 0
        extendDragToTarget(Number(rAttr), nextC)
      }
    }

    const stepAutoScroll = () => {
      rafId = null
      const container = containerRef.current
      const drag = dragRef.current
      if (!container || !drag || (scrollVel.dx === 0 && scrollVel.dy === 0)) return

      const prevTop = container.scrollTop
      const prevLeft = container.scrollLeft
      container.scrollTop += scrollVel.dy
      container.scrollLeft += scrollVel.dx

      if (container.scrollTop !== prevTop || container.scrollLeft !== prevLeft) {
        hitTestAndExtend(lastPointerRef.current.x, lastPointerRef.current.y)
        rafId = window.requestAnimationFrame(stepAutoScroll)
      }
    }

    const onPointerMove = (e) => {
      const x = e.clientX
      const y = e.clientY
      lastPointerRef.current = { x, y }
      const container = containerRef.current
      const drag = dragRef.current
      if (!container || !drag) return

      const rect = container.getBoundingClientRect()
      const headerHeight = tableElRef.current?.tHead?.getBoundingClientRect().height || 26

      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
        hitTestAndExtend(x, y)
      }

      let dx = 0
      let dy = 0
      if (drag.kind !== 'col') {
        const topThreshold = rect.top + headerHeight + EDGE_SCROLL_ZONE
        const bottomThreshold = rect.bottom - EDGE_SCROLL_ZONE
        if (y < topThreshold) {
          dy = -Math.min(MAX_SCROLL_STEP, Math.max(3, Math.ceil((topThreshold - y) / 4)))
        } else if (y > bottomThreshold) {
          dy = Math.min(MAX_SCROLL_STEP, Math.max(3, Math.ceil((y - bottomThreshold) / 4)))
        }
      }
      if (drag.kind !== 'row') {
        const leftThreshold = rect.left + EDGE_SCROLL_ZONE
        const rightThreshold = rect.right - EDGE_SCROLL_ZONE
        if (x < leftThreshold) {
          dx = -Math.min(MAX_SCROLL_STEP, Math.max(3, Math.ceil((leftThreshold - x) / 4)))
        } else if (x > rightThreshold) {
          dx = Math.min(MAX_SCROLL_STEP, Math.max(3, Math.ceil((x - rightThreshold) / 4)))
        }
      }

      scrollVel = { dx, dy }
      if (dx !== 0 || dy !== 0) {
        if (rafId === null) rafId = window.requestAnimationFrame(stepAutoScroll)
      } else {
        stopAutoScroll()
      }
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finishDrag)
    window.addEventListener('blur', finishDrag)

    return () => {
      stopAutoScroll()
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finishDrag)
      window.removeEventListener('blur', finishDrag)
    }
  }, [isDragging, containerRef, extendDragToTarget, syncSelectionDom, notifySummary])

  // Delegated pointerdown handler for corner #, column headers, row headers and data cells.
  const handleTablePointerDown = useCallback(
    (e) => {
      if (e.target instanceof Element && e.target.closest('[data-grid-editor="1"]')) return
      if (editingCellRef.current) {
        commitEditingCell({ move: null })
      }
      if (e.button !== 0 || rowCount === 0 || colCount === 0) return
      const target = e.target instanceof Element
        ? e.target.closest('td[data-grid-row], th[data-grid-col-header], th[data-grid-corner]')
        : null
      if (!target) return

      const isCorner = target.hasAttribute('data-grid-corner')
      const isColHeader = target.hasAttribute('data-grid-col-header')
      const isRowHeader = target.hasAttribute('data-grid-row-header')
      const isStructured = !editMode && Boolean(target.getAttribute('data-structured'))
      const ctrlKey = e.ctrlKey || e.metaKey
      const shiftKey = e.shiftKey

      if (!isStructured || shiftKey || ctrlKey || isCorner || isColHeader || isRowHeader) {
        e.preventDefault()
      }
      try { window.getSelection()?.removeAllRanges() } catch { /* ignore */ }
      focusContainer()
      if (menuOpenRef.current) setMenu(null)
      lastPointerRef.current = { x: e.clientX, y: e.clientY }
      didDragRef.current = false
      lastDragTargetRef.current = null

      if (isCorner) {
        selectionRef.current = selectAllCells(rowCount, colCount)
        syncSelectionDom()
        notifySummary()
        return
      }

      let result
      if (isColHeader) {
        const c = Number(target.getAttribute('data-grid-col'))
        result = startColPointerSelection(selectionRef.current, c, { ctrlKey, shiftKey, rowCount, colCount })
      } else if (isRowHeader) {
        const r = Number(target.getAttribute('data-grid-row'))
        result = startRowPointerSelection(selectionRef.current, r, { ctrlKey, shiftKey, rowCount, colCount })
      } else {
        const r = Number(target.getAttribute('data-grid-row'))
        const c = Number(target.getAttribute('data-grid-col'))
        result = startCellPointerSelection(selectionRef.current, r, c, { ctrlKey, shiftKey, rowCount, colCount })
      }

      selectionRef.current = result.selection
      dragRef.current = result.drag ? { ...result.drag, didDrag: false } : null
      syncSelectionDom()

      // Activate outside-click listener immediately without re-rendering table content.
      if (!hasActiveSelectionRef.current) {
        hasActiveSelectionRef.current = true
        setHasActiveSelection(true)
      }
      if (result.drag) setIsDragging(true)
    },
    [editMode, rowCount, colCount, focusContainer, syncSelectionDom, notifySummary, commitEditingCell]
  )

  // Delegated pointermove handler (no-op unless dragging; O(1) when hovering inside same cell).
  const handleTablePointerMove = useCallback(
    (e) => {
      const drag = dragRef.current
      if (!drag) return
      const target = e.target instanceof Element
        ? e.target.closest('td[data-grid-row], th[data-grid-col-header]')
        : null
      if (!target) return

      const rAttr = target.getAttribute('data-grid-row')
      const cAttr = target.getAttribute('data-grid-col')

      if (drag.kind === 'row' && rAttr !== null) {
        extendDragToTarget(Number(rAttr), 0)
      } else if (drag.kind === 'col' && cAttr !== null) {
        extendDragToTarget(0, Number(cAttr))
      } else if (drag.kind === 'cell' && rAttr !== null) {
        const c = cAttr !== null ? Number(cAttr) : 0
        extendDragToTarget(Number(rAttr), c)
      }
    },
    [extendDragToTarget]
  )

  // Delegated click handler for opening JSON/XML structured viewer on plain single clicks.
  const handleTableClick = useCallback(
    (e) => {
      if (editMode) return
      if (!onOpenCellRef.current) return
      if (e.ctrlKey || e.metaKey || e.shiftKey || didDragRef.current) return
      const target = e.target instanceof Element ? e.target.closest('td[data-structured]') : null
      if (!target) return
      const hint = target.getAttribute('data-structured')
      const r = Number(target.getAttribute('data-grid-row'))
      const c = Number(target.getAttribute('data-grid-col'))
      if (!hint || Number.isNaN(r) || Number.isNaN(c)) return
      const cell = effectiveRows[r]?.[c]
      onOpenCellRef.current({
        value: cell,
        hint,
        subtitle: `${columns[c]} · fila ${r + 1}`,
      })
    },
    [editMode, columns, effectiveRows]
  )

  // Delegated double-click handler for inline editing when editMode is enabled.
  const handleTableDoubleClick = useCallback(
    (e) => {
      if (!editMode) return
      if (e.target instanceof Element && e.target.closest('[data-grid-editor="1"]')) return
      const target = e.target instanceof Element ? e.target.closest('td[data-grid-row][data-grid-col]') : null
      if (!target) return
      const r = Number(target.getAttribute('data-grid-row'))
      const c = Number(target.getAttribute('data-grid-col'))
      if (Number.isNaN(r) || Number.isNaN(c)) return
      e.preventDefault()
      startEditingCell(r, c)
    },
    [editMode, startEditingCell]
  )

  const clampMenuPosition = (x, y) => {
    const maxX = Math.max(8, (window.innerWidth || 1200) - MENU_EST_WIDTH)
    const maxY = Math.max(8, (window.innerHeight || 800) - MENU_EST_HEIGHT)
    return {
      x: Math.min(Math.max(8, x), maxX),
      y: Math.min(Math.max(8, y), maxY),
    }
  }

  // Delegated right-click handler: preserves existing multi-selection when clicking inside it.
  const handleTableContextMenu = useCallback(
    (e) => {
      const target = e.target instanceof Element
        ? e.target.closest('td[data-grid-row], th[data-grid-col-header]')
        : null
      if (!target) return

      e.preventDefault()
      e.stopPropagation()
      focusContainer()

      const isColHeader = target.hasAttribute('data-grid-col-header')
      const isRowHeader = target.hasAttribute('data-grid-row-header')
      const r = isColHeader ? 0 : Number(target.getAttribute('data-grid-row'))
      const c = isRowHeader ? 0 : Number(target.getAttribute('data-grid-col'))

      if (isRowHeader) {
        if (getRowSelectionState(selectionRef.current, r, colCount) === 'none') {
          selectionRef.current = selectSingleRow(r, rowCount, colCount)
          syncSelectionDom()
          notifySummary()
        }
      } else if (!isColHeader) {
        if (!isCellSelected(selectionRef.current, r, c)) {
          selectionRef.current = selectSingleCell(r, c, rowCount, colCount)
          syncSelectionDom()
          notifySummary()
        }
      }

      const pos = clampMenuPosition(e.clientX, e.clientY)
      const menuSummary = getSelectionSummary(selectionRef.current, rowCount, colCount)
      const selectedRows = getSelectedRowIndices(selectionRef.current, rowCount, colCount)
      setMenu({
        ...pos,
        r,
        c,
        target: isColHeader ? 'col' : isRowHeader ? 'row' : 'cell',
        summary: menuSummary,
        selectedRows,
      })
    },
    [rowCount, colCount, focusContainer, syncSelectionDom, notifySummary]
  )

  const handleKeyDown = (e) => {
    if (e.target instanceof Element && e.target.closest('[data-grid-editor="1"]')) return
    const mod = e.ctrlKey || e.metaKey

    if (editMode && !mod && !e.altKey && rowCount > 0 && colCount > 0) {
      const focus = selectionRef.current?.focus
      if (focus) {
        if (e.key === 'F2' || (e.key === 'Enter' && !e.shiftKey)) {
          e.preventDefault()
          e.stopPropagation()
          startEditingCell(focus.r, focus.c)
          return
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          const colMeta = editMeta?.columns?.[focus.c]
          if (colMeta?.editable) {
            e.preventDefault()
            e.stopPropagation()
            if (colMeta.nullable) {
              onCellChangeRef.current?.(focus.r, focus.c, null)
            } else {
              onEditNoticeRef.current?.(`La columna "${columns[focus.c]}" no admite NULL. Escribe '' para cadena vacía.`)
            }
          } else if (colMeta) {
            e.preventDefault()
            onEditNoticeRef.current?.(colMeta.readOnlyReason || 'Esta columna es de solo lectura')
          }
          return
        }
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const curSummary = getSelectionSummary(selectionRef.current, rowCount, colCount)
          if (curSummary.isSingleCell) {
            e.preventDefault()
            e.stopPropagation()
            startEditingCell(focus.r, focus.c, e.key)
            return
          }
        }
      }
    }

    if (mod && (e.key === 'c' || e.key === 'C')) {
      const curSummary = getSelectionSummary(selectionRef.current, rowCount, colCount)
      if (curSummary.cellCount > 0) {
        e.preventDefault()
        e.stopPropagation()
        copyCurrentSelection({ includeHeaders: e.shiftKey })
      }
      return
    }

    if (mod && !e.shiftKey && (e.key === 'a' || e.key === 'A')) {
      if (rowCount > 0 && colCount > 0) {
        e.preventDefault()
        e.stopPropagation()
        selectionRef.current = selectAllCells(rowCount, colCount)
        syncSelectionDom()
        notifySummary()
      }
      return
    }

    if (e.key === 'Escape') {
      if (menuOpenRef.current) {
        e.preventDefault()
        e.stopPropagation()
        setMenu(null)
      } else if (hasActiveSelectionRef.current) {
        e.preventDefault()
        e.stopPropagation()
        clearSelection()
      }
      return
    }

    const arrowMap = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    }
    const delta = arrowMap[e.key]
    if (delta && !mod && !e.altKey && rowCount > 0 && colCount > 0) {
      e.preventDefault()
      e.stopPropagation()
      const next = moveSelectionByArrow(selectionRef.current, delta[0], delta[1], {
        shiftKey: e.shiftKey,
        rowCount,
        colCount,
      })
      selectionRef.current = next
      syncSelectionDom()
      notifySummary()
      if (next.focus) {
        scrollCellIntoView(next.focus.r, next.focus.c)
      }
    }
  }

  const menuItems = useMemo(() => {
    if (!menu) return []
    const items = []
    const menuSummary = menu.summary || EMPTY_SUMMARY
    const selectedRows = menu.selectedRows || []
    const hasMultiSelection = menuSummary.cellCount > 1

    if (editMode && editMeta?.editable && rowCount > 0) {
      if (menu.target === 'cell') {
        const colMeta = editMeta.columns?.[menu.c]
        const cellDirty = hasPendingCell(pendingEdits, menu.r, menu.c)
        const curVal = getEffectiveCellValue(rows, pendingEdits, menu.r, menu.c)
        const structured = onOpenCellRef.current ? detectType(curVal, types[menu.c]) : null

        if (colMeta?.editable) {
          items.push({
            label: 'Editar celda',
            shortcut: 'F2',
            fn: () => startEditingCell(menu.r, menu.c),
            skipRefocus: true,
          })
          if (colMeta.nullable) {
            items.push({
              label: 'Establecer como NULL',
              shortcut: 'Del',
              fn: () => onCellChangeRef.current?.(menu.r, menu.c, null),
            })
          }
          if (isStringLikeColumnType(colMeta.dataType)) {
            items.push({
              label: "Establecer cadena vacía ('')",
              fn: () => onCellChangeRef.current?.(menu.r, menu.c, ''),
            })
          }
          if (cellDirty) {
            items.push({
              label: 'Revertir celda',
              fn: () => onRevertCellRef.current?.(menu.r, menu.c),
            })
          }
        }
        if (structured) {
          items.push({
            label: `Ver como ${structured.toUpperCase()}`,
            fn: () => onOpenCellRef.current?.({
              value: curVal,
              hint: structured,
              subtitle: `${columns[menu.c]} · fila ${menu.r + 1}`,
            }),
          })
        }
      }
      if (menu.target !== 'col' && hasPendingRow(pendingEdits, menu.r)) {
        items.push({
          label: `Revertir cambios de fila ${menu.r + 1}`,
          fn: () => onRevertRowRef.current?.(menu.r),
        })
      }
      if (items.length > 0) {
        items.push({ divider: true })
      }
    }

    if (hasMultiSelection) {
      const selDesc =
        menuSummary.fullRowCount > 0 && menuSummary.fullRowCount === menuSummary.rowCount
          ? `${menuSummary.fullRowCount} ${menuSummary.fullRowCount === 1 ? 'fila' : 'filas'}`
          : `${menuSummary.cellCount} celdas`
      items.push({
        label: `Copiar selección (${selDesc})`,
        shortcut: 'Ctrl+C',
        fn: () => copyCurrentSelection({ includeHeaders: false }),
      })
      items.push({
        label: 'Copiar selección con encabezados',
        shortcut: 'Ctrl+Shift+C',
        fn: () => copyCurrentSelection({ includeHeaders: true }),
      })
      items.push({ divider: true })
    } else if (menu.target === 'cell' && rowCount > 0) {
      items.push({
        label: 'Copiar celda',
        shortcut: 'Ctrl+C',
        fn: () => copyText(cellText(effectiveRows[menu.r]?.[menu.c]), 'Celda copiada'),
      })
    }

    if (rowCount > 0) {
      if (selectedRows.length > 1) {
        items.push({
          label: `Copiar ${selectedRows.length} filas completas`,
          fn: () =>
            copyText(
              formatRowsText(selectedRows, columns, effectiveRows, { includeHeaders: false }),
              `${selectedRows.length} filas copiadas`
            ),
        })
        items.push({
          label: `Copiar ${selectedRows.length} filas con encabezados`,
          fn: () =>
            copyText(
              formatRowsText(selectedRows, columns, effectiveRows, { includeHeaders: true }),
              `${selectedRows.length} filas copiadas (con encabezados)`
            ),
        })
      } else if (menu.target !== 'col') {
        items.push({
          label: 'Copiar fila',
          fn: () =>
            copyText(
              formatRowsText([menu.r], columns, effectiveRows, { includeHeaders: false }),
              'Fila copiada'
            ),
        })
        items.push({
          label: 'Copiar fila con encabezados',
          fn: () =>
            copyText(
              formatRowsText([menu.r], columns, effectiveRows, { includeHeaders: true }),
              'Fila copiada (con encabezados)'
            ),
        })
      }
    }

    if (colCount > 0 && menu.target !== 'row') {
      items.push({
        label: 'Copiar columna',
        fn: () =>
          copyText(
            formatColumnText(menu.c, columns, effectiveRows, { includeHeaders: false }),
            `Columna "${columns[menu.c]}" copiada`
          ),
      })
      items.push({
        label: 'Copiar columna con encabezado',
        fn: () =>
          copyText(
            formatColumnText(menu.c, columns, effectiveRows, { includeHeaders: true }),
            `Columna "${columns[menu.c]}" copiada`
          ),
      })
    }

    if (colCount > 0) {
      items.push({ divider: true })
      items.push({
        label: 'Copiar todo con encabezados',
        fn: copyAll,
      })
    }

    return items
  }, [menu, editMode, editMeta, pendingEdits, types, rowCount, colCount, columns, rows, effectiveRows, copyCurrentSelection, copyText, copyAll, startEditingCell])

  return (
    <>
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onBlur={handleContainerBlur}
        onScroll={handleScroll}
        className={clsx(containerClassName, 'select-none', editMode && 'result-grid-editing-container')}
        style={height ? { height } : { maxHeight }}
      >
        <ResultTableContent
          columns={columns}
          rows={rows}
          types={types}
          fontSize={fontSize}
          clipValues={clipValues}
          hasOpenCell={Boolean(onOpenCell)}
          editMode={editMode}
          editMeta={editMeta}
          pendingEdits={pendingEdits}
          errorRow={errorRow}
          editingCell={editingCell}
          onEditingValueChange={handleEditingValueChange}
          onEditingCommit={commitEditingCell}
          onEditingCancel={cancelEditingCell}
          tableClassName={tableClassName}
          headerCellClassName={headerCellClassName}
          cellPaddingClassName={cellPaddingClassName}
          rowNumberWidthClass={rowNumberWidthClass}
          emptyText={emptyText}
          emptyClassName={emptyClassName}
          rowStripeClass={rowStripeClass}
          evenRowClass={evenRowClass}
          isVirtualized={isVirtualized}
          startRow={visibleRange.start}
          endRow={visibleRange.end}
          rowHeight={rowHeight}
          colMinCh={colMinCh}
          tableElRef={tableElRef}
          onTablePointerDown={handleTablePointerDown}
          onTablePointerMove={handleTablePointerMove}
          onTableClick={handleTableClick}
          onTableDoubleClick={handleTableDoubleClick}
          onTableContextMenu={handleTableContextMenu}
        />
      </div>

      {editMode && editingCell?.multiline && (
        <MultilineCellPopover
          value={editingCell.value}
          anchorRect={editingCell.anchorRect}
          colName={columns[editingCell.c] || ''}
          nullable={editMeta?.columns?.[editingCell.c]?.nullable !== false}
          fontSize={fontSize}
          onChange={handleEditingValueChange}
          onCommit={commitEditingCell}
          onCancel={cancelEditingCell}
        />
      )}

      {menu && menuItems.length > 0 && (
        <div
          ref={menuRef}
          className="fixed z-50 min-w-[220px] rounded-lg border border-surface-600/90 py-1 text-xs shadow-2xl select-none bg-surface-800"
          style={{ top: menu.y, left: menu.x }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menuItems.map((item, idx) =>
            item.divider ? (
              <div key={`div-${idx}`} className="my-1 border-t border-surface-600/70" />
            ) : (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  item.fn()
                  setMenu(null)
                  if (!item.skipRefocus) focusContainer()
                }}
                className="w-full flex items-center justify-between gap-4 px-3 py-1.5 text-left text-slate-200 hover:text-white hover:bg-brand-dark/45 transition-colors"
              >
                <span>{item.label}</span>
                {item.shortcut && (
                  <span className="text-[10px] font-mono text-slate-400">{item.shortcut}</span>
                )}
              </button>
            )
          )}
        </div>
      )}
    </>
  )
})

export default SelectableResultTable
