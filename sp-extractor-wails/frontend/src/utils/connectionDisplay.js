const DEFAULT_DB_LABELS = {
  SQL_SERVER: 'SQL Server',
  MYSQL: 'MySQL',
  POSTGRESQL: 'PostgreSQL',
}

export function normalizeConnectionName(name) {
  return typeof name === 'string' ? name.trim() : ''
}

export function normalizeConnectionUser(user) {
  return typeof user === 'string' ? user.trim() : ''
}

export function getDbTypeLabel(dbType, dbLabels = DEFAULT_DB_LABELS) {
  if (!dbType) return ''
  return dbLabels[dbType] || String(dbType).replace(/_/g, ' ')
}

export function formatRecentConnection(conn, dbLabels = DEFAULT_DB_LABELS) {
  const connName = normalizeConnectionName(conn?.name)
  const dbName = conn?.dbName?.trim() || '(no database)'
  const fullTitle = connName ? `${connName} · ${dbName}` : dbName

  const typeLabel = getDbTypeLabel(conn?.dbType, dbLabels)
  const host = conn?.host?.trim() || ''
  const port = conn?.port?.trim() || ''
  const endpoint = host ? (port ? `${host}:${port}` : host) : ''
  const user = normalizeConnectionUser(conn?.user)

  const subtitle = [typeLabel, endpoint, user].filter(Boolean).join(' · ')
  return { connName, dbName, fullTitle, subtitle }
}

export function formatTopBarConnection(conn, dbLabels = DEFAULT_DB_LABELS) {
  const connName = normalizeConnectionName(conn?.name)
  const dbName = conn?.dbName?.trim() || '(no database)'
  const dbTypeLabel = getDbTypeLabel(conn?.dbType, dbLabels)
  const host = conn?.host?.trim() || ''
  const user = normalizeConnectionUser(conn?.user)

  const tooltip = [connName, dbName, dbTypeLabel, host, user].filter(Boolean).join(' · ')
  return { connName, dbName, dbTypeLabel, host, user, tooltip }
}

export function formatWorkspaceTooltip(wsId, conn) {
  if (!conn) return `Espacio ${wsId} (Sin conexión)`
  const connName = normalizeConnectionName(conn.name)
  const dbName = conn.dbName?.trim() || '(sin base)'
  const label = connName ? `${connName} · ${dbName}` : dbName
  const details = [conn.host?.trim(), normalizeConnectionUser(conn.user)].filter(Boolean).join(' · ')
  return details ? `Espacio ${wsId}: ${label} (${details})` : `Espacio ${wsId}: ${label}`
}

export function formatWorkspaceCompareLabel(wsId, conn) {
  const connName = normalizeConnectionName(conn?.name)
  const dbName = conn?.dbName?.trim() || '(sin base)'
  const host = conn?.host?.trim() || ''
  const prefix = connName ? `${connName} · ${dbName}` : dbName
  return host ? `${prefix} @ ${host} (espacio ${wsId})` : `${prefix} (espacio ${wsId})`
}
