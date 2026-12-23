import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import {
  formatTraceQueryDisplay,
  matchesTraceQuery,
  filterTraceEvents,
} from '../src/utils/traceFilter.js'

const SAMPLE_EVENTS = [
  {
    seq: 1,
    kind: 'batch',
    result: 'OK',
    login: 'admin_ventas',
    host: 'SRV-VENTAS',
    app: 'VentasERP',
    database: 'VentasDB',
    object: '',
    text: 'SELECT Id, Nombre\n  FROM dbo.Clientes\n  WHERE Activo = 1',
  },
  {
    seq: 2,
    kind: 'rpc',
    result: 'OK',
    login: 'app_user',
    host: 'PC-01',
    app: 'FacturacionApp',
    database: 'VentasDB',
    object: 'sp_GuardarFactura',
    text: "exec dbo.sp_GuardarFactura @ClienteId=42, @Total=150.50",
  },
  {
    seq: 3,
    kind: 'error',
    result: 'Error',
    errorNumber: 208,
    login: 'qa_user',
    host: 'QA-BOX',
    app: 'SSMS',
    database: 'VentasDB',
    object: "Invalid object name 'dbo.PedidosTemp'.",
    text: 'SELECT * FROM dbo.PedidosTemp',
  },
  {
    seq: 4,
    kind: 'batch',
    result: 'Abort',
    login: 'report_user',
    host: 'BI-SRV',
    app: 'ReportService',
    database: 'VentasDB',
    object: '',
    text: 'DELETE FROM dbo.Auditoria WHERE Fecha < @cutoff',
  },
]

test('formatTraceQueryDisplay formats batch, rpc, error, and empty events', () => {
  assert.equal(
    formatTraceQueryDisplay(SAMPLE_EVENTS[0]),
    'SELECT Id, Nombre FROM dbo.Clientes WHERE Activo = 1',
  )
  assert.equal(
    formatTraceQueryDisplay(SAMPLE_EVENTS[1]),
    'sp_GuardarFactura · exec dbo.sp_GuardarFactura @ClienteId=42, @Total=150.50',
  )
  assert.equal(
    formatTraceQueryDisplay({ kind: 'rpc', object: 'sp_Ping', text: '' }),
    'sp_Ping',
  )
  assert.equal(
    formatTraceQueryDisplay(SAMPLE_EVENTS[2]),
    "#208 Invalid object name 'dbo.PedidosTemp'. — SELECT * FROM dbo.PedidosTemp",
  )
  assert.equal(
    formatTraceQueryDisplay({ kind: 'error', errorNumber: 50000, object: 'Custom error', text: '' }),
    '#50000 Custom error',
  )
  assert.equal(formatTraceQueryDisplay(null), '')
})

test('filterTraceEvents returns all captured events when query filter is empty or whitespace', () => {
  const original = [...SAMPLE_EVENTS]
  const allEmpty = filterTraceEvents(original, { queryText: '' })
  const allSpaces = filterTraceEvents(original, { queryText: '   \t\n  ' })

  assert.deepEqual(allEmpty.map(e => e.seq), [1, 2, 3, 4])
  assert.deepEqual(allSpaces.map(e => e.seq), [1, 2, 3, 4])
  assert.deepEqual(original, SAMPLE_EVENTS)
})

test('matchesTraceQuery filters case-insensitively on SQL text, RPC object, and error details', () => {
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: 'clientes' }).map(e => e.seq),
    [1],
  )
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: '@CLIENTEID=42' }).map(e => e.seq),
    [2],
  )
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: 'sp_guardarfactura' }).map(e => e.seq),
    [2],
  )
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: '#208' }).map(e => e.seq),
    [3],
  )
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: 'invalid object name' }).map(e => e.seq),
    [3],
  )
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: 'select' }).map(e => e.seq),
    [1, 3],
  )
})

test('matchesTraceQuery handles multiline SQL both as raw snippet and single-line text', () => {
  assert.equal(matchesTraceQuery(SAMPLE_EVENTS[0], 'Nombre FROM dbo.Clientes'), true)
  assert.equal(matchesTraceQuery(SAMPLE_EVENTS[0], 'Nombre\n  FROM dbo.Clientes'), true)
})

test('filterTraceEvents ignores login, host, app, and database when not present in the query', () => {
  assert.deepEqual(filterTraceEvents(SAMPLE_EVENTS, { queryText: 'admin_ventas' }), [])
  assert.deepEqual(filterTraceEvents(SAMPLE_EVENTS, { queryText: 'SRV-VENTAS' }), [])
  assert.deepEqual(filterTraceEvents(SAMPLE_EVENTS, { queryText: 'FacturacionApp' }), [])
  assert.deepEqual(filterTraceEvents(SAMPLE_EVENTS, { queryText: 'VentasDB' }), [])
})

test('clearing the query filter restores all captured events including newly captured ones', () => {
  const captured = [...SAMPLE_EVENTS]
  assert.deepEqual(
    filterTraceEvents(captured, { queryText: 'Auditoria' }).map(e => e.seq),
    [4],
  )

  // Simulate a new query arriving while the display filter is active
  captured.push({
    seq: 5,
    kind: 'batch',
    result: 'OK',
    login: 'app_user',
    host: 'PC-02',
    app: 'VentasERP',
    database: 'VentasDB',
    object: '',
    text: 'UPDATE dbo.Productos SET Precio = 10',
  })

  assert.deepEqual(
    filterTraceEvents(captured, { queryText: 'Auditoria' }).map(e => e.seq),
    [4],
  )
  assert.deepEqual(
    filterTraceEvents(captured, { queryText: '' }).map(e => e.seq),
    [1, 2, 3, 4, 5],
  )
})

test('filterTraceEvents combines queryText with onlyErrors', () => {
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: 'dbo.', onlyErrors: true }).map(e => e.seq),
    [3, 4],
  )
  assert.deepEqual(
    filterTraceEvents(SAMPLE_EVENTS, { queryText: 'Clientes', onlyErrors: true }),
    [],
  )
})

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => server.close())
const { default: TracePanel } = await server.ssrLoadModule('/src/components/TracePanel.jsx')

test('TracePanel renders synced query filter card and top bar input', () => {
  const html = renderToStaticMarkup(createElement(TracePanel, {
    workspaceId: 'ws-1',
    connInfo: { dbType: 'SQL_SERVER', host: 'localhost', dbName: 'VentasDB', user: 'sa' },
    active: true,
  }))

  assert.ok(html.includes('Filtrar por consulta…'), 'renders quick query filter input in toolbar')
  assert.ok(html.includes('Consulta'), 'renders Consulta filter card')
  assert.ok(html.includes('Solo visual'), 'labels Consulta card as visual-only filter')
  assert.ok(html.includes('cualquier texto de la consulta'), 'renders query filter card placeholder')
  assert.ok(!html.includes('Filtrar texto, login, host…'), 'removes legacy multi-field placeholder')
})
