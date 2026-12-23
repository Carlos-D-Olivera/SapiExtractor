import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createEmptyPendingEdits,
  parseSqlDbxInput,
  formatCellForEditor,
  setPendingEdit,
  revertPendingCell,
  revertPendingRow,
  hasPendingCell,
  hasPendingRow,
  getEffectiveCellValue,
  buildEffectiveRows,
  getPendingSummary,
  buildApplyRequest,
  applyCommittedUpdates,
  findNextEditableCell,
} from '../src/utils/gridEditing.js'

test('SQLDbx input conventions: empty => NULL, two quotes => empty string, text unquoted', () => {
  assert.deepEqual(parseSqlDbxInput('', { nullable: true }), {
    value: null,
    isNull: true,
    notNullError: false,
  })
  assert.deepEqual(parseSqlDbxInput('', { nullable: false }), {
    value: null,
    isNull: true,
    notNullError: true,
  })
  assert.deepEqual(parseSqlDbxInput("''", { nullable: false }), {
    value: '',
    isNull: false,
    notNullError: false,
  })
  assert.deepEqual(parseSqlDbxInput("Juan O'Connor", { nullable: true }), {
    value: "Juan O'Connor",
    isNull: false,
    notNullError: false,
  })
})

test('formatCellForEditor preserves NULL and empty string on round-trip', () => {
  assert.equal(formatCellForEditor(null), '')
  assert.equal(parseSqlDbxInput(formatCellForEditor(null), { nullable: true }).value, null)

  assert.equal(formatCellForEditor(''), "''")
  assert.equal(parseSqlDbxInput(formatCellForEditor(''), { nullable: true }).value, '')

  assert.equal(formatCellForEditor('abc'), 'abc')
  assert.equal(parseSqlDbxInput(formatCellForEditor('abc'), { nullable: true }).value, 'abc')
})

test('pending edits track dirty cells, auto-clean on reverting to original, and revert by cell/row', () => {
  let pending = createEmptyPendingEdits()
  pending = setPendingEdit(pending, 0, 1, 'Alpha', 'Beta')
  pending = setPendingEdit(pending, 0, 2, null, 'Note')
  pending = setPendingEdit(pending, 2, 1, 'Gamma', null)

  assert.equal(hasPendingCell(pending, 0, 1), true)
  assert.equal(hasPendingRow(pending, 0), true)
  assert.deepEqual(getPendingSummary(pending), { cellCount: 3, rowCount: 2, rowIndices: [0, 2] })

  // Editing back to original value clears dirty state automatically
  pending = setPendingEdit(pending, 0, 1, 'Alpha', 'Alpha')
  assert.equal(hasPendingCell(pending, 0, 1), false)
  assert.deepEqual(getPendingSummary(pending), { cellCount: 2, rowCount: 2, rowIndices: [0, 2] })

  // Revert row 0 removes remaining edit in row 0
  pending = revertPendingRow(pending, 0)
  assert.equal(hasPendingRow(pending, 0), false)
  assert.deepEqual(getPendingSummary(pending), { cellCount: 1, rowCount: 1, rowIndices: [2] })

  // Revert single cell clears last edit
  pending = revertPendingCell(pending, 2, 1)
  assert.deepEqual(getPendingSummary(pending), { cellCount: 0, rowCount: 0, rowIndices: [] })
})

test('buildApplyRequest uses original keys and maps aliases to real sourceColumn', () => {
  const editMeta = {
    editable: true,
    schema: 'dbo',
    table: 'Users',
    keyKind: 'PRIMARY_KEY',
    keyColumns: ['Code'],
    keyColumnIndices: [0],
    columns: [
      { index: 0, resultName: 'Codigo', sourceColumn: 'Code', nullable: false, isKey: true, editable: true },
      { index: 1, resultName: 'Nombre', sourceColumn: 'Name', nullable: false, isKey: false, editable: true },
      { index: 2, resultName: 'UpperName', sourceColumn: '', nullable: true, isKey: false, editable: false },
    ],
  }
  const origRows = [
    ['A1', 'Alice', 'ALICE'],
    ['B1', 'Bob', 'BOB'],
  ]
  let pending = createEmptyPendingEdits()
  pending = setPendingEdit(pending, 0, 0, 'A1', 'A9')
  pending = setPendingEdit(pending, 0, 1, 'Alice', 'Alicia')

  assert.equal(getEffectiveCellValue(origRows, pending, 0, 1), 'Alicia')
  const effRows = buildEffectiveRows(origRows, pending)
  assert.deepEqual(effRows[0], ['A9', 'Alicia', 'ALICE'])
  assert.deepEqual(effRows[1], ['B1', 'Bob', 'BOB'])

  const req = buildApplyRequest(editMeta, origRows, pending)
  assert.deepEqual(req, {
    schema: 'dbo',
    table: 'Users',
    selectColumns: ['Code', 'Name', ''],
    rows: [
      {
        rowIndex: 0,
        keys: [{ column: 'Code', value: 'A1' }],
        changes: [
          { column: 'Code', value: 'A9' },
          { column: 'Name', value: 'Alicia' },
        ],
      },
    ],
  })

  // Apply committed + refreshed values (keeping expression column untouched)
  const nextSet = applyCommittedUpdates(
    { columns: ['Codigo', 'Nombre', 'UpperName'], rows: origRows, editMeta },
    pending,
    [{ rowIndex: 0, values: ['A9', 'Alicia (DB)', null] }]
  )
  assert.deepEqual(nextSet.rows[0], ['A9', 'Alicia (DB)', 'ALICE'])
  assert.deepEqual(nextSet.rows[1], ['B1', 'Bob', 'BOB'])
})

test('findNextEditableCell skips read-only columns and wraps rows', () => {
  const editMeta = {
    columns: [
      { editable: false },
      { editable: true },
      { editable: false },
      { editable: true },
    ],
  }
  assert.deepEqual(findNextEditableCell(editMeta, 2, 0, 1, 1), { r: 0, c: 3 })
  assert.deepEqual(findNextEditableCell(editMeta, 2, 0, 3, 1), { r: 1, c: 1 })
  assert.equal(findNextEditableCell(editMeta, 2, 1, 3, 1), null)
  assert.deepEqual(findNextEditableCell(editMeta, 2, 1, 1, -1), { r: 0, c: 3 })
})
