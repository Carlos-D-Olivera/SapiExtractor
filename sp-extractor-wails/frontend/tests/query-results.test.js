import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
})
after(() => server.close())
const { ResultArea } = await server.ssrLoadModule('/src/components/QueryWorkspace.jsx')
const { default: ScriptResultPanel } = await server.ssrLoadModule('/src/components/ScriptResultPanel.jsx')
const { default: BookmarkToolbar } = await server.ssrLoadModule('/src/components/BookmarkToolbar.jsx')

test('shows bookmark controls only for procedure scripts', () => {
  const render = sql => renderToStaticMarkup(createElement(BookmarkToolbar, {
    sql, positions: [0], viewRef: { current: null },
  }))
  assert.equal(render('SELECT 1'), '')
  const html = render('ALTER PROC dbo.p AS SELECT 1')
  for (const label of [
    'Agregar marcador en la línea del cursor',
    'Quitar marcador de la línea del cursor',
    'Marcador anterior',
    'Marcador siguiente',
  ]) assert.ok(html.includes(label), label)
})

function renderResult(result, activeResultTab = 'results', error = '') {
  return renderToStaticMarkup(createElement(ResultArea, {
    tab: { result, activeResultTab, error, running: false },
    fontSize: 12,
  }))
}

test('renders SELECT results when Go serializes absent PRINT messages as null', () => {
  const html = renderResult({
    sets: [{ columns: ['value'], types: ['INT'], rows: [['42']], truncated: false }],
    messages: null,
    message: '1 conjunto(s) de resultados, 1 fila(s).',
    durationMs: 1,
    rowCount: 1,
  })
  assert.match(html, /value/)
  assert.match(html, />42<\/td>/)
})

test('renders a command summary without PRINT messages', () => {
  const html = renderResult({
    sets: [], messages: null, message: '3 fila(s) afectada(s).', durationMs: 1, rowCount: 0,
  }, 'messages')
  assert.match(html, /3 fila\(s\) afectada\(s\)\./)
})

test('keeps PRINT output visible', () => {
  const html = renderResult({
    sets: [],
    messages: [{ kind: 'info', text: 'Proceso completado', number: 0, line: 1, proc: '' }],
    message: 'Comando ejecutado correctamente.', durationMs: 1, rowCount: 0,
  }, 'messages')
  assert.match(html, /Proceso completado/)
})

test('renders SQL execution errors without a response', () => {
  assert.match(renderResult(null, 'messages', 'Invalid object name'), /Invalid object name/)
})

test('renders selectable grid coordinates in QueryWorkspace and ScriptResultPanel', () => {
  const queryHtml = renderResult({
    sets: [{ columns: ['id', 'name'], types: ['INT', 'VARCHAR'], rows: [['1', 'Alpha'], ['2', 'Beta']], truncated: false }],
    messages: [],
    message: '1 conjunto(s) de resultados, 2 fila(s).',
    durationMs: 2,
    rowCount: 2,
  })
  assert.match(queryHtml, /data-grid-row="0"/)
  assert.match(queryHtml, /data-grid-col="1"/)
  assert.match(queryHtml, />Alpha<\/td>/)

  const scriptHtml = renderToStaticMarkup(createElement(ScriptResultPanel, {
    script: { fileName: 'test.sql' },
    result: {
      success: true,
      durationMs: 3,
      response: {
        message: 'OK',
        rowCount: 1,
        sets: [{ columns: ['code'], rows: [['OK-1']] }],
      },
    },
    isRunning: false,
  }))
  assert.match(scriptHtml, /data-grid-row="0"/)
  assert.match(scriptHtml, /data-grid-col="0"/)
  assert.match(scriptHtml, />OK-1<\/td>/)
  assert.doesNotMatch(queryHtml, /cursor-cell/)
  assert.doesNotMatch(scriptHtml, /cursor-cell/)

  // Large result sets (>120 rows) virtualize initial DOM render instead of mounting every row at once
  const bigRows = Array.from({ length: 500 }, (_, i) => [String(i), `Row ${i}`])
  const bigHtml = renderResult({
    sets: [{ columns: ['id', 'label'], types: ['INT', 'VARCHAR'], rows: bigRows, truncated: false }],
    messages: [],
    message: '500 fila(s).',
    durationMs: 4,
    rowCount: 500,
  })
  assert.match(bigHtml, /data-grid-row="0"/)
  assert.doesNotMatch(bigHtml, /data-grid-row="499"/)
})

test('renders grid edit toggle for editable and missing-PK result sets', () => {
  const editableHtml = renderResult({
    sets: [{
      columns: ['Id', 'Name'],
      types: ['INT', 'NVARCHAR'],
      rows: [['1', 'Alice']],
      truncated: false,
      editMeta: {
        editable: true,
        schema: 'dbo',
        table: 'Users',
        keyKind: 'PRIMARY_KEY',
        keyColumns: ['Id'],
        keyColumnIndices: [0],
        columns: [
          { index: 0, resultName: 'Id', sourceColumn: 'Id', dataType: 'int', nullable: false, isKey: true, editable: false, readOnlyReason: 'Columna IDENTITY' },
          { index: 1, resultName: 'Name', sourceColumn: 'Name', dataType: 'nvarchar(50)', nullable: false, isKey: false, editable: true },
        ],
      },
    }],
    messages: [],
    message: '1 fila(s).',
    durationMs: 2,
    rowCount: 1,
  })
  assert.match(editableHtml, />Editar<\/button>/)
  assert.match(editableHtml, /Activar edición en grilla \(dbo\.Users · PK: Id\)/)

  const missingPkHtml = renderResult({
    sets: [{
      columns: ['Name'],
      types: ['NVARCHAR'],
      rows: [['Alice']],
      truncated: false,
      editMeta: {
        editable: false,
        schema: 'dbo',
        table: 'Users',
        missingKeyColumns: ['Id'],
        reason: 'Incluye la llave primaria (Id) en el SELECT para habilitar la edición en dbo.Users.',
      },
    }],
    messages: [],
    message: '1 fila(s).',
    durationMs: 2,
    rowCount: 1,
  })
  assert.match(missingPkHtml, /Incluye PK \(Id\) para editar/)
  assert.match(missingPkHtml, /disabled=""/)
})
