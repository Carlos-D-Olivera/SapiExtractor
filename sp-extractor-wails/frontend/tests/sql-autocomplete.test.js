import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import {
  createSqlLanguageSupport,
  createSchemaCompletionSource,
  getSchemaCompletionMatch,
} from '../src/utils/sqlAutocomplete.js'

const SAMPLE_SCHEMA = {
  'dbo.Users': ['Id', 'UserName', 'Email'],
  Users: ['Id', 'UserName', 'Email'],
  'seg.Passwords': ['PasswordId', 'ApplicationId', 'PasswordHash'],
  Passwords: ['PasswordId', 'ApplicationId', 'PasswordHash'],
  'dbo.Orders': ['OrderId', 'Total'],
  'sales.Orders': ['OrderId', 'CustomerId'],
  Orders: ['OrderId', 'Total', 'CustomerId'],
}

function runComplete(doc, pos = doc.length, explicit = false) {
  const lang = createSqlLanguageSupport('SQL_SERVER', SAMPLE_SCHEMA)
  const state = EditorState.create({ doc, extensions: [lang] })
  const source = createSchemaCompletionSource('SQL_SERVER', SAMPLE_SCHEMA)
  const ctx = new CompletionContext(state, pos, explicit)
  return source(ctx)
}

test('autocompleting a table name suggests and applies schema.table instead of bare table', () => {
  const res = runComplete('SELECT * FROM Passw')
  assert.ok(res && res.options.length > 0)

  const pwdOpts = res.options.filter(o => (o.displayLabel || o.label).toLowerCase().includes('passwords'))
  assert.equal(pwdOpts.length, 1, 'should not duplicate bare Passwords alongside seg.Passwords')
  assert.equal(pwdOpts[0].label, 'Passwords')
  assert.equal(pwdOpts[0].displayLabel, 'seg.Passwords')
  assert.equal(pwdOpts[0].apply, 'seg.Passwords')

  // Highlight offset should map matched indices into the table portion of "seg.Passwords"
  assert.deepEqual(getSchemaCompletionMatch(pwdOpts[0], [0, 5]), [4, 9])
})

test('same table name in multiple schemas offers each schema.table option distinctly', () => {
  const res = runComplete('SELECT * FROM Ord')
  const orderApplies = res.options
    .filter(o => o.label === 'Orders')
    .map(o => o.apply)
    .sort()
  assert.deepEqual(orderApplies, ['dbo.Orders', 'sales.Orders'])
})

test('typing a schema prefix suggests schema.table entries directly and after dot inserts only table name', () => {
  const bySchema = runComplete('SELECT * FROM seg')
  const segPwd = bySchema.options.find(o => o.apply === 'seg.Passwords')
  assert.ok(segPwd, 'typing schema prefix should match seg.Passwords')
  assert.equal(segPwd.label, 'seg.Passwords')

  const afterDot = runComplete('SELECT * FROM seg.')
  assert.ok(afterDot)
  assert.equal(afterDot.from, 'SELECT * FROM seg.'.length)
  assert.ok(afterDot.options.some(o => o.label === 'Passwords' && !o.apply))

  // Case-insensitive schema fallback after dot (e.g. SEG.)
  const upperDot = runComplete('SELECT * FROM SEG.')
  assert.ok(upperDot)
  assert.equal(upperDot.from, 'SELECT * FROM SEG.'.length)
  assert.ok(upperDot.options.some(o => o.label === 'Passwords'))
})

test('columns autocomplete after table alias dot, schema.table dot, and unqualified in SELECT/WHERE', () => {
  const aliasDot = runComplete('SELECT p. FROM seg.Passwords p', 'SELECT p.'.length)
  assert.ok(aliasDot && aliasDot.options.some(o => o.label === 'ApplicationId'))

  const qualifiedDot = runComplete('SELECT seg.Passwords. FROM seg.Passwords', 'SELECT seg.Passwords.'.length)
  assert.ok(qualifiedDot && qualifiedDot.options.some(o => o.label === 'ApplicationId'))

  const bareSelect = runComplete('SELECT App FROM seg.Passwords', 'SELECT App'.length)
  assert.ok(bareSelect)
  const appCol = bareSelect.options.find(o => o.label === 'ApplicationId' && o.type === 'property')
  assert.ok(appCol, 'should suggest ApplicationId column from queried seg.Passwords table')
  assert.equal(appCol.detail, 'seg.Passwords')
})

test('single-character table prefix matches immediately and outranks SQL keywords', () => {
  const res = runComplete('SELECT * FROM P')
  assert.ok(res)
  const pwd = res.options.find(o => o.apply === 'seg.Passwords')
  assert.ok(pwd, 'single char P should still include seg.Passwords')
  assert.equal(pwd.label, 'Passwords', 'label starts with P so CodeMirror single-char matcher matches it')
  assert.equal(pwd.displayLabel, 'seg.Passwords')
  assert.ok((pwd.boost || 0) > 0, 'qualified table option should have positive boost over keywords')
})
