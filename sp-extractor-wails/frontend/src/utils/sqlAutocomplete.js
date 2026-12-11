import {
  sql,
  MSSQL,
  MySQL,
  PostgreSQL,
  SQLDialect,
  schemaCompletionSource,
  keywordCompletionSource,
} from '@codemirror/lang-sql'
import { LanguageSupport } from '@codemirror/language'

// Dialects with case-insensitive identifiers so names aren't auto-quoted
export const customMSSQL = SQLDialect.define({
  ...MSSQL.spec,
  caseInsensitiveIdentifiers: true,
})
export const customMySQL = SQLDialect.define({
  ...MySQL.spec,
  caseInsensitiveIdentifiers: true,
})
export const customPostgreSQL = SQLDialect.define({
  ...PostgreSQL.spec,
  caseInsensitiveIdentifiers: true,
})

export const SQL_DIALECTS = {
  SQL_SERVER: customMSSQL,
  MYSQL: customMySQL,
  POSTGRESQL: customPostgreSQL,
}

// Strip surrounding quotes or brackets from autocompleted text ("name", [name], `name`, 'name')
export function stripQuotes(str) {
  if (typeof str !== 'string') return str
  return str.split('.')
    .map(p => p.trim().replace(/^["'`\[]+|["'`\]]+$/g, ''))
    .filter(Boolean)
    .join('.')
}

export function cleanOption(opt) {
  if (!opt) return opt
  const res = { ...opt }
  if (typeof res.label === 'string') {
    res.label = stripQuotes(res.label)
  }
  if (typeof res.displayLabel === 'string') {
    res.displayLabel = stripQuotes(res.displayLabel)
  }
  if (typeof res.apply === 'string') {
    res.apply = stripQuotes(res.apply)
  }
  return res
}

export function extractTablesFromSql(sqlText) {
  if (!sqlText) return []
  const tables = new Set()
  const cleanSql = sqlText
    .replace(/--.*$/gm, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, ' ')

  const joinRegex = /\b(?:LEFT\s+|RIGHT\s+|FULL\s+|INNER\s+|CROSS\s+)?JOIN\s+([a-zA-Z0-9_#$@.\[\]"`]+)/gi
  let match
  while ((match = joinRegex.exec(cleanSql)) !== null) {
    const clean = stripQuotes(match[1])
    if (clean) {
      tables.add(clean.toLowerCase())
      if (clean.includes('.')) tables.add(clean.split('.').pop().toLowerCase())
    }
  }

  const updateRegex = /\bUPDATE\s+([a-zA-Z0-9_#$@.\[\]"`]+)/gi
  while ((match = updateRegex.exec(cleanSql)) !== null) {
    const clean = stripQuotes(match[1])
    if (clean) {
      tables.add(clean.toLowerCase())
      if (clean.includes('.')) tables.add(clean.split('.').pop().toLowerCase())
    }
  }

  const intoRegex = /\bINTO\s+([a-zA-Z0-9_#$@.\[\]"`]+)/gi
  while ((match = intoRegex.exec(cleanSql)) !== null) {
    const clean = stripQuotes(match[1])
    if (clean) {
      tables.add(clean.toLowerCase())
      if (clean.includes('.')) tables.add(clean.split('.').pop().toLowerCase())
    }
  }

  const fromRegex = /\bFROM\s+([^;()]+?)(?=\bWHERE\b|\bGROUP\b|\bORDER\b|\bHAVING\b|\bLIMIT\b|\bUNION\b|\bJOIN\b|\bLEFT\b|\bRIGHT\b|\bINNER\b|\bCROSS\b|\bFULL\b|;|\)|$)/gi
  while ((match = fromRegex.exec(cleanSql)) !== null) {
    const items = match[1].split(',')
    for (const item of items) {
      const trimmed = item.trim()
      if (!trimmed) continue
      const firstToken = trimmed.split(/\s+/)[0]
      const clean = stripQuotes(firstToken)
      if (clean && !/^(SELECT|WHERE|SET|VALUES|DEFAULT|CASE)$/i.test(clean)) {
        tables.add(clean.toLowerCase())
        if (clean.includes('.')) tables.add(clean.split('.').pop().toLowerCase())
      }
    }
  }

  return Array.from(tables)
}

const NOT_ALIAS = new Set([
  'WHERE', 'ON', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'JOIN',
  'SET', 'OUTPUT', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT',
  'LIMIT', 'OFFSET', 'FETCH', 'VALUES', 'USING', 'WHEN', 'FROM', 'SELECT', 'AS',
])

function extractAliasesFromSql(sqlText) {
  const aliases = new Map()
  if (!sqlText) return aliases
  const cleanSql = sqlText
    .replace(/--.*$/gm, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, ' ')

  const re = /\b(?:FROM|JOIN)\s+([a-zA-Z0-9_#$@.\[\]"`]+)(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_#$@]*))?/gi
  let match
  while ((match = re.exec(cleanSql)) !== null) {
    const table = stripQuotes(match[1])
    const alias = match[2]
    if (table && alias && !NOT_ALIAS.has(alias.toUpperCase())) {
      aliases.set(alias.toLowerCase(), table.toLowerCase())
    }
  }
  return aliases
}

/**
 * Offsets FuzzyMatcher highlight spans when a completion displays "schema.table"
 * while matching against "table".
 */
export function getSchemaCompletionMatch(completion, matched) {
  if (!completion?.displayLabel) return matched
  const suffix = '.' + completion.label
  if (completion.displayLabel.endsWith(suffix)) {
    const offset = completion.displayLabel.length - completion.label.length
    return matched.map(pos => pos + offset)
  }
  return []
}

function indexSchema(schema) {
  const qualifiedTables = []
  const qualifiedTableNames = new Set()
  const schemaNames = new Set()
  const tablesBySchemaLower = new Map()
  const colsByKeyLower = new Map()

  for (const [rawKey, cols] of Object.entries(schema || {})) {
    const key = stripQuotes(rawKey)
    if (!key) continue
    const colList = Array.isArray(cols)
      ? cols.map(c => (typeof c === 'string' ? c : c?.label)).filter(Boolean)
      : []

    colsByKeyLower.set(key.toLowerCase(), colList)

    const dotIdx = key.lastIndexOf('.')
    if (dotIdx > 0 && dotIdx < key.length - 1) {
      const schemaName = key.slice(0, dotIdx)
      const tableName = key.slice(dotIdx + 1)
      const lowerSchema = schemaName.toLowerCase()
      const lowerTable = tableName.toLowerCase()

      qualifiedTables.push({
        fullName: key,
        schemaName,
        tableName,
        lowerSchema,
        lowerTable,
      })
      qualifiedTableNames.add(lowerTable)
      schemaNames.add(lowerSchema)

      let tblSet = tablesBySchemaLower.get(lowerSchema)
      if (!tblSet) {
        tblSet = new Set()
        tablesBySchemaLower.set(lowerSchema, tblSet)
      }
      tblSet.add(tableName)
    }
  }

  return {
    qualifiedTables,
    qualifiedTableNames,
    schemaNames,
    tablesBySchemaLower,
    colsByKeyLower,
  }
}

export function createSchemaCompletionSource(dbType, schema) {
  const dialect = SQL_DIALECTS[dbType] || customMSSQL
  const rawSource = schemaCompletionSource({ dialect, schema })
  const idx = indexSchema(schema)

  const resolveCaseInsensitiveDot = (context, dotMatch) => {
    const line = context.state.doc.lineAt(context.pos)
    const beforeDot = context.state.sliceDoc(line.from, dotMatch.from)
    const chainMatch = beforeDot.match(/([a-zA-Z0-9_#$@.\[\]"`]+)$/)
    if (!chainMatch) return null
    const chain = stripQuotes(chainMatch[1]).toLowerCase()
    if (!chain) return null

    const from = dotMatch.from + 1

    // 1. Schema prefix (e.g. "DBO." -> tables in dbo)
    const schemaTables = idx.tablesBySchemaLower.get(chain)
    if (schemaTables && schemaTables.size > 0) {
      return {
        from,
        options: Array.from(schemaTables).map(tableName => ({
          label: tableName,
          type: 'type',
        })),
        validFor: /^\w*$/,
      }
    }

    // 2. Table name (qualified or unqualified) or alias -> columns
    let cols = idx.colsByKeyLower.get(chain)
    if (!cols) {
      const aliases = extractAliasesFromSql(context.state.doc.toString())
      const target = aliases.get(chain)
      if (target) cols = idx.colsByKeyLower.get(target)
    }
    if (cols && cols.length > 0) {
      return {
        from,
        options: cols.map(col => ({ label: col, type: 'property' })),
        validFor: /^\w*$/,
      }
    }

    return null
  }

  const processCompletionResult = (res, context) => {
    const dotMatch = context.matchBefore(/\.\w*$/)
    const isDot = Boolean(dotMatch)

    if (isDot) {
      if (res && res.options && res.options.length > 0) {
        return { ...res, options: res.options.map(cleanOption) }
      }
      const fallback = resolveCaseInsensitiveDot(context, dotMatch)
      if (fallback) return { ...fallback, options: fallback.options.map(cleanOption) }
      return res
    }

    const word = context.matchBefore(/[\w$#]+/)
    if (!word && !context.explicit) return null
    const typed = word ? word.text.toLowerCase() : ''

    // Suggest columns of tables already referenced in the SQL query
    const columnOptions = []
    const docText = context.state.doc.toString()
    const queriedTables = extractTablesFromSql(docText)
    if (queriedTables.length > 0) {
      const seenCols = new Set()
      // Prefer schema-qualified keys first so detail displays "schema.table"
      const orderedEntries = Object.entries(schema).sort(([a], [b]) => {
        const aQual = a.includes('.') ? 0 : 1
        const bQual = b.includes('.') ? 0 : 1
        return aQual - bQual
      })
      for (const tbl of queriedTables) {
        for (const [key, cols] of orderedEntries) {
          const lowerKey = key.toLowerCase()
          if (lowerKey === tbl || lowerKey.endsWith('.' + tbl)) {
            if (Array.isArray(cols)) {
              for (const col of cols) {
                const colName = typeof col === 'string' ? col : col.label
                if (!colName || seenCols.has(colName.toLowerCase())) continue
                seenCols.add(colName.toLowerCase())
                columnOptions.push({
                  label: colName,
                  type: 'property',
                  detail: key,
                  boost: 2,
                })
              }
            }
          }
        }
      }
    }

    // Suggest schema-qualified tables ("schema.table") so accepting inserts the schema too.
    const qualifiedTableOptions = idx.qualifiedTables.map(({ fullName, lowerSchema, tableName, lowerTable }) => {
      if (typed && lowerSchema.startsWith(typed) && !lowerTable.startsWith(typed)) {
        return {
          label: fullName,
          type: 'type',
          apply: fullName,
          boost: 1,
        }
      }
      return {
        label: tableName,
        displayLabel: fullName,
        type: 'type',
        apply: fullName,
        boost: 1,
      }
    })

    // Drop bare table duplicates from rawSource when schema-qualified entries exist for that table
    const filteredRawOptions = (res?.options || [])
      .map(cleanOption)
      .filter((opt) => {
        if (opt.type !== 'type' || !opt.label) return true
        const lower = opt.label.toLowerCase()
        if (idx.qualifiedTableNames.has(lower) && !idx.schemaNames.has(lower)) {
          return false
        }
        return true
      })

    const combined = [
      ...columnOptions.map(cleanOption),
      ...qualifiedTableOptions.map(cleanOption),
      ...filteredRawOptions,
    ]

    if (combined.length === 0) return null

    return {
      from: res?.from ?? (word ? word.from : context.pos),
      options: combined,
    }
  }

  return (context) => {
    const res = rawSource(context)
    if (res instanceof Promise) {
      return res.then(r => processCompletionResult(r, context))
    }
    return processCompletionResult(res, context)
  }
}

export function createSqlLanguageSupport(dbType, schema) {
  const dialect = SQL_DIALECTS[dbType] || customMSSQL

  if (!schema || Object.keys(schema).length === 0) {
    return sql({
      dialect,
      upperCaseKeywords: true,
    })
  }

  const cleanSchemaSource = createSchemaCompletionSource(dbType, schema)

  return new LanguageSupport(dialect.language, [
    dialect.language.data.of({ autocomplete: cleanSchemaSource }),
    dialect.language.data.of({ autocomplete: keywordCompletionSource(dialect, true) }),
  ])
}
