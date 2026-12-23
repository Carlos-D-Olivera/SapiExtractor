import { useState, useEffect } from 'react'
import { X, Copy, Check, Terminal, FileCode2, Loader2, AlertCircle, Save } from 'lucide-react'
import ReadOnlySqlViewer from './ReadOnlySqlViewer'
import { writeClipboardText } from '../utils/editorClipboard'

const go = () => import('../../wailsjs/go/main/App')

export default function GridEditSqlModal({
  workspaceId = '1',
  request,
  dbType = 'SQL_SERVER',
  editorTheme = 'one-dark',
  fontFamily = 'Consolas',
  fontSize = 12,
  summary,
  saving = false,
  onClose,
  onOpenInQuery,
  onConfirmSave,
}) {
  const [script, setScript] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    ;(async () => {
      try {
        const api = await go()
        const sql = await api.PreviewGridEdits(workspaceId, request)
        if (!cancelled) setScript(sql || '')
      } catch (e) {
        if (!cancelled) setError(e?.toString?.() || String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [workspaceId, request])

  const handleCopy = async () => {
    if (!script) return
    try {
      await writeClipboardText(script)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch { /* ignore */ }
  }

  const handleOpenInQuery = () => {
    if (!script || !onOpenInQuery) return
    const targetName = request?.table ? `UPDATE ${request.table}` : 'UPDATE grilla'
    onOpenInQuery(script, targetName)
    onClose()
  }

  const targetLabel = request?.schema ? `${request.schema}.${request.table}` : (request?.table || '')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm animate-fade-in">
      <div className="glass rounded-2xl w-[860px] max-w-[95vw] h-[78vh] overflow-hidden shadow-2xl shadow-black/60 animate-slide-up flex flex-col border border-surface-600">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-surface-600 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/30">
              <FileCode2 className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">Vista previa SQL (UPDATE)</h2>
              <p className="text-xs text-slate-400 truncate">
                {targetLabel} · {summary?.cellCount || 0} celda(s) en {summary?.rowCount || 0} fila(s) · transacción atómica
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-surface-600 transition-all disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 flex flex-col min-h-0 p-4 gap-3">
          {error && (
            <div className="flex items-start gap-2 rounded-lg px-3 py-2 bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex-shrink-0">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-red-400" />
              <pre className="whitespace-pre-wrap font-mono m-0">{error}</pre>
            </div>
          )}

          <div className="flex-1 min-h-0 rounded-xl border border-surface-600 overflow-hidden bg-[#18191A]">
            {loading ? (
              <div className="flex items-center justify-center h-full gap-2 text-slate-400 text-xs">
                <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                Generando vista previa SQL…
              </div>
            ) : script ? (
              <ReadOnlySqlViewer
                content={script}
                dbType={dbType}
                fontSize={fontSize}
                fontFamily={fontFamily}
                editorTheme={editorTheme}
              />
            ) : (
              <div className="flex items-center justify-center h-full text-xs text-slate-500">
                No se pudo generar el script de actualización.
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-surface-600 bg-surface-900/40 flex-shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!script || loading}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado' : 'Copiar SQL'}
            </button>
            {onOpenInQuery && (
              <button
                type="button"
                onClick={handleOpenInQuery}
                disabled={!script || loading}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                <Terminal className="w-3.5 h-3.5" />
                Abrir en Consultas
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              Cerrar
            </button>
            {onConfirmSave && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onConfirmSave()
                }}
                disabled={!script || loading || saving || Boolean(error)}
                className="btn-primary text-xs py-1.5 px-3.5"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Guardar cambios
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
