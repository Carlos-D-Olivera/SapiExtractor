import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  normalizeConnectionName,
  normalizeConnectionUser,
  formatRecentConnection,
  formatTopBarConnection,
  formatWorkspaceTooltip,
  formatWorkspaceCompareLabel,
} from '../src/utils/connectionDisplay.js'

test('normalizeConnectionName and normalizeConnectionUser trim strings and handle empty values', () => {
  assert.equal(normalizeConnectionName('  Producción  '), 'Producción')
  assert.equal(normalizeConnectionName('   '), '')
  assert.equal(normalizeConnectionName(null), '')
  assert.equal(normalizeConnectionName(undefined), '')

  assert.equal(normalizeConnectionUser(' sa '), 'sa')
  assert.equal(normalizeConnectionUser('   '), '')
  assert.equal(normalizeConnectionUser(undefined), '')
})

test('formatRecentConnection puts connection name before dbName only when set', () => {
  const named = formatRecentConnection({
    name: '  QA Clientes ',
    dbType: 'SQL_SERVER',
    host: '10.0.0.20',
    port: '1433',
    dbName: 'VentasDB',
    user: 'app_user',
  })
  assert.deepEqual(named, {
    connName: 'QA Clientes',
    dbName: 'VentasDB',
    fullTitle: 'QA Clientes · VentasDB',
    subtitle: 'SQL Server · 10.0.0.20:1433 · app_user',
  })

  const unnamed = formatRecentConnection({
    name: '   ',
    dbType: 'POSTGRESQL',
    host: 'localhost',
    port: '5432',
    dbName: 'erp',
    user: 'postgres',
  })
  assert.deepEqual(unnamed, {
    connName: '',
    dbName: 'erp',
    fullTitle: 'erp',
    subtitle: 'PostgreSQL · localhost:5432 · postgres',
  })

  const minimal = formatRecentConnection({
    dbType: 'SQL_SERVER',
    host: 'srv\\SQL2022',
    port: '',
    dbName: '',
    user: '',
  })
  assert.deepEqual(minimal, {
    connName: '',
    dbName: '(no database)',
    fullTitle: '(no database)',
    subtitle: 'SQL Server · srv\\SQL2022',
  })
})

test('formatTopBarConnection formats connection name, database, engine, host, and user cleanly', () => {
  const withAll = formatTopBarConnection({
    name: 'Producción',
    dbName: 'Facturacion',
    dbType: 'SQL_SERVER',
    host: '192.168.1.10',
    user: 'sa',
  })
  assert.deepEqual(withAll, {
    connName: 'Producción',
    dbName: 'Facturacion',
    dbTypeLabel: 'SQL Server',
    host: '192.168.1.10',
    user: 'sa',
    tooltip: 'Producción · Facturacion · SQL Server · 192.168.1.10 · sa',
  })

  const withoutName = formatTopBarConnection({
    name: '',
    dbName: 'Facturacion',
    dbType: 'MYSQL',
    host: 'localhost',
    user: 'root',
  })
  assert.deepEqual(withoutName, {
    connName: '',
    dbName: 'Facturacion',
    dbTypeLabel: 'MySQL',
    host: 'localhost',
    user: 'root',
    tooltip: 'Facturacion · MySQL · localhost · root',
  })

  const withoutUser = formatTopBarConnection({
    name: 'Local',
    dbName: 'TestDB',
    dbType: 'SQL_SERVER',
    host: 'localhost',
    user: '  ',
  })
  assert.equal(withoutUser.user, '')
  assert.equal(withoutUser.tooltip, 'Local · TestDB · SQL Server · localhost')
})

test('formatWorkspaceTooltip and formatWorkspaceCompareLabel include connection name when set', () => {
  assert.equal(formatWorkspaceTooltip('1', null), 'Espacio 1 (Sin conexión)')
  assert.equal(
    formatWorkspaceTooltip('1', { name: 'Prod', dbName: 'Ventas', host: '10.0.0.1', user: 'sa' }),
    'Espacio 1: Prod · Ventas (10.0.0.1 · sa)',
  )
  assert.equal(
    formatWorkspaceTooltip('2', { name: '', dbName: 'Ventas', host: '10.0.0.1', user: 'sa' }),
    'Espacio 2: Ventas (10.0.0.1 · sa)',
  )

  assert.equal(
    formatWorkspaceCompareLabel('2', { name: 'QA', dbName: 'Ventas', host: '10.0.0.2' }),
    'QA · Ventas @ 10.0.0.2 (espacio 2)',
  )
  assert.equal(
    formatWorkspaceCompareLabel('2', { dbName: 'Ventas', host: '10.0.0.2' }),
    'Ventas @ 10.0.0.2 (espacio 2)',
  )
})
