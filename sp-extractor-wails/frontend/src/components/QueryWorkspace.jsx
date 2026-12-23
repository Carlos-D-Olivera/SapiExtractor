import { useState, useCallback, useRef, useEffect, useId, useMemo } from 'react'
import { Play, Plus, X, Loader2, AlertCircle, Ban, Clock, Table2, Trash2, Sparkles, FileCode2, FileSpreadsheet, Check, History, RotateCcw, Save, MessageSquare, Copy, Pencil, KeyRound, Eye, Undo2 } from 'lucide-react'
import clsx from 'clsx'
import SqlEditor, { getIdentifierAtCursor, stripQuotes } from './SqlEditor'
import BookmarkToolbar from './BookmarkToolbar'
import { getStoredAutocompletes, loadStoredAutocompletes } from './AutocompletesModal'
import InsertScriptModal from './InsertScriptModal'
import GridEditSqlModal from './GridEditSqlModal'
import CsvExportModal from './CsvExportModal'
import StructuredViewerModal from './StructuredViewerModal'
import QueryHistoryModal, { titleFromSql } from './QueryHistoryModal'
import TabContextMenu from './TabContextMenu'
import NewTabContextMenu from './NewTabContextMenu'
import SelectableResultTable from './SelectableResultTable'
import { formatSelectionLabel } from '../utils/gridSelection'
import {
  createEmptyPendingEdits,
  setPendingEdit,
  revertPendingCell,
  revertPendingRow,
  getPendingSummary,
  buildApplyRequest,
  applyCommittedUpdates,
  buildEffectiveRows,
} from '../utils/gridEditing'

function makeTab(seq, overrides = {}) {
  return {
    id: `q${Date.now()}_${seq}`,
    title: `Consulta ${seq}`,
    sql: '',
    lastSql: '',
    result: null,
    resultSeq: 0,
    error: '',
    running: false,
    savedPath: null,
    savedSql: '',
    showResults: false,
    activeResultTab: 'results',
    autoEdit: false,
    pendingGridEdits: 0,
    ...overrides,
    openedSql: overrides.openedSql ?? overrides.sql ?? '',
  }
}

export function isQueryTabDirty(tab) {
  if (!tab) return false
  const sql = tab.sql ?? ''
  const savedSql = tab.savedSql ?? ''
  if (sql === savedSql) return false
  if (!tab.savedPath && !sql.trim() && !savedSql.trim()) return false
  return true
}

const go = () => import('../../wailsjs/go/main/App')

