import { useState, useRef, useEffect, useCallback, useMemo, useImperativeHandle, forwardRef } from 'react'
import clsx from 'clsx'
import { detectType } from '../utils/structured'
import { writeClipboardText } from '../utils/editorClipboard'
import {
  cellText,
  createEmptySelection,
  isCellSelected,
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

const EDGE_SCROLL_ZONE = 28
const MAX_SCROLL_STEP = 18
const MENU_EST_WIDTH = 240
const MENU_EST_HEIGHT = 270

const SelectableResultTable = forwardRef(function SelectableResultTable(
  {
    columns = [],
    rows = [],
    types = [],
    fontSize,
    height = null,
    maxHeight = '45vh',
    clipValues = false,
    onOpenCell,
    onCopyFeedback,
    onSelectionChange,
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
  const rowCount = rows.length
  const colCount = columns.length

  const [selection, setSelection] = useState(() => createEmptySelection())
  const selectionRef = useRef(selection)
  selectionRef.current = selection

  const [isDragging, setIsDragging] = useState(false)
  const dragRef = useRef(null)
  const didDragRef = useRef(false)
  const lastPointerRef = useRef({ x: 0, y: 0 })

  const [menu, setMenu] = useState(null) // { x, y, r, c, target: 'cell'|'row'|'col' }
  const localScrollRef = useRef(null)
  const containerRef = scrollRef || localScrollRef

  // Clear selection whenever the underlying result dataset changes.
  useEffect(() => {
    setSelection(createEmptySelection())
    setMenu(null)
    dragRef.current = null
    setIsDragging(false)
  }, [rows, columns])

  const summary = useMemo(
    () => getSelectionSummary(selection, rowCount, colCount),
    [selection, rowCount, colCount]
  )

  const onSelectionChangeRef = useRef(onSelectionChange)
  onSelectionChangeRef.current = onSelectionChange
  useEffect(() => {
    onSelectionChangeRef.current?.(summary)
  }, [summary])

  const copyText = useCallback(async (text, feedback) => {
    if (text === null || text === undefined) return false
    try {
      await writeClipboardText(text)
      if (feedback) onCopyFeedback?.(feedback)
      return true
    } catch {
      return false
    }
  }, [onCopyFeedback])

  const copyCurrentSelection = useCallback(
    async ({ includeHeaders = false } = {}) => {
      const cur = selectionRef.current
      const curSummary = getSelectionSummary(cur, rowCount, colCount)
      if (curSummary.cellCount === 0) return false
      const text = formatSelectionText(cur, columns, rows, { includeHeaders })
      const baseFeedback = formatCopiedFeedback(curSummary)
      const feedback = includeHeaders ? `${baseFeedback} (con encabezados)` : baseFeedback
      return copyText(text, feedback)
    },
    [columns, rows, rowCount, colCount, copyText]
  )

  const copyAll = useCallback(
    async () => {
      if (colCount === 0) return false
      const text = formatAllText(columns, rows)
      return copyText(text, `Tabla copiada (${rowCount} fila${rowCount === 1 ? '' : 's'})`)
    },
    [columns, rows, rowCount, colCount, copyText]
  )

  const clearSelection = useCallback(() => {
    setSelection(createEmptySelection())
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      copySelection: copyCurrentSelection,
      copyAll,
      clearSelection,
      selectAll: () => setSelection(selectAllCells(rowCount, colCount)),
      getSummary: () => getSelectionSummary(selectionRef.current, rowCount, colCount),
    }),
    [copyCurrentSelection, copyAll, clearSelection, rowCount, colCount]
  )

  // Close context menu on outside click, Escape or window blur.
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKey = (e) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const extendDragToTarget = useCallback(
    (targetR, targetC) => {
      const drag = dragRef.current
      if (!drag) return
      if (
        (drag.kind === 'cell' && (targetR !== drag.initialR || targetC !== drag.initialC)) ||
        (drag.kind === 'row' && targetR !== drag.initialR) ||
        (drag.kind === 'col' && targetC !== drag.initialC)
      ) {
        drag.didDrag = true
        didDragRef.current = true
      }
      setSelection(prev => updateDragSelection(prev, drag, targetR, targetC, { rowCount, colCount }))
    },
    [rowCount, colCount]
  )

  // Handle global pointerup / blur and edge auto-scrolling while dragging.
  useEffect(() => {
    if (!isDragging) return

    let rafId = null

    const finishDrag = () => {
      const wasDragging = dragRef.current?.didDrag || false
      dragRef.current = null
      setIsDragging(false)
      setSelection(prev => commitDragSelection(prev))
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
      const headerHeight = container.querySelector('thead')?.getBoundingClientRect().height || 26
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

    const onPointerMove = (e) => {
      lastPointerRef.current = { x: e.clientX, y: e.clientY }
      const container = containerRef.current
      if (!container) return
      const rect = container.getBoundingClientRect()
      // If the pointer is outside the scroll box, keep extending toward the nearest visible edge cell.
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        hitTestAndExtend(e.clientX, e.clientY)
      }
    }

    const tickAutoScroll = () => {
      const container = containerRef.current
      const drag = dragRef.current
      if (container && drag) {
        const rect = container.getBoundingClientRect()
        const { x, y } = lastPointerRef.current
        const headerHeight = container.querySelector('thead')?.getBoundingClientRect().height || 26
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

        if (dx !== 0 || dy !== 0) {
          const prevTop = container.scrollTop
          const prevLeft = container.scrollLeft
          container.scrollTop += dy
          container.scrollLeft += dx
          if (container.scrollTop !== prevTop || container.scrollLeft !== prevLeft) {
            hitTestAndExtend(x, y)
          }
        }
      }
      rafId = window.requestAnimationFrame(tickAutoScroll)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finishDrag)
    window.addEventListener('blur', finishDrag)
    rafId = window.requestAnimationFrame(tickAutoScroll)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finishDrag)
      window.removeEventListener('blur', finishDrag)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [isDragging, containerRef, extendDragToTarget])

  const focusContainer = () => {
    containerRef.current?.focus({ preventScroll: true })
  }

  const handleCellPointerDown = (e, r, c, isStructured = false) => {
    if (e.button !== 0 || rowCount === 0 || colCount === 0) return
    if (!isStructured || e.shiftKey || e.ctrlKey || e.metaKey) {
      e.preventDefault()
    }
    try { window.getSelection()?.removeAllRanges() } catch { /* ignore */ }
    focusContainer()
    setMenu(null)
    lastPointerRef.current = { x: e.clientX, y: e.clientY }
    didDragRef.current = false
    const { selection: nextSel, drag } = startCellPointerSelection(selectionRef.current, r, c, {
      ctrlKey: e.ctrlKey || e.metaKey,
      shiftKey: e.shiftKey,
      rowCount,
      colCount,
    })
    dragRef.current = drag ? { ...drag, didDrag: false } : null
    setSelection(nextSel)
    if (drag) setIsDragging(true)
  }

  const handleRowHeaderPointerDown = (e, r) => {
    if (e.button !== 0 || rowCount === 0 || colCount === 0) return
    e.preventDefault()
    focusContainer()
    setMenu(null)
    lastPointerRef.current = { x: e.clientX, y: e.clientY }
    didDragRef.current = false
    const { selection: nextSel, drag } = startRowPointerSelection(selectionRef.current, r, {
      ctrlKey: e.ctrlKey || e.metaKey,
      shiftKey: e.shiftKey,
      rowCount,
      colCount,
    })
    dragRef.current = drag ? { ...drag, didDrag: false } : null
    setSelection(nextSel)
    if (drag) setIsDragging(true)
  }

  const handleColHeaderPointerDown = (e, c) => {
    if (e.button !== 0 || rowCount === 0 || colCount === 0) return
    e.preventDefault()
    focusContainer()
    setMenu(null)
    lastPointerRef.current = { x: e.clientX, y: e.clientY }
    didDragRef.current = false
    const { selection: nextSel, drag } = startColPointerSelection(selectionRef.current, c, {
      ctrlKey: e.ctrlKey || e.metaKey,
      shiftKey: e.shiftKey,
      rowCount,
      colCount,
    })
    dragRef.current = drag ? { ...drag, didDrag: false } : null
    setSelection(nextSel)
    if (drag) setIsDragging(true)
  }

  const handleSelectAllPointerDown = (e) => {
    if (e.button !== 0 || rowCount === 0 || colCount === 0) return
    e.preventDefault()
    focusContainer()
    setMenu(null)
    setSelection(selectAllCells(rowCount, colCount))
  }

  const clampMenuPosition = (x, y) => {
    const maxX = Math.max(8, (window.innerWidth || 1200) - MENU_EST_WIDTH)
    const maxY = Math.max(8, (window.innerHeight || 800) - MENU_EST_HEIGHT)
    return {
      x: Math.min(Math.max(8, x), maxX),
      y: Math.min(Math.max(8, y), maxY),
    }
  }

  const handleCellContextMenu = (e, r, c) => {
    e.preventDefault()
    e.stopPropagation()
    focusContainer()
    // Preserve existing multi-selection when right-clicking a cell already inside it.
    if (!isCellSelected(selectionRef.current, r, c)) {
      setSelection(selectSingleCell(r, c, rowCount, colCount))
    }
    const pos = clampMenuPosition(e.clientX, e.clientY)
    setMenu({ ...pos, r, c, target: 'cell' })
  }

  const handleRowContextMenu = (e, r) => {
    e.preventDefault()
    e.stopPropagation()
    focusContainer()
    if (getRowSelectionState(selectionRef.current, r, colCount) === 'none') {
      setSelection(selectSingleRow(r, rowCount, colCount))
    }
    const pos = clampMenuPosition(e.clientX, e.clientY)
    setMenu({ ...pos, r, c: 0, target: 'row' })
  }

  const handleColContextMenu = (e, c) => {
    e.preventDefault()
    e.stopPropagation()
    focusContainer()
    const pos = clampMenuPosition(e.clientX, e.clientY)
    setMenu({ ...pos, r: 0, c, target: 'col' })
  }

  const scrollCellIntoView = useCallback(
    (r, c) => {
      const container = containerRef.current
      if (!container) return
      const el = container.querySelector(`td[data-grid-row="${r}"][data-grid-col="${c}"]`)
      el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    },
    [containerRef]
  )

  const handleKeyDown = (e) => {
    const mod = e.ctrlKey || e.metaKey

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
        setSelection(selectAllCells(rowCount, colCount))
      }
      return
    }

    if (e.key === 'Escape') {
      if (menu) {
        e.preventDefault()
        e.stopPropagation()
        setMenu(null)
      } else if (getSelectionSummary(selectionRef.current, rowCount, colCount).cellCount > 0) {
        e.preventDefault()
        e.stopPropagation()
        setSelection(createEmptySelection())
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
      setSelection(next)
      if (next.focus) {
        scrollCellIntoView(next.focus.r, next.focus.c)
      }
    }
  }

  // Build context menu options based on current selection and right-clicked target.
  const menuItems = useMemo(() => {
    if (!menu) return []
    const items = []
    const selectedRows = getSelectedRowIndices(selection, rowCount, colCount)
    const hasMultiSelection = summary.cellCount > 1

    if (hasMultiSelection) {
      const selDesc =
        summary.fullRowCount > 0 && summary.fullRowCount === summary.rowCount
          ? `${summary.fullRowCount} ${summary.fullRowCount === 1 ? 'fila' : 'filas'}`
          : `${summary.cellCount} celdas`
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
        fn: () => copyText(cellText(rows[menu.r]?.[menu.c]), 'Celda copiada'),
      })
    }

    if (rowCount > 0) {
      if (selectedRows.length > 1) {
        items.push({
          label: `Copiar ${selectedRows.length} filas completas`,
          fn: () =>
            copyText(
              formatRowsText(selectedRows, columns, rows, { includeHeaders: false }),
              `${selectedRows.length} filas copiadas`
            ),
        })
        items.push({
          label: `Copiar ${selectedRows.length} filas con encabezados`,
          fn: () =>
            copyText(
              formatRowsText(selectedRows, columns, rows, { includeHeaders: true }),
              `${selectedRows.length} filas copiadas (con encabezados)`
            ),
        })
      } else if (menu.target !== 'col') {
        items.push({
          label: 'Copiar fila',
          fn: () =>
            copyText(
              formatRowsText([menu.r], columns, rows, { includeHeaders: false }),
              'Fila copiada'
            ),
        })
        items.push({
          label: 'Copiar fila con encabezados',
          fn: () =>
            copyText(
              formatRowsText([menu.r], columns, rows, { includeHeaders: true }),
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
            formatColumnText(menu.c, columns, rows, { includeHeaders: false }),
            `Columna "${columns[menu.c]}" copiada`
          ),
      })
      items.push({
        label: 'Copiar columna con encabezado',
        fn: () =>
          copyText(
            formatColumnText(menu.c, columns, rows, { includeHeaders: true }),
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
  }, [menu, selection, summary, rowCount, colCount, columns, rows, copyCurrentSelection, copyText, copyAll])

  const allSelected = rowCount > 0 && colCount > 0 && summary.cellCount === rowCount * colCount

  return (
    <>
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className={clsx(containerClassName, 'select-none')}
        style={height ? { height } : { maxHeight }}
      >
        <table
          onDragStart={(e) => e.preventDefault()}
          className={clsx('border-collapse min-w-full', tableClassName)}
          style={fontSize ? { fontSize: `${fontSize}px` } : undefined}
        >
          <thead className="sticky top-0 z-10">
            <tr className="bg-surface-700 border-b border-surface-600">
              <th
                onPointerDown={handleSelectAllPointerDown}
                className={clsx(
                  'px-2 py-1.5 text-right text-slate-500 font-normal border-r border-surface-600/80 cursor-pointer hover:text-slate-200 transition-colors',
                  rowNumberWidthClass,
                  allSelected && 'result-grid-col-header-selected'
                )}
                title="Clic para seleccionar toda la tabla (Ctrl+A)"
              >
                #
              </th>
              {columns.map((c, i) => {
                const isLast = i === colCount - 1
                const colState = getColSelectionState(selection, i, rowCount)
                return (
                  <th
                    key={i}
                    data-grid-col={i}
                    onPointerDown={(e) => handleColHeaderPointerDown(e, i)}
                    onPointerEnter={() => {
                      if (dragRef.current?.kind === 'col') {
                        extendDragToTarget(0, i)
                      }
                    }}
                    onContextMenu={(e) => handleColContextMenu(e, i)}
                    className={clsx(
                      headerCellClassName,
                      'text-left font-medium text-slate-300 whitespace-nowrap cursor-pointer hover:text-white transition-colors',
                      isLast ? 'w-full border-r-0' : 'border-r border-surface-600/80',
                      colState === 'full' && 'result-grid-col-header-selected',
                      colState === 'partial' && 'result-grid-row-header-partial'
                    )}
                    title="Clic o arrastra para seleccionar columna · Ctrl+Clic para combinar"
                  >
                    {c}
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
              rows.map((row, r) => {
                const rowState = getRowSelectionState(selection, r, colCount)
                return (
                  <tr
                    key={r}
                    className={clsx(
                      r % 2 === 0 ? evenRowClass : rowStripeClass,
                      'hover:bg-surface-700/30'
                    )}
                  >
                    <td
                      data-grid-row={r}
                      onPointerDown={(e) => handleRowHeaderPointerDown(e, r)}
                      onPointerEnter={() => {
                        if (!dragRef.current) return
                        if (dragRef.current.kind === 'row') {
                          extendDragToTarget(r, 0)
                        } else if (dragRef.current.kind === 'cell') {
                          extendDragToTarget(r, 0)
                        }
                      }}
                      onContextMenu={(e) => handleRowContextMenu(e, r)}
                      className={clsx(
                        'px-2 py-1 text-right text-slate-500 font-mono border-r border-surface-700/60 cursor-pointer hover:text-slate-200 transition-colors',
                        rowState === 'full' && 'result-grid-row-header-selected',
                        rowState === 'partial' && 'result-grid-row-header-partial'
                      )}
                      title="Clic o arrastra para seleccionar fila(s) · Ctrl+Clic para sumar o quitar filas"
                    >
                      {r + 1}
                    </td>
                    {row.map((cell, c) => {
                      const isLast = c === colCount - 1
                      const structured = onOpenCell ? detectType(cell, types[c]) : null
                      const isSelected = isCellSelected(selection, r, c)
                      const isActive = isSelected && selection.focus?.r === r && selection.focus?.c === c
                      return (
                        <td
                          key={c}
                          data-grid-row={r}
                          data-grid-col={c}
                          className={clsx(
                            cellPaddingClassName,
                            'font-mono whitespace-nowrap align-top cursor-cell',
                            isLast ? 'border-r-0' : 'border-r border-surface-700/60',
                            isSelected && (isActive ? 'result-grid-cell-active' : 'result-grid-cell-selected'),
                            structured
                              ? 'max-w-[320px] overflow-hidden text-ellipsis text-sky-300 cursor-pointer hover:bg-sky-500/10 underline decoration-dotted underline-offset-2'
                              : !isSelected && 'text-slate-200'
                          )}
                          title={
                            structured
                              ? `Clic para ver como ${structured.toUpperCase()} · Ctrl+Clic o arrastra para seleccionar`
                              : clipValues && typeof cell === 'string' && cell.length > MAX_CELL_CHARS
                              ? `${cell.slice(0, TOOLTIP_CHARS)}${cell.length > TOOLTIP_CHARS ? '…' : ''}`
                              : undefined
                          }
                          onPointerDown={(e) => handleCellPointerDown(e, r, c, Boolean(structured))}
                          onPointerEnter={() => {
                            if (!dragRef.current) return
                            extendDragToTarget(r, c)
                          }}
                          onClick={(e) => {
                            if (!structured) return
                            if (e.ctrlKey || e.metaKey || e.shiftKey) return
                            if (didDragRef.current) return
                            onOpenCell({
                              value: cell,
                              hint: structured,
                              subtitle: `${columns[c]} · fila ${r + 1}`,
                            })
                          }}
                          onContextMenu={(e) => handleCellContextMenu(e, r, c)}
                        >
                          {cell === null ? (
                            <span className={clsx('italic', isSelected ? 'text-slate-300' : 'text-slate-500')}>NULL</span>
                          ) : cell === '' ? (
                            <span className={clsx('italic', isSelected ? 'text-slate-300' : 'text-slate-500')}>(vacío)</span>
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
              })
            )}
          </tbody>
        </table>
      </div>

      {menu && menuItems.length > 0 && (
        <div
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