// Applied only to queries that don't set their own limit (TOP / LIMIT / FETCH).
const DEFAULT_ROW_LIMIT = 100
const EXPLICIT_LIMIT = /\b(top\s*\(?\s*\d+|limit\s+\d+|fetch\s+(first|next)\b)/i

const DEFAULT_FONT_SIZE = 12
const MIN_FONT_SIZE = 9
const MAX_FONT_SIZE = 32

function getStoredRowLimit() {
  try {
    const v = localStorage.getItem('sp_extractor_default_row_limit')
    if (v !== null) {
      const n = Number(v)
      if (Number.isFinite(n) && n >= 0) return n
    }
  } catch { /* ignore */ }
  return DEFAULT_ROW_LIMIT
}

function getStoredEditorFontSize() {
  try {
    const v = localStorage.getItem('sp_extractor_query_font_size')
    const n = Number(v)
    if (Number.isFinite(n) && n >= MIN_FONT_SIZE && n <= MAX_FONT_SIZE) return n
  } catch { /* ignore */ }
  return DEFAULT_FONT_SIZE
}

function getStoredResultsFontSize() {
  try {
    const v = localStorage.getItem('sp_extractor_results_font_size')
    const n = Number(v)
    if (Number.isFinite(n) && n >= MIN_FONT_SIZE && n <= MAX_FONT_SIZE) return n
  } catch { /* ignore */ }
  return DEFAULT_FONT_SIZE
}

// Builds { "schema.table": [cols], "table": [cols] } for editor autocompletion.
function buildSchema(columns) {
  const schema = {}
  for (const c of columns) {
    if (!c.parentName) continue
    const qualified = c.schema ? `${c.schema}.${c.parentName}` : c.parentName
    ;(schema[qualified] ||= []).push(c.name)
    ;(schema[c.parentName] ||= [])
    if (!schema[c.parentName].includes(c.name)) schema[c.parentName].push(c.name)
  }
  return schema
}

export default function QueryWorkspace({
  workspaceId = '1',
  connLabel,
  dbType,
  incomingSql,
  active: visible,
  onOpenInQuery,
  onOpenTableDefinition,
  onOpenTableRelations,
  onOpenTableScripts,
  onDirtyChange,
  procedures,
  onOpenProcedure,
}) {
  const tabSeqRef = useRef(1)
  const createTab = useCallback((overrides = {}) => {
    tabSeqRef.current += 1
    return makeTab(tabSeqRef.current, { showResults: false, ...overrides })
  }, [])

  const [tabs, setTabs] = useState(() => [makeTab(1)])
  const [activeId, setActiveId] = useState(() => tabs[0].id)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const [insertTarget, setInsertTarget] = useState(null)
  const [csvTarget, setCsvTarget] = useState(null)
  const [viewer, setViewer] = useState(null) // JSON / XML cell open in the viewer
  const [maxRows, setMaxRows] = useState(() => getStoredRowLimit())
  const [editorFontSize, setEditorFontSize] = useState(() => getStoredEditorFontSize())
  const [resultsFontSize, setResultsFontSize] = useState(() => getStoredResultsFontSize())
  const [editorTheme, setEditorTheme] = useState(() => localStorage.getItem('sp_extractor_editor_theme') || 'one-dark')
  const [fontFamily, setFontFamily] = useState(() => localStorage.getItem('sp_extractor_editor_font_family') || 'Consolas')
  const [showIndent, setShowIndent] = useState(() => localStorage.getItem('sp_extractor_editor_show_indent') !== 'false')
  const [showFolding, setShowFolding] = useState(() => localStorage.getItem('sp_extractor_editor_show_folding') !== 'false')
  const workspaceRef = useRef(null)
  const editorContainerRef = useRef(null)
  const resultsContainerRef = useRef(null)
  const deltaRef = useRef(0)
  const schemaLoaded = useRef(false)
  const [schema, setSchema] = useState({})
  const editorRef = useRef(null)
  const lastNonce = useRef(incomingSql?.nonce)
  const [autocompletes, setAutocompletes] = useState(() => getStoredAutocompletes())

  const [closedTabs, setClosedTabs] = useState([])      // recently closed tabs of this database
  const [showClosed, setShowClosed] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [tabMenu, setTabMenu] = useState(null) // { x, y, tabId }
  const [plusMenu, setPlusMenu] = useState(null) // { x, y }
  const [stateLoaded, setStateLoaded] = useState(false) // saved tabs have been read; autosave may start
  const lastSaved = useRef('')

  const onDirtyChangeRef = useRef(onDirtyChange)
  onDirtyChangeRef.current = onDirtyChange

  useEffect(() => {
    const hasDirty = tabs.some(t => isQueryTabDirty(t) || (t.pendingGridEdits || 0) > 0)
    onDirtyChangeRef.current?.(hasDirty)
  }, [tabs])

  const changeEditorFontSize = useCallback((delta) => {
    setEditorFontSize(prev => {
      const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, prev + delta))
      try {
        localStorage.setItem('sp_extractor_query_font_size', String(next))
      } catch { /* ignore */ }
      return next
    })
  }, [])

  const resetEditorFontSize = useCallback(() => {
    setEditorFontSize(DEFAULT_FONT_SIZE)
    try {
      localStorage.setItem('sp_extractor_query_font_size', String(DEFAULT_FONT_SIZE))
    } catch { /* ignore */ }
  }, [])

  const changeResultsFontSize = useCallback((delta) => {
    setResultsFontSize(prev => {
      const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, prev + delta))
      try {
        localStorage.setItem('sp_extractor_results_font_size', String(next))
      } catch { /* ignore */ }
      return next
    })
  }, [])

  const resetResultsFontSize = useCallback(() => {
    setResultsFontSize(DEFAULT_FONT_SIZE)
    try {
      localStorage.setItem('sp_extractor_results_font_size', String(DEFAULT_FONT_SIZE))
    } catch { /* ignore */ }
  }, [])

  // Ctrl + MouseWheel zooms text independently:
  // - over the Results panel -> zooms resultsFontSize
  // - over the Editor -> zooms editorFontSize
  useEffect(() => {
    const el = workspaceRef.current
    if (!el) return

    let timeoutId = null

    const handleWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return

      // Prevent browser-level full-window zoom in WebView2
      e.preventDefault()
      e.stopPropagation()

      // Reset accumulated delta if scrolling direction reverses
      if ((deltaRef.current > 0 && e.deltaY < 0) || (deltaRef.current < 0 && e.deltaY > 0)) {
        deltaRef.current = 0
      }

      deltaRef.current += e.deltaY

      if (timeoutId) clearTimeout(timeoutId)
      timeoutId = setTimeout(() => {
        deltaRef.current = 0
      }, 250)

      const THRESHOLD = 60
      if (Math.abs(deltaRef.current) >= THRESHOLD) {
        const steps = Math.trunc(deltaRef.current / THRESHOLD)
        deltaRef.current -= steps * THRESHOLD
        // deltaY < 0 is wheel up (zoom in, +steps)
        // deltaY > 0 is wheel down (zoom out, -steps)
        const isOverResults = resultsContainerRef.current && resultsContainerRef.current.contains(e.target)
        if (isOverResults) {
          changeResultsFontSize(-steps)
        } else {
          changeEditorFontSize(-steps)
        }
      }
    }

    el.addEventListener('wheel', handleWheel, { capture: true, passive: false })
    return () => {
      el.removeEventListener('wheel', handleWheel, { capture: true })
      if (timeoutId) clearTimeout(timeoutId)
    }
  }, [changeEditorFontSize, changeResultsFontSize])

  // Keyboard zoom shortcuts (Ctrl +, Ctrl -, Ctrl 0) when QueryWorkspace is active
  useEffect(() => {
    if (!visible) return

    const handleKeyDown = (e) => {
      if (!e.ctrlKey && !e.metaKey) return

      const isResultsTarget = resultsContainerRef.current && resultsContainerRef.current.contains(document.activeElement)
      const changeTarget = isResultsTarget ? changeResultsFontSize : changeEditorFontSize
      const resetTarget = isResultsTarget ? resetResultsFontSize : resetEditorFontSize

      if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') {
        e.preventDefault()
        changeTarget(1)
      } else if (e.key === '-' || e.code === 'NumpadSubtract') {
        e.preventDefault()
        changeTarget(-1)
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault()
        resetTarget()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [visible, changeEditorFontSize, resetEditorFontSize, changeResultsFontSize, resetResultsFontSize])

  const handleSaveAutocompletes = async (newList) => {
    setAutocompletes(newList)
    await saveStoredAutocompletes(newList)
  }

  // Load autocompletes from persistent disk storage (~/.spextractor/autocompletes.json)
  // and keep synced across all open workspaces.
  useEffect(() => {
    let mounted = true
    loadStoredAutocompletes().then(loaded => {
      if (mounted && loaded && Array.isArray(loaded)) {
        setAutocompletes(loaded)
      }
    }).catch(() => {})

    const handleUpdate = (e) => {
      if (e.detail && Array.isArray(e.detail)) {
        setAutocompletes(e.detail)
      }
    }
    window.addEventListener('spextractor:autocompletes-updated', handleUpdate)
    const handleSettingsUpdated = (e) => {
      if (e.detail) {
        if (e.detail.editorFontSize) {
          setEditorFontSize(e.detail.editorFontSize)
        }
        if (e.detail.defaultRowLimit !== undefined) {
          setMaxRows(e.detail.defaultRowLimit)
        }
        if (e.detail.editorTheme) {
          setEditorTheme(e.detail.editorTheme)
        }
        if (e.detail.editorFontFamily) {
          setFontFamily(e.detail.editorFontFamily)
        }
        if (e.detail.editorShowIndent !== undefined) {
          setShowIndent(e.detail.editorShowIndent)
        }
        if (e.detail.editorShowFolding !== undefined) {
          setShowFolding(e.detail.editorShowFolding)
        }
      }
    }
    window.addEventListener('spextractor:settings-updated', handleSettingsUpdated)
    return () => {
      mounted = false
      window.removeEventListener('spextractor:autocompletes-updated', handleUpdate)
      window.removeEventListener('spextractor:settings-updated', handleSettingsUpdated)
    }
  }, [])

  // Table/column names for autocompletion: loaded once per connection, the first
  // time the Consultas view is actually shown (not when the app starts).
  useEffect(() => {
    if (!visible || schemaLoaded.current) return
    schemaLoaded.current = true
    ;(async () => {
      try {
        const api = await go()
        const cols = await api.ListObjects(workspaceId, 'COLUMN', '', 0)
        setSchema(buildSchema(cols || []))
      } catch { /* autocompletion just stays keyword-only */ }
    })()
  }, [visible])

  // SQL pushed from elsewhere in the app (e.g. generated scripts or "Editar datos" from Tables) opens in a new tab.
  useEffect(() => {
    if (!incomingSql || incomingSql.nonce === lastNonce.current) return
    lastNonce.current = incomingSql.nonce
    const t = createTab({
      sql: incomingSql.text,
      savedSql: '',
      ...(incomingSql.title ? { title: incomingSql.title } : {}),
      showResults: false,
      autoEdit: Boolean(incomingSql.autoEdit),
    })
    setTabs(prev => [...prev, t])
    setActiveId(t.id)
    if (incomingSql.autoRun) {
      setTimeout(() => {
        runQueryRef.current?.(t, incomingSql.text, { forceDiscardGridEdits: true })
      }, 60)
    }
  }, [incomingSql, createTab])

  // Tabs are kept per workspace database: restore the ones saved last time.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const st = await (await go()).LoadQueryState(workspaceId)
        if (cancelled) return
        if (st?.tabs?.length) {
          const restored = st.tabs.map(t => makeTab(1, {
            id: t.id,
            title: t.title || 'Consulta',
            sql: t.sql || '',
            lastSql: t.sql || '',
            savedPath: t.savedPath || t.SavedPath || null,
            savedSql: t.sql || '',
            showResults: false,
          }))
          restored.forEach(t => {
            const n = /^Consulta (\d+)$/.exec(t.title)
            if (n) tabSeqRef.current = Math.max(tabSeqRef.current, Number(n[1]))
          })
          setTabs(restored)
          setActiveId(restored.some(t => t.id === st.activeId) ? st.activeId : restored[0].id)
          lastSaved.current = JSON.stringify({
            tabs: st.tabs.map(t => ({ id: t.id, title: t.title, sql: t.sql, savedPath: t.savedPath || t.SavedPath || '' })),
            activeId: st.activeId,
            closed: st.closed || []
          })
        }
        setClosedTabs((st?.closed || []).map(c => ({
          ...c,
          savedPath: c.savedPath || c.SavedPath || ''
        })))
      } catch { /* start with an empty tab */ }
      if (!cancelled) setStateLoaded(true)
    })()
    return () => { cancelled = true }
  }, [workspaceId])

  // Autosave (debounced) whenever tabs or closed tabs change.
  const pendingSave = useRef(null)
  const flushSave = useCallback(async () => {
    const payload = pendingSave.current
    if (!payload) return
    pendingSave.current = null
    const sig = JSON.stringify(payload)
    if (sig === lastSaved.current) return
    lastSaved.current = sig
    try { await (await go()).SaveQueryState(workspaceId, { ...payload, updatedAt: 0 }) } catch { /* not critical */ }
  }, [workspaceId])

  useEffect(() => {
    if (!stateLoaded) return
    pendingSave.current = {
      tabs: tabs.map(t => ({ id: t.id, title: t.title, sql: t.sql, savedPath: t.savedPath || '' })),
      activeId,
      closed: closedTabs,
    }
    const id = setTimeout(flushSave, 800)
    return () => clearTimeout(id)
  }, [stateLoaded, tabs, activeId, closedTabs, flushSave])

  // Do not lose the last keystrokes when the window closes or the view is replaced.
  useEffect(() => {
    window.addEventListener('beforeunload', flushSave)
    return () => {
      window.removeEventListener('beforeunload', flushSave)
      flushSave()
    }
  }, [flushSave])

  const active = tabs.find(t => t.id === activeId) || tabs[0]
  const activeRef = useRef(active)
  activeRef.current = active

  const showResults = Boolean(active?.showResults)

  const patchTab = useCallback((id, patch) => {
    setTabs(prev => prev.map(t => (t.id === id ? { ...t, ...patch } : t)))
  }, [])

  const toggleResults = useCallback(() => {
    const cur = activeRef.current
    if (!cur) return
    patchTab(cur.id, { showResults: !cur.showResults })
  }, [patchTab])

  const addTab = () => {
    const t = createTab()
    setTabs(prev => [...prev, t])
    setActiveId(t.id)
  }

  const doCloseTab = useCallback((id) => {
    const idx = tabs.findIndex(t => t.id === id)
    if (idx < 0) return
    const closing = tabs[idx]
    // Keep what was written so it can be reopened later.
    if (closing.sql.trim()) {
      setClosedTabs(prev => [
        { id: closing.id, title: closing.title, sql: closing.sql, savedPath: closing.savedPath || '', closedAt: Date.now() },
        ...prev.filter(c => c.id !== closing.id),
      ].slice(0, 50))
    }
    if (tabs.length === 1) {
      tabSeqRef.current = 1
      const fresh = makeTab(1)
      setTabs([fresh])
      setActiveId(fresh.id)
      return
    }
    const next = tabs.filter(t => t.id !== id)
    if (id === activeId) setActiveId(next[Math.max(0, idx - 1)].id)
    setTabs(next)
  }, [tabs, activeId])

  const [tabToClose, setTabToClose] = useState(null)
  const [pendingGridGuard, setPendingGridGuard] = useState(null) // { kind: 'rerun'|'close'|'clear', tab, selection }
  const pendingGridMapRef = useRef({}) // { [tabId]: { [setIndex]: count } }

  const handleTabPendingGridCount = useCallback((tabId, setIndex, count) => {
    const byTab = (pendingGridMapRef.current[tabId] ||= {})
    if ((byTab[setIndex] || 0) === count) return
    byTab[setIndex] = count
    const total = Object.values(byTab).reduce((acc, n) => acc + (n || 0), 0)
    setTabs(prev => prev.map(t => (t.id === tabId && (t.pendingGridEdits || 0) !== total ? { ...t, pendingGridEdits: total } : t)))
  }, [])

  const clearTabPendingMap = useCallback((tabId) => {
    delete pendingGridMapRef.current[tabId]
  }, [])

  const handleCommitResultSet = useCallback((tabId, setIndex, nextSet, statements, updatedRows, durationMs) => {
    setTabs(prev => prev.map(t => {
      if (t.id !== tabId || !t.result?.sets) return t
      const nextSets = t.result.sets.map((s, i) => (i === setIndex ? nextSet : s))
      const prevMsgs = Array.isArray(t.result.messages) ? t.result.messages : []
      const logMsgs = [
        ...(statements || []).map(sql => ({ kind: 'info', text: sql, number: 0, line: 0, proc: '' })),
        {
          kind: 'info',
          text: `Edición en grilla: ${updatedRows} fila(s) actualizada(s) en ${durationMs} ms.`,
          number: 0,
          line: 0,
          proc: '',
        },
      ]
      return {
        ...t,
        result: {
          ...t.result,
          sets: nextSets,
          messages: [...prevMsgs, ...logMsgs],
        },
      }
    }))
  }, [])

  const requestCloseTab = useCallback((id) => {
    const tab = tabs.find(t => t.id === id)
    if (!tab) return
    const currentTab = (tab.id === activeId && editorRef.current)
      ? { ...tab, sql: editorRef.current.state.doc.toString() }
      : tab
    if ((currentTab.pendingGridEdits || 0) > 0) {
      setPendingGridGuard({ kind: 'close', tab: currentTab })
      return
    }
    if (isQueryTabDirty(currentTab)) {
      setTabToClose(currentTab)
    } else {
      clearTabPendingMap(id)
      doCloseTab(id)
    }
  }, [tabs, activeId, doCloseTab, clearTabPendingMap])

  const handleConfirmSaveAndClose = async () => {
    if (!tabToClose) return
    const current = tabsRef.current?.find(t => t.id === tabToClose.id) || tabToClose
    const saved = await handleSave(current)
    if (saved) {
      const idToClose = tabToClose.id
      setTabToClose(null)
      doCloseTab(idToClose)
    }
  }

  const handleConfirmDiscardAndClose = () => {
    if (!tabToClose) return
    const idToClose = tabToClose.id
    setTabToClose(null)
    doCloseTab(idToClose)
  }

  useEffect(() => {
    if (!tabToClose && !pendingGridGuard) return
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        setTabToClose(null)
        setPendingGridGuard(null)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [tabToClose, pendingGridGuard])

  const reopenClosed = (c) => {
    const t = createTab({ title: c.title, sql: c.sql, savedPath: c.savedPath || null, savedSql: c.sql })
    setTabs(prev => [...prev, t])
    setActiveId(t.id)
    setClosedTabs(prev => prev.filter(x => x.id !== c.id))
    setShowClosed(false)
  }

  // Runs the selected text when there is a selection, otherwise the whole editor.
  const runQuery = useCallback(async (tab, selection, opts = {}) => {
    if (!tab || tab.running) return
    const latestTab = tabsRef.current?.find(t => t.id === tab.id) || tab
    if (!opts.forceDiscardGridEdits && (latestTab.pendingGridEdits || 0) > 0) {
      setPendingGridGuard({ kind: 'rerun', tab: latestTab, selection })
      return
    }
    const text = (selection ?? latestTab.sql)
    if (!text.trim()) return
    const nextSeq = (latestTab.resultSeq || 0) + 1
    clearTabPendingMap(latestTab.id)
    patchTab(latestTab.id, {
      running: true,
      error: '',
      result: null,
      resultSeq: nextSeq,
      pendingGridEdits: 0,
      lastSql: text,
      showResults: true,
    })
    try {
      const api = await go()
      // A query with its own TOP/LIMIT/FETCH is left alone; everything else gets the cap.
      const cap = EXPLICIT_LIMIT.test(text) ? 0 : maxRows
      const result = await api.ExecuteQuery(workspaceId, text, cap)
      const hasSets = result?.sets && result.sets.length > 0
      const wantedAutoEdit = Boolean(latestTab.autoEdit)
      patchTab(latestTab.id, {
        result,
        running: false,
        showResults: true,
        activeResultTab: hasSets ? 'results' : 'messages',
        autoEdit: wantedAutoEdit && hasSets && Boolean(result.sets[0]?.editMeta?.editable),
      })
      if (wantedAutoEdit && hasSets && !result.sets[0]?.editMeta?.editable) {
        const reason = result.sets[0]?.editMeta?.reason || 'La tabla no cumple los requisitos para edición directa.'
        showCopyToast(reason, 4200)
      }
    } catch (e) {
      patchTab(latestTab.id, {
        error: e.toString(),
        running: false,
        showResults: true,
        activeResultTab: 'messages',
        autoEdit: false,
      })
    }
  }, [workspaceId, patchTab, maxRows, clearTabPendingMap])

  const currentSelection = () => {
    const view = editorRef.current
    if (!view) return null
    const { from, to } = view.state.selection.main
    return from === to ? null : view.state.sliceDoc(from, to)
  }

  const cancelQuery = async (tab) => {
    try {
      const api = await go()
      await api.CancelQuery(workspaceId)
    } catch { /* ignore */ }
  }

  const clearEditor = (tab, force = false) => {
    if (!force && (tab.pendingGridEdits || 0) > 0) {
      setPendingGridGuard({ kind: 'clear', tab })
      return
    }
    const view = editorRef.current
    if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' } })
    clearTabPendingMap(tab.id)
    patchTab(tab.id, { sql: '', lastSql: '', result: null, error: '', showResults: false, pendingGridEdits: 0, autoEdit: false })
  }

  const handleConfirmDiscardPendingGrid = () => {
    const guard = pendingGridGuard
    if (!guard) return
    setPendingGridGuard(null)
    clearTabPendingMap(guard.tab.id)
    patchTab(guard.tab.id, { pendingGridEdits: 0 })
    if (guard.kind === 'rerun') {
      runQuery(guard.tab, guard.selection, { forceDiscardGridEdits: true })
    } else if (guard.kind === 'clear') {
      clearEditor(guard.tab, true)
    } else if (guard.kind === 'close') {
      if (isQueryTabDirty(guard.tab)) {
        setTabToClose(guard.tab)
      } else {
        doCloseTab(guard.tab.id)
      }
    }
  }

  // Opens an existing .sql file from disk and loads it into a new tab
  const handleOpenSqlFile = useCallback(async () => {
    try {
      const api = await go()
      const res = await api.OpenSqlFile()
      if (!res || !res.path) return
      const t = createTab({
        title: res.name || 'Consulta',
        sql: res.content || '',
        lastSql: res.content || '',
        savedPath: res.path,
        savedSql: res.content || '',
        showResults: false,
      })
      setTabs(prev => [...prev, t])
      setActiveId(t.id)
      setCopyToast(`Abierto: ${res.name}.sql`)
      setTimeout(() => setCopyToast(''), 2500)
    } catch (e) {
      console.error('Error opening SQL file:', e)
    }
  }, [createTab])

  const handleOpenSqlFileRef = useRef(handleOpenSqlFile)
  handleOpenSqlFileRef.current = handleOpenSqlFile

  // "Guardar como…" — always opens the native save dialog
  const handleSaveAs = useCallback(async (tab, customSql) => {
    if (!tab) return false
    const currentTab = tabsRef.current?.find(t => t.id === tab.id) || tab
    const textToSave = customSql !== undefined
      ? customSql
      : ((currentTab.id === activeRef.current?.id && editorRef.current)
        ? editorRef.current.state.doc.toString()
        : currentTab.sql)
    if (!textToSave.trim()) return false
    try {
      const api = await go()
      const path = await api.SaveScript(currentTab.title + '.sql', textToSave)
      if (path) {
        const name = path.split(/[\\/]/).pop().replace(/\.sql$/i, '')
        patchTab(currentTab.id, { savedPath: path, title: name, sql: textToSave, savedSql: textToSave })
        setCopyToast(`Guardado: ${path.split(/[\\/]/).pop()}`)
        setTimeout(() => setCopyToast(''), 2500)
        // Immediately persist state to database store so savedPath is never lost
        try {
          const nextTabs = (tabsRef.current || []).map(t =>
            t.id === currentTab.id
              ? { id: t.id, title: name, sql: textToSave, savedPath: path }
              : { id: t.id, title: t.title, sql: t.sql, savedPath: t.savedPath || '' }
          )
          await api.SaveQueryState(workspaceId, { tabs: nextTabs, activeId, closed: closedTabs, updatedAt: 0 })
          lastSaved.current = JSON.stringify({ tabs: nextTabs, activeId, closed: closedTabs })
        } catch { /* ignore */ }
        return true
      }
      return false
    } catch (e) {
      console.error('SaveAs error:', e)
      return false
    }
  }, [workspaceId, activeId, closedTabs, patchTab])

  // "Guardar" — overwrites existing file silently; opens dialog if new
  const handleSave = useCallback(async (tab) => {
    if (!tab) return false
    const currentTab = tabsRef.current?.find(t => t.id === tab.id) || tab
    const textToSave = (currentTab.id === activeRef.current?.id && editorRef.current)
      ? editorRef.current.state.doc.toString()
      : currentTab.sql
    if (!textToSave.trim()) return false

    if (currentTab.savedPath) {
      try {
        const api = await go()
        await api.WriteFile(currentTab.savedPath, textToSave)
        patchTab(currentTab.id, { sql: textToSave, savedSql: textToSave })
        setCopyToast(`Guardado: ${currentTab.savedPath.split(/[\\/]/).pop()}`)
        setTimeout(() => setCopyToast(''), 2500)
        // Immediately persist state to database store
        try {
          const nextTabs = (tabsRef.current || []).map(t =>
            t.id === currentTab.id
              ? { id: t.id, title: t.title, sql: textToSave, savedPath: currentTab.savedPath }
              : { id: t.id, title: t.title, sql: t.sql, savedPath: t.savedPath || '' }
          )
          await api.SaveQueryState(workspaceId, { tabs: nextTabs, activeId, closed: closedTabs, updatedAt: 0 })
          lastSaved.current = JSON.stringify({ tabs: nextTabs, activeId, closed: closedTabs })
        } catch { /* ignore */ }
        return true
      } catch (e) {
        console.error('Save error:', e)
        return false
      }
    } else {
      return await handleSaveAs(currentTab, textToSave)
    }
  }, [workspaceId, activeId, closedTabs, handleSaveAs, patchTab])

  const handleSaveRef = useRef(handleSave)
  handleSaveRef.current = handleSave

  const handleSaveAsRef = useRef(handleSaveAs)
  handleSaveAsRef.current = handleSaveAs

  const runQueryRef = useRef(runQuery)
  runQueryRef.current = runQuery

  const addTabRef = useRef(addTab)
  addTabRef.current = addTab

  const toggleResultsRef = useRef(toggleResults)
  toggleResultsRef.current = toggleResults

  const onOpenTableDefinitionRef = useRef(onOpenTableDefinition)
  onOpenTableDefinitionRef.current = onOpenTableDefinition

  const onOpenTableRelationsRef = useRef(onOpenTableRelations)
  onOpenTableRelationsRef.current = onOpenTableRelations

  const onOpenTableScriptsRef = useRef(onOpenTableScripts)
  onOpenTableScriptsRef.current = onOpenTableScripts

  const [copyToast, setCopyToast] = useState('')
  const copyToastTimerRef = useRef(null)
  const [editorError, setEditorError] = useState('')

  const showCopyToast = useCallback((msg, durationMs = 1800) => {
    if (!msg) return
    setCopyToast(msg)
    if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current)
    copyToastTimerRef.current = setTimeout(() => setCopyToast(''), durationMs)
  }, [])

  useEffect(() => () => {
    if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current)
  }, [])

  const openQueryInNewTab = useCallback((sqlText, tabTitle, autoRun = false, extra = {}) => {
    const t = createTab({ sql: sqlText, title: tabTitle || 'Consulta', savedSql: '', showResults: false, ...extra })
    setTabs(prev => [...prev, t])
    setActiveId(t.id)
    if (autoRun) {
      setTimeout(() => {
        runQueryRef.current?.(t, sqlText, { forceDiscardGridEdits: true })
      }, 60)
    }
  }, [createTab])

  const handleSelectTop100 = useCallback((target) => {
    if (!target) return
    const clean = stripQuotes(target)
    let sqlText = ''
    if (dbType === 'SQL_SERVER') {
      sqlText = `SELECT TOP 100 * FROM ${clean};`
    } else {
      sqlText = `SELECT * FROM ${clean} LIMIT 100;`
    }
    openQueryInNewTab(sqlText, `TOP 100 ${clean}`, true)
  }, [dbType, openQueryInNewTab])

  const handleEditTableData = useCallback((target) => {
    if (!target) return
    const clean = stripQuotes(target)
    const sqlText = dbType === 'SQL_SERVER'
      ? `SELECT TOP 100 *\nFROM ${clean};`
      : `SELECT *\nFROM ${clean}\nLIMIT 100;`
    openQueryInNewTab(sqlText, `Editar ${clean}`, true, { autoEdit: true })
  }, [dbType, openQueryInNewTab])

  const handleGenerateScript = useCallback(async (target, scriptId) => {
    if (!target) return
    const clean = stripQuotes(target)
    let schema = ''
    let tableName = clean
    if (clean.includes('.')) {
      const parts = clean.split('.')
      schema = parts[0]
      tableName = parts.slice(1).join('.')
    } else {
      schema = dbType === 'POSTGRESQL' ? 'public' : 'dbo'
    }

    try {
      const api = await go()
      const list = await api.GenerateTableScripts(workspaceId, schema, tableName)
      if (list && list.length > 0) {
        const found = list.find(s => s.id === scriptId) || list[0]
        openQueryInNewTab(found.sql, `${tableName} (${found.label})`, false)
      } else {
        openQueryInNewTab(`-- No se pudieron generar scripts para ${clean}`, clean, false)
      }
    } catch (e) {
      console.error(e)
    }
  }, [workspaceId, dbType, openQueryInNewTab])

  const handleCopyName = useCallback((target) => {
    if (!target) return
    const clean = stripQuotes(target)
    try {
      navigator.clipboard?.writeText(clean)
      setCopyToast(`Copiado: ${clean}`)
      setTimeout(() => setCopyToast(''), 1800)
    } catch { /* ignore */ }
  }, [])

  const getTargetIdentifier = useCallback(() => {
    let text = currentSelection()
    if (!text && editorRef.current) {
      const view = editorRef.current
      const { head } = view.state.selection.main
      text = getIdentifierAtCursor(view.state, head)
    }
    return text ? stripQuotes(text) : ''
  }, [])

  // F5 executes query; Ctrl+N opens a new query tab (prevents WebView2 reload / new window)
  useEffect(() => {
    if (!visible) return

    const handleKeyDown = (e) => {
      const wasHandledByEditor = e.defaultPrevented || editorRef.current?.hasFocus
      if (e.key === 'F5') {
        e.preventDefault()
        const cur = activeRef.current
        if (!wasHandledByEditor && cur && !cur.running && cur.sql?.trim()) {
          runQueryRef.current?.(cur, currentSelection())
        }
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault()
        addTabRef.current?.()
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault()
        handleOpenSqlFileRef.current?.()
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault()
        handleSaveRef.current?.(activeRef.current)
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault()
        if (!editorRef.current?.hasFocus) {
          toggleResultsRef.current?.()
        }
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault()
        if (!wasHandledByEditor) {
          const target = getTargetIdentifier()
          if (target) handleSelectTop100(target)
        }
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault()
        if (!wasHandledByEditor) {
          const target = getTargetIdentifier()
          if (target) onOpenTableRelationsRef.current?.(target)
        }
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'c' || e.key === 'C')) {
        if (e.defaultPrevented || resultsContainerRef.current?.contains(document.activeElement)) return
        e.preventDefault()
        if (!wasHandledByEditor) {
          const target = getTargetIdentifier()
          if (target) handleCopyName(target)
        }
      } else if (e.altKey && (e.key === 'F1' || e.code === 'F1')) {
        e.preventDefault()
        if (!wasHandledByEditor) {
          const target = getTargetIdentifier()
          if (target) onOpenTableDefinitionRef.current?.(target)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [visible, getTargetIdentifier, handleSelectTop100, handleCopyName])

  return (
    <div ref={workspaceRef} className="flex-1 flex flex-col overflow-hidden">
      {/* Tab bar */}
      <div className="flex items-center gap-1 px-3 pt-2 border-b border-surface-600 flex-shrink-0 overflow-x-auto"
           style={{ background: 'rgba(11,16,26,0.8)' }}>
        {tabs.map(t => (
          <div
            key={t.id}
            onClick={() => setActiveId(t.id)}
            onContextMenu={(e) => { e.preventDefault(); setTabMenu({ x: e.clientX, y: e.clientY, tabId: t.id }) }}
            className={clsx(
              'group flex items-center gap-2 px-3 py-1.5 rounded-t-lg text-xs font-medium cursor-pointer select-none whitespace-nowrap transition-colors',
              t.id === activeId
                ? 'text-brand-light bg-surface-900 border border-surface-600 border-b-transparent -mb-px'
                : 'text-slate-500 hover:text-slate-300 hover:bg-surface-700/40'
            )}
          >
            <Table2 className="w-3.5 h-3.5" />
            {t.title}
            {isQueryTabDirty(t) && (
              <span className="w-1.5 h-1.5 rounded-full bg-white flex-shrink-0 opacity-80" title="Cambios sin guardar" />
            )}
            {tabs.length > 1 && (
              <button
                onClick={e => { e.stopPropagation(); requestCloseTab(t.id) }}
                className="p-0.5 rounded hover:bg-red-500/20 hover:text-red-400 text-slate-600"
                title="Cerrar pestaña"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
        <button
          onClick={addTab}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setPlusMenu({ x: e.clientX, y: e.clientY })
          }}
          className="p-1.5 rounded text-slate-500 hover:text-brand-light hover:bg-surface-700/50 mb-0.5"
          title="Nueva pestaña de consulta (Ctrl+N) · Clic derecho para abrir .sql"
        >
          <Plus className="w-4 h-4" />
        </button>
        <div className="flex-1" />
        {connLabel && (
          <span className="text-[10px] text-slate-600 px-2 whitespace-nowrap">Conectado a {connLabel}</span>
        )}
      </div>

      {active && (
        <>
          {/* Toolbar */}
          <div className="flex items-center gap-2 px-3 py-2 flex-shrink-0">
            <button
              onClick={() => runQuery(active, currentSelection())}
              disabled={active.running || !active.sql.trim()}
              className="btn-primary text-xs py-1.5 px-3"
              title="Ejecutar (F5). Si hay texto seleccionado, ejecuta solo la selección"
            >
              {active.running
                ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                : <Play className="w-3.5 h-3.5" />}
              Ejecutar
            </button>
            {active.running && (
              <button onClick={() => cancelQuery(active)} className="btn-danger text-xs py-1.5 px-3">
                <Ban className="w-3.5 h-3.5" />
                Cancelar
              </button>
            )}
            <button onClick={() => clearEditor(active)} className="btn-secondary text-xs py-1.5 px-3">
              <Trash2 className="w-3.5 h-3.5" />
              Limpiar
            </button>
            <button
              onClick={() => setShowHistory(true)}
              className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
              title="Historial de consultas ejecutadas en esta base de datos"
            >
              <History className="w-3.5 h-3.5 text-sky-300" />
              Historial
            </button>
            <div className="relative">
              <button
                onClick={() => setShowClosed(v => !v)}
                disabled={closedTabs.length === 0}
                className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
                title="Pestañas cerradas recientemente"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Cerradas
                {closedTabs.length > 0 && (
                  <span className="px-1.5 rounded-full text-[10px] bg-sky-400/20 text-sky-300 font-mono font-bold">{closedTabs.length}</span>
                )}
              </button>
              {showClosed && closedTabs.length > 0 && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowClosed(false)} />
                  <div className="absolute left-0 top-full mt-1 z-40 w-80 max-h-80 overflow-auto rounded-xl border border-surface-600 shadow-2xl shadow-black/60 py-1"
                       style={{ background: '#111B2C' }}>
                    {closedTabs.map(c => (
                      <button key={c.id} onClick={() => reopenClosed(c)}
                              className="w-full text-left px-3 py-1.5 hover:bg-surface-700/50 block">
                        <span className="block text-xs text-slate-200 truncate">{c.title}</span>
                        <span className="block text-[10px] font-mono text-slate-500 truncate">{c.sql.replace(/\s+/g, ' ').slice(0, 70)}</span>
                      </button>
                    ))}
                    <button onClick={() => { setClosedTabs([]); setShowClosed(false) }}
                            className="w-full text-left px-3 py-1.5 text-[11px] text-slate-500 hover:text-red-400 border-t border-surface-700/60">
                      Vaciar lista
                    </button>
                  </div>
                </>
              )}
            </div>
            {/* Zoom text control for Editor */}
            <div
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-surface-800/80 border border-surface-600/70 text-slate-400 select-none"
              title="Zoom del editor: Ctrl + Rueda del ratón sobre el editor o Ctrl +/- (clic para reiniciar a 100%)"
            >
              <span className="text-[10px] text-slate-500 font-medium px-0.5">Editor</span>
              <button
                onClick={() => changeEditorFontSize(-1)}
                disabled={editorFontSize <= MIN_FONT_SIZE}
                className="hover:text-white px-1 text-xs font-bold disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                title="Reducir texto del editor (Ctrl -)"
              >
                −
              </button>
              <button
                onClick={resetEditorFontSize}
                className="font-mono text-[11px] hover:text-brand-light px-1 transition-colors min-w-[36px] text-center"
                title="Reiniciar tamaño a 100% (12px)"
              >
                {Math.round((editorFontSize / DEFAULT_FONT_SIZE) * 100)}%
              </button>
              <button
                onClick={() => changeEditorFontSize(1)}
                disabled={editorFontSize >= MAX_FONT_SIZE}
                className="hover:text-white px-1 text-xs font-bold disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                title="Aumentar texto del editor (Ctrl +)"
              >
                +
              </button>
            </div>

            <BookmarkToolbar sql={active.sql} positions={active.bookmarks} viewRef={editorRef} />
            <div className="flex-1" />
            <span className="text-[10px] text-slate-600">F5 ejecuta · selección = solo eso · Ctrl+R resultados</span>
          </div>

          {editorError && <div role="alert" className="text-xs text-red-300 px-3 py-1">{editorError}</div>}
          {/* Editor */}
          <div ref={editorContainerRef} className={clsx('px-3', showResults ? 'flex-shrink-0' : 'flex-1 overflow-hidden pb-3 min-h-0')}>
            <div
              className={clsx('rounded-lg overflow-hidden', showResults ? 'resize-y' : 'h-full')}
              style={{
                ...(showResults ? { height: 176, minHeight: 80 } : { height: '100%' }),
                border: '1px solid rgba(36,51,80,0.8)',
              }}
            >
              <SqlEditor
                key={active.id}
                value={active.sql}
                openedSql={active.openedSql}
                bookmarks={active.bookmarks}
                onBookmarksChange={bookmarks => patchTab(active.id, { bookmarks })}
                procedures={procedures}
                onOpenProcedure={onOpenProcedure}
                onChange={sqlText => patchTab(active.id, { sql: sqlText })}
                dbType={dbType}
                schema={schema}
                autocompletes={autocompletes}
                fontSize={editorFontSize}
                fontFamily={fontFamily}
                editorTheme={editorTheme}
                showIndent={showIndent}
                showFolding={showFolding}
                viewRef={editorRef}
                onEditorError={setEditorError}
                onSave={() => handleSaveRef.current?.(active)}
                onOpenSql={handleOpenSqlFile}
                onRun={selection => runQuery(active, selection)}
                onAltF1={table => onOpenTableDefinition?.(table)}
                onSelectTop100={handleSelectTop100}
                onEditTableData={handleEditTableData}
                onOpenRelations={table => onOpenTableRelations?.(table)}
                onOpenScripts={table => onOpenTableScripts?.(table)}
                onGenerateScript={handleGenerateScript}
                onCopyName={handleCopyName}
                onToggleResults={toggleResults}
              />
            </div>
          </div>

          {/* Results */}
          <div ref={resultsContainerRef} className={clsx('flex-1 overflow-hidden px-3 pb-3 pt-1', !showResults && 'hidden')}>
            <ResultArea
              tab={active}
              workspaceId={workspaceId}
              dbType={dbType}
              editorTheme={editorTheme}
              fontFamily={fontFamily}
              fontSize={resultsFontSize}
              changeResultsFontSize={changeResultsFontSize}
              resetResultsFontSize={resetResultsFontSize}
              onChangeActiveTab={(tabName) => patchTab(active.id, { activeResultTab: tabName })}
              onInsertScript={set => setInsertTarget({ set, sql: active.lastSql || active.sql })}
              onExportCsv={setCsvTarget}
              onOpenCell={setViewer}
              onOpenInQuery={onOpenInQuery}
              onCopyFeedback={showCopyToast}
              onConsumeAutoEdit={() => patchTab(active.id, { autoEdit: false })}
              onCommitResultSet={(setIndex, nextSet, statements, updatedRows, durationMs) =>
                handleCommitResultSet(active.id, setIndex, nextSet, statements, updatedRows, durationMs)
              }
              onPendingEditsCountChange={(setIndex, count) =>
                handleTabPendingGridCount(active.id, setIndex, count)
              }
            />
          </div>
        </>
      )}

      

      {/* Result exports */}
      {csvTarget && <CsvExportModal set={csvTarget} onClose={() => setCsvTarget(null)} />}
      {insertTarget && (
        <InsertScriptModal
          workspaceId={workspaceId}
          set={insertTarget.set}
          sql={insertTarget.sql}
          dbType={dbType}
          onClose={() => setInsertTarget(null)}
          onOpenInQuery={onOpenInQuery}
        />
      )}

      {/* Query history */}
      {showHistory && (
        <QueryHistoryModal
          workspaceId={workspaceId}
          dbLabel={connLabel || 'esta base de datos'}
          onClose={() => setShowHistory(false)}
          onOpen={(sqlText, autoRun) => {
            setShowHistory(false)
            openQueryInNewTab(sqlText, titleFromSql(sqlText), autoRun)
          }}
        />
      )}

      {/* JSON / XML cell viewer */}
      {viewer && (
        <StructuredViewerModal
          value={viewer.value}
          hint={viewer.hint}
          subtitle={viewer.subtitle}
          onClose={() => setViewer(null)}
        />
      )}

      {/* New tab menu (right-click on + button) */}
      {plusMenu && (
        <NewTabContextMenu
          x={plusMenu.x}
          y={plusMenu.y}
          onClose={() => setPlusMenu(null)}
          onOpenSql={() => { setPlusMenu(null); handleOpenSqlFile() }}
          onNewTab={() => { setPlusMenu(null); addTab() }}
        />
      )}

      {/* Tab context menu (right-click on tab) */}
      {tabMenu && (
        <TabContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          tab={tabs.find(t => t.id === tabMenu.tabId)}
          onClose={() => setTabMenu(null)}
          onSave={(tab) => { setTabMenu(null); handleSaveRef.current?.(tab) }}
          onSaveAs={(tab) => { setTabMenu(null); handleSaveAsRef.current?.(tab) }}
          onCloseTab={(tab) => { setTabMenu(null); requestCloseTab(tab.id) }}
        />
      )}

      {/* Copy Toast feedback */}
      {copyToast && (
        <div className="fixed bottom-4 right-4 z-50 bg-[#18191a] border border-brand-accent/70 text-white text-xs px-3 py-1.5 rounded-lg shadow-xl flex items-center gap-2 pointer-events-none transition-all">
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span>{copyToast}</span>
        </div>
      )}

      {/* Confirm discard pending grid edits before re-running / clearing / closing tab */}
      {pendingGridGuard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="glass rounded-2xl w-[460px] max-w-[95vw] overflow-hidden shadow-2xl shadow-black/60 animate-slide-up border border-surface-600">
            <div className="flex items-center gap-3 px-6 py-4 border-b border-surface-600">
              <div className="p-2 rounded-lg bg-amber-500/20 border border-amber-500/30">
                <AlertCircle className="w-5 h-5 text-amber-400" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-white">Cambios pendientes en la grilla</h2>
                <p className="text-xs text-slate-400 mt-0.5 truncate" title={pendingGridGuard.tab.title}>
                  {pendingGridGuard.tab.title} · {pendingGridGuard.tab.pendingGridEdits} celda(s) sin guardar
                </p>
              </div>
            </div>
            <div className="px-6 py-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                Tienes modificaciones pendientes en la grilla que aún no se han guardado en la base de datos. Si continúas, esos cambios se descartarán.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 px-6 py-3 border-t border-surface-600 bg-surface-900/40">
              <button
                type="button"
                onClick={() => setPendingGridGuard(null)}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                Volver a la grilla
              </button>
              <button
                type="button"
                onClick={handleConfirmDiscardPendingGrid}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 hover:text-white hover:bg-red-500/20 border border-red-500/30 transition-colors"
              >
                Descartar y continuar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm close tab with unsaved changes */}
      {tabToClose && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="glass rounded-2xl w-[440px] max-w-[95vw] overflow-hidden shadow-2xl shadow-black/60 animate-slide-up border border-surface-600">
            <div className="flex items-center gap-3 px-6 py-4 border-b border-surface-600">
              <div className="p-2 rounded-lg bg-amber-500/20 border border-amber-500/30">
                <AlertCircle className="w-5 h-5 text-amber-400" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-white">¿Guardar cambios?</h2>
                <p className="text-xs text-slate-400 mt-0.5 truncate" title={tabToClose.title}>
                  {tabToClose.title}
                </p>
              </div>
            </div>

            <div className="px-6 py-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                La consulta tiene cambios sin guardar. Si la cierras sin guardar, los cambios se perderán.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-3 border-t border-surface-600 bg-surface-900/40">
              <button
                type="button"
                onClick={() => setTabToClose(null)}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDiscardAndClose}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 hover:text-white hover:bg-red-500/20 border border-red-500/30 transition-colors"
              >
                No guardar
              </button>
              <button
                type="button"
                onClick={handleConfirmSaveAndClose}
                className="btn-primary text-xs py-1.5 px-3"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function ResultArea({
  tab,
  workspaceId = '1',
  dbType = 'SQL_SERVER',
  editorTheme = 'one-dark',
  fontFamily = 'Consolas',
  fontSize,
  changeResultsFontSize,
  resetResultsFontSize,
  onChangeActiveTab,
  onInsertScript,
  onExportCsv,
  onOpenCell,
  onOpenInQuery,
  onCopyFeedback,
  onConsumeAutoEdit,
  onCommitResultSet,
  onPendingEditsCountChange,
}) {
  const [copiedMessages, setCopiedMessages] = useState(false)

  if (tab.running) {
    return (
      <div className="flex items-center justify-center h-full gap-3 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-brand-light" />
        <span className="text-sm">Ejecutando consulta…</span>
      </div>
    )
  }

  if (!tab.result && !tab.error) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2 text-slate-600">
        <Table2 className="w-8 h-8 opacity-40" />
        <span className="text-xs">Los resultados aparecerán aquí.</span>
      </div>
    )
  }

  const { message = '', durationMs = 0 } = tab.result || {}
  const sets = tab.result?.sets ?? []
  const messages = tab.result?.messages ?? []
  const activeTab = tab.activeResultTab || (sets.length > 0 ? 'results' : 'messages')

  const handleCopyMessages = () => {
    const lines = []
    if (tab.error) lines.push(tab.error)
    if (messages && messages.length > 0) {
      messages.forEach(m => lines.push(m.text))
    }
    if (message) lines.push(message)
    if (durationMs > 0) lines.push(`Tiempo de ejecución: ${durationMs} ms`)
    const text = lines.join('\n')
    try {
      navigator.clipboard?.writeText(text)
      setCopiedMessages(true)
      setTimeout(() => setCopiedMessages(false), 1500)
    } catch { /* ignore */ }
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Top tabs and control bar */}
      <div className="flex items-center gap-1 border-b border-surface-600 pb-1 mb-2 flex-shrink-0">
        {/* Tab Resultados */}
        <button
          type="button"
          onClick={() => onChangeActiveTab?.('results')}
          className={clsx(
            'flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors select-none',
            activeTab === 'results'
              ? 'text-sky-300 bg-surface-700/80 border border-surface-600 shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-surface-800/60'
          )}
        >
          <Table2 className="w-3.5 h-3.5" />
          <span>Resultados</span>
          {sets.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-sky-400/20 text-sky-300 font-mono font-bold">
              {sets.length}
            </span>
          )}
        </button>

        {/* Tab Mensajes */}
        <button
          type="button"
          onClick={() => onChangeActiveTab?.('messages')}
          className={clsx(
            'flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors select-none',
            activeTab === 'messages'
              ? 'text-sky-300 bg-surface-700/80 border border-surface-600 shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-surface-800/60'
          )}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Mensajes</span>
          {tab.error ? (
            <span className="w-2 h-2 rounded-full bg-red-400" title="Error" />
          ) : messages.length > 0 ? (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-700 text-slate-300 font-mono font-bold">
              {messages.length}
            </span>
          ) : null}
        </button>

        <div className="flex-1" />

        {/* Execution duration and summary */}
        <div className="flex items-center gap-3 text-xs text-slate-400 mr-2 flex-shrink-0">
          {message && <span className="truncate max-w-[280px] hidden sm:inline" title={message}>{message}</span>}
          <span className="flex items-center gap-1 text-[11px] text-slate-400 font-mono">
            <Clock className="w-3 h-3 text-slate-500" />
            {durationMs} ms
          </span>
        </div>

        {/* Zoom control for Results */}
        <div
          className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-surface-800/80 border border-surface-600/70 text-slate-400 select-none flex-shrink-0"
          title="Zoom de resultados: Ctrl + Rueda sobre resultados o Ctrl +/-"
        >
          <span className="text-[10px] text-slate-500 font-medium px-0.5">Resultados</span>
          <button
            onClick={() => changeResultsFontSize?.(-1)}
            disabled={fontSize <= MIN_FONT_SIZE}
            className="hover:text-white px-1 text-xs font-bold disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Reducir tamaño (Ctrl -)"
          >
            −
          </button>
          <button
            onClick={resetResultsFontSize}
            className="font-mono text-[11px] hover:text-brand-light px-1 transition-colors min-w-[36px] text-center"
            title="Reiniciar tamaño a 100% (12px)"
          >
            {Math.round((fontSize / DEFAULT_FONT_SIZE) * 100)}%
          </button>
          <button
            onClick={() => changeResultsFontSize?.(1)}
            disabled={fontSize >= MAX_FONT_SIZE}
            className="hover:text-white px-1 text-xs font-bold disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            title="Aumentar tamaño (Ctrl +)"
          >
            +
          </button>
        </div>
      </div>

      {/* Tab content area */}
      <div className="flex-1 overflow-hidden min-h-0">
        {activeTab === 'results' ? (
          tab.error ? (
            <div className="flex flex-col items-center justify-center h-full p-6 text-center text-slate-500 bg-surface-900/40 rounded-xl border border-surface-600/50">
              <AlertCircle className="w-8 h-8 text-red-400 mb-2" />
              <p className="text-xs text-red-300 font-medium">La ejecución terminó con error</p>
              <button
                type="button"
                onClick={() => onChangeActiveTab?.('messages')}
                className="mt-2 text-xs text-sky-400 hover:text-sky-300 hover:underline"
              >
                Ver mensaje de error en la pestaña Mensajes →
              </button>
            </div>
          ) : sets.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full p-6 text-center text-slate-500 bg-surface-900/40 rounded-xl border border-surface-600/50">
              <Table2 className="w-8 h-8 opacity-40 mb-2" />
              <p className="text-xs text-slate-300 font-medium">No se devolvieron conjuntos de datos</p>
              <p className="text-[11px] text-slate-500 mt-1">La instrucción ejecutada no genera resultados tabulares.</p>
              <button
                type="button"
                onClick={() => onChangeActiveTab?.('messages')}
                className="mt-2 text-xs text-sky-400 hover:text-sky-300 hover:underline"
              >
                Ver mensajes de ejecución ({message || 'Comando completado'}) →
              </button>
            </div>
          ) : (
            <div className="flex flex-col h-full gap-2 overflow-auto">
              {sets.map((set, i) => (
                <ResultGrid
                  key={`${tab.id || 'tab'}-${i}`}
                  datasetKey={`${tab.id || 'tab'}:${tab.resultSeq || 0}:${i}`}
                  workspaceId={workspaceId}
                  dbType={dbType}
                  editorTheme={editorTheme}
                  fontFamily={fontFamily}
                  set={set}
                  index={i}
                  total={sets.length}
                  fontSize={fontSize}
                  autoEdit={Boolean(tab.autoEdit) && i === 0}
                  onConsumeAutoEdit={onConsumeAutoEdit}
                  onInsertScript={onInsertScript}
                  onExportCsv={onExportCsv}
                  onOpenCell={onOpenCell}
                  onOpenInQuery={onOpenInQuery}
                  onCopyFeedback={onCopyFeedback}
                  onCommitResultSet={onCommitResultSet}
                  onPendingEditsCountChange={onPendingEditsCountChange}
                />
              ))}
            </div>
          )
        ) : (
          /* Mensajes Tab */
          <div className="flex flex-col h-full overflow-hidden rounded-xl border border-surface-600/70 bg-[#0d1420]">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-surface-700/60 bg-surface-800/40 text-[10px] text-slate-400 select-none flex-shrink-0">
              <span className="font-semibold uppercase tracking-wider text-slate-400">Salida de mensajes</span>
              <button
                type="button"
                onClick={handleCopyMessages}
                className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-surface-700/60 hover:text-white text-slate-400 transition-colors"
                title="Copiar todos los mensajes al portapapeles"
              >
                {copiedMessages ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedMessages ? 'Copiado' : 'Copiar mensajes'}</span>
              </button>
            </div>

            <div
              className="flex-1 overflow-auto p-3 font-mono leading-relaxed select-text"
              style={{ fontSize: `${fontSize}px` }}
            >
              {tab.error && (
                <div className="text-red-400 mb-2 font-mono whitespace-pre-wrap">
                  {tab.error}
                </div>
              )}

              {messages.length > 0 && (
                <div className="space-y-1 mb-2 font-mono">
                  {messages.map((msg, i) => (
                    <div
                      key={i}
                      className={clsx(
                        'whitespace-pre-wrap font-mono',
                        msg.kind === 'error' ? 'text-red-400' : 'text-slate-300'
                      )}
                    >
                      {msg.text}
                    </div>
                  ))}
                </div>
              )}

              {message && (
                <div className="text-slate-400 font-mono whitespace-pre-wrap">
                  {message}
                </div>
              )}

              <div className="text-slate-500 mt-2 text-[11px] font-mono border-t border-surface-800/60 pt-1.5">
                Tiempo de finalización: {new Date().toLocaleTimeString()} · Duración: {durationMs} ms
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const MIN_GRID_HEIGHT = 80
const EMPTY_LIST = Object.freeze([])

function ResultGrid({
  datasetKey,
  workspaceId = '1',
  dbType = 'SQL_SERVER',
  editorTheme = 'one-dark',
  fontFamily = 'Consolas',
  set,
  index,
  total,
  fontSize,
  autoEdit = false,
  onConsumeAutoEdit,
  onInsertScript,
  onExportCsv,
  onOpenCell,
  onOpenInQuery,
  onCopyFeedback,
  onCommitResultSet,
  onPendingEditsCountChange,
}) {
  const columns = set.columns || EMPTY_LIST
  const rows = set.rows || EMPTY_LIST
  const types = set.types || EMPTY_LIST
  const editMeta = set.editMeta || null
  const canEdit = Boolean(editMeta?.editable && rows.length > 0)

  const [height, setHeight] = useState(null) // null = automatic (up to 45% of the window)
  const [selSummary, setSelSummary] = useState(null)
  const [editMode, setEditMode] = useState(() => Boolean(autoEdit && editMeta?.editable))
  const [pendingEdits, setPendingEdits] = useState(() => createEmptyPendingEdits())
  const [savingEdits, setSavingEdits] = useState(false)
  const [editError, setEditError] = useState('')
  const [errorRow, setErrorRow] = useState(-1)
  const [sqlPreviewReq, setSqlPreviewReq] = useState(null)
  const [confirmExitEdit, setConfirmExitEdit] = useState(false)

  const boxRef = useRef(null)
  const tableRef = useRef(null)
  const gridId = useId()

  const pendingSummary = useMemo(() => getPendingSummary(pendingEdits), [pendingEdits])

  // Reset edit session state whenever a new query execution arrives.
  useEffect(() => {
    const startEditing = Boolean(autoEdit && editMeta?.editable)
    setEditMode(startEditing)
    setPendingEdits(createEmptyPendingEdits())
    setSavingEdits(false)
    setEditError('')
    setErrorRow(-1)
    setSqlPreviewReq(null)
    setConfirmExitEdit(false)
    if (startEditing) {
      onConsumeAutoEdit?.()
    }
  }, [datasetKey])

  // If autoEdit activates after mount on the same datasetKey, turn on editMode.
  useEffect(() => {
    if (autoEdit && editMeta?.editable && !editMode) {
      setEditMode(true)
      onConsumeAutoEdit?.()
    }
  }, [autoEdit, editMeta?.editable, editMode, onConsumeAutoEdit])

  // Keep parent tab informed of pending grid edit count for close/re-run guards.
  useEffect(() => {
    onPendingEditsCountChange?.(index, pendingSummary.cellCount)
  }, [index, pendingSummary.cellCount, onPendingEditsCountChange])

  useEffect(() => () => {
    onPendingEditsCountChange?.(index, 0)
  }, [index, onPendingEditsCountChange])

  // Drag the bottom edge to resize this result set, like Management Studio.
  const startResize = (e) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = boxRef.current?.getBoundingClientRect().height || 300
    const move = (ev) => setHeight(Math.max(MIN_GRID_HEIGHT, startH + ev.clientY - startY))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.userSelect = ''
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const handleCellChange = useCallback((r, c, nextVal) => {
    const origVal = rows[r]?.[c] ?? null
    setPendingEdits(prev => setPendingEdit(prev, r, c, origVal, nextVal))
    setEditError('')
    setErrorRow(prev => (prev === r ? -1 : prev))
  }, [rows])

  const handleRevertCell = useCallback((r, c) => {
    setPendingEdits(prev => revertPendingCell(prev, r, c))
    setEditError('')
    setErrorRow(prev => (prev === r ? -1 : prev))
  }, [])

  const handleRevertRow = useCallback((r) => {
    setPendingEdits(prev => revertPendingRow(prev, r))
    setEditError('')
    setErrorRow(prev => (prev === r ? -1 : prev))
  }, [])

  const handleDiscardAll = useCallback(() => {
    setPendingEdits(createEmptyPendingEdits())
    setEditError('')
    setErrorRow(-1)
    setSqlPreviewReq(null)
  }, [])

  const handleToggleEditMode = () => {
    if (!editMode) {
      if (!canEdit) return
      setEditMode(true)
      setEditError('')
      setErrorRow(-1)
      return
    }
    if (pendingSummary.cellCount > 0) {
      setConfirmExitEdit(true)
      return
    }
    setEditMode(false)
    setEditError('')
    setErrorRow(-1)
  }

  const handleOpenSqlPreview = () => {
    if (pendingSummary.cellCount === 0) return
    try {
      const req = buildApplyRequest(editMeta, rows, pendingEdits)
      setSqlPreviewReq(req)
    } catch (e) {
      setEditError(e?.message || String(e))
    }
  }

  const handleSaveChanges = async () => {
    if (savingEdits || pendingSummary.cellCount === 0) return
    let req
    try {
      req = buildApplyRequest(editMeta, rows, pendingEdits)
    } catch (e) {
      setEditError(e?.message || String(e))
      return
    }

    setSavingEdits(true)
    setEditError('')
    setErrorRow(-1)
    try {
      const api = await go()
      const resp = await api.ApplyGridEdits(workspaceId, req)
      if (!resp?.applied) {
        setEditError(resp?.error || 'No se pudieron guardar los cambios.')
        setErrorRow(typeof resp?.errorRow === 'number' ? resp.errorRow : -1)
        return
      }
      const nextSet = applyCommittedUpdates(set, pendingEdits, resp.refreshed || [])
      onCommitResultSet?.(index, nextSet, resp.statements || [], resp.updatedRows || req.rows.length, resp.durationMs || 0)
      setPendingEdits(createEmptyPendingEdits())
      setEditError('')
      setErrorRow(-1)
      onCopyFeedback?.(
        `Guardado: ${resp.updatedRows} fila${resp.updatedRows === 1 ? '' : 's'} actualizada${resp.updatedRows === 1 ? '' : 's'} (${resp.durationMs} ms)`,
        2600
      )
    } catch (e) {
      setEditError(e?.toString?.() || String(e))
    } finally {
      setSavingEdits(false)
    }
  }

  const selLabel = selSummary?.cellCount > 0 ? formatSelectionLabel(selSummary) : ''
  const targetLabel = editMeta?.schema ? `${editMeta.schema}.${editMeta.table}` : (editMeta?.table || '')
  const keyBadgeLabel = editMeta?.keyColumns?.length
    ? `${editMeta.keyKind === 'UNIQUE_INDEX' ? 'UNIQUE' : 'PK'}: ${editMeta.keyColumns.join(', ')}`
    : ''
  const editButtonTooltip = editMode
    ? 'Salir del modo edición'
    : canEdit
    ? `Activar edición en grilla (${targetLabel}${keyBadgeLabel ? ` · ${keyBadgeLabel}` : ''})`
    : (editMeta?.reason || (rows.length === 0 ? 'No hay filas para editar.' : 'Solo disponible para SELECT de una sola tabla con llave primaria o índice único.'))

  const effectiveSetForExport = useMemo(
    () => (pendingSummary.cellCount > 0 ? { ...set, rows: buildEffectiveRows(rows, pendingEdits) } : set),
    [set, rows, pendingEdits, pendingSummary.cellCount]
  )

  return (
    <div className="flex flex-col flex-shrink-0">
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        {total > 1 && (
          <span className="text-[10px] text-slate-500">Resultado {index + 1} · {rows.length} fila(s)</span>
        )}
        {selLabel && (
          <span className="text-[11px] px-2 py-0.5 rounded-md bg-brand-dark/35 border border-brand-accent/50 text-brand-light font-medium select-none">
            {selLabel}
          </span>
        )}
        {editMeta && !editMeta.editable && editMeta.missingKeyColumns?.length > 0 && (
          <span
            className="text-[11px] px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300/90 select-none"
            title={editMeta.reason}
          >
            Incluye PK ({editMeta.missingKeyColumns.join(', ')}) para editar
          </span>
        )}
        <div className="flex-1" />
        {selSummary?.cellCount > 0 && (
          <button
            type="button"
            data-grid-keep-selection={gridId}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => tableRef.current?.copySelection({ includeHeaders: false })}
            className="btn-secondary text-[11px] py-1 px-2 text-brand-light border-brand-accent/50"
            title="Copiar celdas o filas seleccionadas (Ctrl+C · Ctrl+Shift+C con encabezados)"
          >
            <Copy className="w-3 h-3" />
            Copiar selección
          </button>
        )}
        {editMeta && (
          <button
            type="button"
            onClick={handleToggleEditMode}
            disabled={!editMode && !canEdit}
            className={clsx(
              'text-[11px] py-1 px-2.5 rounded-lg font-medium inline-flex items-center gap-1.5 border transition-colors select-none',
              editMode
                ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                : canEdit
                ? 'btn-secondary hover:border-amber-400/50 hover:text-amber-200'
                : 'bg-surface-800/50 border-surface-700/70 text-slate-500 opacity-55 cursor-not-allowed'
            )}
            title={editButtonTooltip}
          >
            <Pencil className="w-3 h-3" />
            {editMode ? 'Editando' : 'Editar'}
          </button>
        )}
        <button
          onClick={() => onInsertScript?.(effectiveSetForExport)}
          disabled={rows.length === 0}
          className="btn-secondary text-[11px] py-1 px-2"
          title="Generar un script INSERT con las filas de este resultado"
        >
          <FileCode2 className="w-3 h-3" />
          Script As Insert
        </button>
        <button
          onClick={() => onExportCsv?.(effectiveSetForExport)}
          disabled={rows.length === 0 || !onExportCsv}
          className="btn-secondary text-[11px] py-1 px-2"
          title="Exportar las filas de este resultado a CSV"
        >
          <FileSpreadsheet className="w-3 h-3" />
          Exportar CSV
        </button>
      </div>

      {/* Edit Mode Toolbar */}
      {editMode && editMeta?.editable && (
        <div
          data-grid-keep-selection={gridId}
          className="flex flex-wrap items-center gap-2 px-3 py-1.5 mb-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-amber-200">
            <Pencil className="w-3 h-3 text-amber-400" />
            {targetLabel}
          </span>
          {keyBadgeLabel && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-900/70 border border-amber-500/30 font-mono text-[10px] text-amber-300">
              <KeyRound className="w-2.5 h-2.5" />
              {keyBadgeLabel}
            </span>
          )}
          <span className="text-[10px] text-slate-400 hidden lg:inline">
            Doble clic / F2 edita · Vacío = NULL · &apos;&apos; = vacío · Esc cancela
          </span>
          <div className="flex-1" />
          {pendingSummary.cellCount > 0 ? (
            <>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200">
                {pendingSummary.cellCount} cambio{pendingSummary.cellCount === 1 ? '' : 's'} ({pendingSummary.rowCount} fila{pendingSummary.rowCount === 1 ? '' : 's'})
              </span>
              <button
                type="button"
                onClick={handleOpenSqlPreview}
                disabled={savingEdits}
                className="btn-secondary text-[11px] py-1 px-2"
                title="Previsualizar las sentencias UPDATE antes de aplicarlas"
              >
                <Eye className="w-3 h-3 text-sky-300" />
                Ver SQL
              </button>
              <button
                type="button"
                onClick={handleDiscardAll}
                disabled={savingEdits}
                className="btn-secondary text-[11px] py-1 px-2 text-slate-300 hover:text-red-300"
                title="Descartar todas las modificaciones pendientes en esta grilla"
              >
                <Undo2 className="w-3 h-3" />
                Descartar
              </button>
              <button
                type="button"
                onClick={handleSaveChanges}
                disabled={savingEdits}
                className="btn-primary text-[11px] py-1 px-2.5"
                title="Aplicar todos los cambios en una única transacción (COMMIT / ROLLBACK atómico)"
              >
                {savingEdits ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                {savingEdits ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </>
          ) : (
            <span className="text-[11px] text-slate-400 italic">Sin cambios pendientes</span>
          )}
        </div>
      )}

      {/* Edit error alert */}
      {editError && (
        <div className="flex items-start gap-2 px-3 py-2 mb-1.5 rounded-lg bg-red-500/12 border border-red-500/40 text-red-300 text-xs">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-red-400" />
          <div className="flex-1 whitespace-pre-wrap font-mono text-[11px]">{editError}</div>
          <button
            type="button"
            onClick={() => { setEditError(''); setErrorRow(-1) }}
            className="text-red-400/70 hover:text-red-200 p-0.5"
            title="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {set.truncated && (
        <div className="text-[11px] text-amber-400 mb-1">
          Mostrando solo las primeras {rows.length} filas; hay más. Sube el límite o acota la consulta.
        </div>
      )}
      <SelectableResultTable
        ref={tableRef}
        scrollRef={boxRef}
        gridId={gridId}
        datasetKey={datasetKey}
        columns={columns}
        rows={rows}
        types={types}
        fontSize={fontSize || 12}
        height={height}
        maxHeight="45vh"
        clipValues
        editMode={editMode}
        editMeta={editMeta}
        pendingEdits={pendingEdits}
        errorRow={errorRow}
        onCellChange={handleCellChange}
        onRevertCell={handleRevertCell}
        onRevertRow={handleRevertRow}
        onEditNotice={(msg) => onCopyFeedback?.(msg, 2800)}
        onOpenCell={onOpenCell}
        onCopyFeedback={onCopyFeedback}
        onSelectionChange={setSelSummary}
        containerClassName="overflow-auto rounded-t-xl border border-surface-600 outline-none"
        rowNumberWidthClass="w-10"
        emptyText="Sin filas."
      />
      <div
        onPointerDown={startResize}
        onDoubleClick={() => setHeight(null)}
        className="h-2 flex-shrink-0 cursor-row-resize rounded-b-xl border border-t-0 border-surface-600 bg-surface-800/60 hover:bg-brand-dark/50 transition-colors"
        title="Arrastra para cambiar el alto · doble clic para restablecer"
      />

      {/* SQL preview modal before commit */}
      {sqlPreviewReq && (
        <GridEditSqlModal
          workspaceId={workspaceId}
          request={sqlPreviewReq}
          dbType={dbType}
          editorTheme={editorTheme}
          fontFamily={fontFamily}
          fontSize={fontSize || 12}
          summary={pendingSummary}
          saving={savingEdits}
          onClose={() => setSqlPreviewReq(null)}
          onOpenInQuery={onOpenInQuery}
          onConfirmSave={handleSaveChanges}
        />
      )}

      {/* Confirm exiting edit mode with unsaved changes */}
      {confirmExitEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="glass rounded-2xl w-[430px] max-w-[95vw] overflow-hidden shadow-2xl shadow-black/60 animate-slide-up border border-surface-600">
            <div className="flex items-center gap-3 px-6 py-4 border-b border-surface-600">
              <div className="p-2 rounded-lg bg-amber-500/20 border border-amber-500/30">
                <AlertCircle className="w-5 h-5 text-amber-400" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-white">¿Salir del modo edición?</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Tienes {pendingSummary.cellCount} cambio(s) sin guardar en {targetLabel}.
                </p>
              </div>
            </div>
            <div className="px-6 py-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                Si sales del modo edición ahora, las modificaciones pendientes en la grilla se descartarán.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 px-6 py-3 border-t border-surface-600 bg-surface-900/40">
              <button
                type="button"
                onClick={() => setConfirmExitEdit(false)}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                Seguir editando
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExitEdit(false)
                  handleDiscardAll()
                  setEditMode(false)
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 hover:text-white hover:bg-red-500/20 border border-red-500/30 transition-colors"
              >
                Descartar y salir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
