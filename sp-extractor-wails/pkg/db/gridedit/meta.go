package gridedit

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"sp-extractor-wails/pkg/db"
	"sp-extractor-wails/pkg/db/extractors"
)

// ResolveBatchEditMeta determines EditMeta for each ResultSet returned by one SQL batch.
// Errors reading metadata never fail the query; they simply yield an explanatory non-editable EditMeta.
func ResolveBatchEditMeta(
	ctx context.Context,
	conn *sql.DB,
	ext extractors.Extractor,
	dbType db.DatabaseType,
	currentDB string,
	batchSQL string,
	resultColLists [][]string,
) []EditMeta {
	out := make([]EditMeta, len(resultColLists))
	if len(resultColLists) == 0 {
		return out
	}
	if conn == nil || ext == nil {
		for i := range out {
			out[i] = EditMeta{Reason: "Sin conexión activa para inspeccionar la tabla."}
		}
		return out
	}

	stmts := SplitTopLevelStatements(batchSQL)
	if len(stmts) != len(resultColLists) {
		reason := "Solo se admite edición directa cuando cada conjunto de resultados proviene de un SELECT identificable."
		if len(stmts) == 1 {
			t := AnalyzeSelect(stmts[0])
			if !t.Valid && t.Reason != "" {
				reason = t.Reason
			}
		}
		for i := range out {
			out[i] = EditMeta{Reason: reason}
		}
		return out
	}

	for i, stmt := range stmts {
		out[i] = resolveSingleSet(ctx, conn, ext, dbType, currentDB, stmt, resultColLists[i])
	}
	return out
}

func resolveSingleSet(
	ctx context.Context,
	conn *sql.DB,
	ext extractors.Extractor,
	dbType db.DatabaseType,
	currentDB string,
	stmt string,
	resultCols []string,
) EditMeta {
	target := AnalyzeSelect(stmt)
	if !target.Valid {
		return EditMeta{Reason: target.Reason}
	}
	if target.Database != "" && currentDB != "" && !strings.EqualFold(target.Database, currentDB) {
		return EditMeta{
			Reason: fmt.Sprintf("No se admite edición directa sobre consultas a otra base de datos (%s).", target.Database),
		}
	}

	meta, err := LoadTableMeta(ctx, conn, ext, dbType, currentDB, target.Schema, target.Table)
	if err != nil {
		return EditMeta{
			Schema: target.Schema,
			Table:  target.Table,
			Reason: fmt.Sprintf("No se pudieron leer los metadatos de la tabla %s: %v", displayTableName(target.Schema, target.Table), err),
		}
	}
	if len(meta.Columns) == 0 {
		return EditMeta{
			Schema: target.Schema,
			Table:  target.Table,
			Reason: fmt.Sprintf("No se encontró la tabla base %s (puede ser una vista o no existir en el esquema actual).", displayTableName(target.Schema, target.Table)),
		}
	}
	return BuildEditMeta(dbType, target, resultCols, meta)
}

// LoadTableMeta resolves default schemas when schema is empty and loads TableMeta
// without scanning all database foreign keys (passing a non-nil empty FK slice).
func LoadTableMeta(
	ctx context.Context,
	conn *sql.DB,
	ext extractors.Extractor,
	dbType db.DatabaseType,
	currentDB string,
	schema string,
	table string,
) (db.TableMeta, error) {
	noFKs := []db.ForeignKey{}

	if schema != "" {
		meta, err := ext.TableMetaWithFKs(conn, schema, table, noFKs)
		if err != nil {
			return db.TableMeta{}, err
		}
		if len(meta.Columns) > 0 {
			return meta, nil
		}
		// SQL Server/MySQL are often case-insensitive; retry exact match if needed (already handled by collation).
		return meta, nil
	}

	switch dbType {
	case db.SQLServer:
		defSchema := queryString(ctx, conn, "SELECT SCHEMA_NAME()")
		if defSchema == "" {
			defSchema = "dbo"
		}
		meta, err := ext.TableMetaWithFKs(conn, defSchema, table, noFKs)
		if err != nil {
			return db.TableMeta{}, err
		}
		if len(meta.Columns) > 0 || strings.EqualFold(defSchema, "dbo") {
			return meta, nil
		}
		// SQL Server falls back to dbo when the object is not in the login's default schema.
		return ext.TableMetaWithFKs(conn, "dbo", table, noFKs)

	case db.PostgreSQL:
		// Respect PostgreSQL search_path via pg_table_is_visible.
		resolved := queryString(ctx, conn,
			`SELECT n.nspname
			 FROM pg_class c
			 INNER JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE c.relname = $1 AND c.relkind IN ('r', 'p') AND pg_table_is_visible(c.oid)
			 LIMIT 1`, table)
		if resolved == "" {
			resolved = queryString(ctx, conn, "SELECT current_schema()")
		}
		if resolved == "" {
			resolved = "public"
		}
		return ext.TableMetaWithFKs(conn, resolved, table, noFKs)

	case db.MySQL:
		defSchema := currentDB
		if defSchema == "" {
			defSchema = queryString(ctx, conn, "SELECT DATABASE()")
		}
		return ext.TableMetaWithFKs(conn, defSchema, table, noFKs)
	}

	return ext.TableMetaWithFKs(conn, schema, table, noFKs)
}

func queryString(ctx context.Context, conn *sql.DB, query string, args ...any) string {
	var s sql.NullString
	if err := conn.QueryRowContext(ctx, query, args...).Scan(&s); err != nil || !s.Valid {
		return ""
	}
	return s.String
}

// BuildEditMeta computes EditMeta purely from the parsed SELECT, actual result column
// names returned by the database driver, and TableMeta.
func BuildEditMeta(dbType db.DatabaseType, target SelectTarget, resultCols []string, meta db.TableMeta) EditMeta {
	em := EditMeta{
		Schema:  meta.Schema,
		Table:   meta.Name,
		Columns: make([]ColumnEditMeta, len(resultCols)),
	}
	if len(resultCols) == 0 || len(meta.Columns) == 0 {
		em.Reason = "La consulta no devolvió columnas editables."
		return em
	}

	// Build lookup map from table column name -> MetaColumn.
	colByExact := make(map[string]db.MetaColumn, len(meta.Columns))
	colByLower := make(map[string]db.MetaColumn, len(meta.Columns))
	for _, mc := range meta.Columns {
		colByExact[mc.Name] = mc
		colByLower[strings.ToLower(mc.Name)] = mc
	}
	findTableCol := func(name string) (db.MetaColumn, bool) {
		if mc, ok := colByExact[name]; ok {
			return mc, true
		}
		mc, ok := colByLower[strings.ToLower(name)]
		return mc, ok
	}

	// Map each result column index to its source column (if direct).
	mappedSource := make([]string, len(resultCols))
	mappedReason := make([]string, len(resultCols))

	starPositions := []int{}
	for i, it := range target.Items {
		if it.IsStar {
			starPositions = append(starPositions, i)
		}
	}

	if !target.HasStar && len(target.Items) == len(resultCols) {
		for i, it := range target.Items {
			if !it.IsDirect {
				mappedReason[i] = "Columna calculada en la consulta"
				continue
			}
			if mc, ok := findTableCol(it.SourceColumn); ok {
				mappedSource[i] = mc.Name
			} else {
				mappedReason[i] = "Columna no pertenece directamente a la tabla"
			}
		}
	} else if len(starPositions) == 1 && len(resultCols) >= len(target.Items)-1 {
		starPos := starPositions[0]
		prefixCount := starPos
		suffixCount := len(target.Items) - starPos - 1
		starEnd := len(resultCols) - suffixCount

		for i := 0; i < len(resultCols); i++ {
			switch {
			case i < prefixCount:
				it := target.Items[i]
				if !it.IsDirect {
					mappedReason[i] = "Columna calculada en la consulta"
				} else if mc, ok := findTableCol(it.SourceColumn); ok {
					mappedSource[i] = mc.Name
				} else {
					mappedReason[i] = "Columna no pertenece directamente a la tabla"
				}
			case i >= starEnd:
				it := target.Items[starPos+1+(i-starEnd)]
				if !it.IsDirect {
					mappedReason[i] = "Columna calculada en la consulta"
				} else if mc, ok := findTableCol(it.SourceColumn); ok {
					mappedSource[i] = mc.Name
				} else {
					mappedReason[i] = "Columna no pertenece directamente a la tabla"
				}
			default:
				if mc, ok := findTableCol(resultCols[i]); ok {
					mappedSource[i] = mc.Name
				} else {
					mappedReason[i] = "Columna no pertenece directamente a la tabla"
				}
			}
		}
	} else {
		// Fallback (e.g. multiple * in SELECT): match by result column name directly.
		for i, rc := range resultCols {
			if mc, ok := findTableCol(rc); ok {
				mappedSource[i] = mc.Name
			} else {
				mappedReason[i] = "Columna no pertenece directamente a la tabla"
			}
		}
	}

	// Count occurrences of each source column so duplicate selections stay read-only.
	sourceCount := map[string]int{}
	sourceFirstIdx := map[string]int{}
	for i, src := range mappedSource {
		if src == "" {
			continue
		}
		k := strings.ToLower(src)
		sourceCount[k]++
		if _, exists := sourceFirstIdx[k]; !exists {
			sourceFirstIdx[k] = i
		}
	}

	// Resolve row key: Primary Key first, then non-filtered NOT NULL Unique Index.
	keyCols, keyIndices, keyKind, keyName, missingPK := resolveRowKey(meta, colByLower, sourceCount, sourceFirstIdx)

	keySet := map[string]bool{}
	for _, kc := range keyCols {
		keySet[strings.ToLower(kc)] = true
	}

	editableColCount := 0
	for i, rc := range resultCols {
		cm := ColumnEditMeta{
			Index:      i,
			ResultName: rc,
		}
		src := mappedSource[i]
		if src == "" {
			cm.Editable = false
			cm.ReadOnlyReason = mappedReason[i]
			if cm.ReadOnlyReason == "" {
				cm.ReadOnlyReason = "Columna no editable"
			}
			em.Columns[i] = cm
			continue
		}

		mc, _ := findTableCol(src)
		cm.SourceColumn = mc.Name
		cm.DataType = mc.DataType
		cm.Nullable = mc.Nullable
		cm.IsKey = keySet[strings.ToLower(mc.Name)]

		if sourceCount[strings.ToLower(mc.Name)] > 1 {
			cm.Editable = false
			cm.ReadOnlyReason = "Columna duplicada en el SELECT"
		} else if roReason := columnReadOnlyReason(dbType, mc); roReason != "" {
			cm.Editable = false
			cm.ReadOnlyReason = roReason
		} else {
			cm.Editable = true
			editableColCount++
		}
		em.Columns[i] = cm
	}

	if len(keyCols) == 0 {
		em.Editable = false
		em.MissingKeyColumns = missingPK
		tblLabel := displayTableName(meta.Schema, meta.Name)
		if len(missingPK) > 0 {
			em.Reason = fmt.Sprintf("Incluye la llave primaria (%s) en el SELECT para habilitar la edición en %s.", strings.Join(missingPK, ", "), tblLabel)
		} else if hasAnyUniqueIndex(meta) {
			em.Reason = fmt.Sprintf("Incluye todas las columnas de una llave primaria o índice UNIQUE (NOT NULL) en el SELECT para editar %s.", tblLabel)
		} else {
			em.Reason = fmt.Sprintf("La tabla %s no tiene llave primaria ni índice único (requisito para editar con seguridad).", tblLabel)
		}
		return em
	}

	if editableColCount == 0 {
		em.Editable = false
		em.KeyKind = keyKind
		em.KeyName = keyName
		em.KeyColumns = keyCols
		em.KeyColumnIndices = keyIndices
		em.Reason = "Ninguna de las columnas seleccionadas es editable (todas son IDENTITY, calculadas o de solo lectura)."
		return em
	}

	em.Editable = true
	em.KeyKind = keyKind
	em.KeyName = keyName
	em.KeyColumns = keyCols
	em.KeyColumnIndices = keyIndices
	return em
}

func resolveRowKey(
	meta db.TableMeta,
	colByLower map[string]db.MetaColumn,
	sourceCount map[string]int,
	sourceFirstIdx map[string]int,
) (keyCols []string, keyIndices []int, keyKind, keyName string, missingPK []string) {
	if len(meta.PrimaryKey) > 0 {
		indices := make([]int, 0, len(meta.PrimaryKey))
		for _, pk := range meta.PrimaryKey {
			k := strings.ToLower(pk)
			if sourceCount[k] == 1 {
				indices = append(indices, sourceFirstIdx[k])
			} else {
				missingPK = append(missingPK, pk)
			}
		}
		if len(missingPK) == 0 {
			return append([]string(nil), meta.PrimaryKey...), indices, "PRIMARY_KEY", meta.PrimaryName, nil
		}
	}

	// Fallback: non-filtered UNIQUE index whose columns are all NOT NULL and uniquely present in SELECT.
	for _, ix := range meta.Indexes {
		if !ix.Unique || ix.Filtered || len(ix.Columns) == 0 {
			continue
		}
		indices := make([]int, 0, len(ix.Columns))
		valid := true
		for _, col := range ix.Columns {
			k := strings.ToLower(col)
			mc, ok := colByLower[k]
			if !ok || mc.Nullable || sourceCount[k] != 1 {
				valid = false
				break
			}
			indices = append(indices, sourceFirstIdx[k])
		}
		if valid {
			return append([]string(nil), ix.Columns...), indices, "UNIQUE_INDEX", ix.Name, nil
		}
	}

	return nil, nil, "", "", missingPK
}

func hasAnyUniqueIndex(meta db.TableMeta) bool {
	for _, ix := range meta.Indexes {
		if ix.Unique && !ix.Filtered && len(ix.Columns) > 0 {
			return true
		}
	}
	return false
}

func columnReadOnlyReason(dbType db.DatabaseType, mc db.MetaColumn) string {
	if mc.Identity {
		return "Columna IDENTITY / auto-incremental"
	}
	if mc.Computed {
		return "Columna calculada de la tabla"
	}
	base := baseTypeName(mc.DataType)
	if dbType == db.SQLServer && (base == "TIMESTAMP" || base == "ROWVERSION") {
		return "Columna rowversion / timestamp administrada por el motor"
	}
	if isNonEditableBinaryOrSpatial(dbType, base) {
		return fmt.Sprintf("Tipo de dato %s no editable directamente en la grilla", mc.DataType)
	}
	return ""
}

func isNonEditableBinaryOrSpatial(dbType db.DatabaseType, base string) bool {
	switch base {
	case "BINARY", "VARBINARY", "IMAGE", "BLOB", "TINYBLOB", "MEDIUMBLOB", "LONGBLOB",
		"BYTEA", "ROWVERSION", "GEOGRAPHY", "GEOMETRY", "HIERARCHYID", "SQL_VARIANT":
		return true
	}
	if strings.Contains(base, "BINARY") || strings.Contains(base, "BLOB") {
		return true
	}
	if dbType == db.MySQL && base == "BIT" {
		// MySQL BIT(n) with n > 1 is binary; BIT(1) handled safely, keep general BIT read-only only if >1?
		// Keep simple: allow BIT(1) by checking exact type in callers if needed; base here is BIT.
		return false
	}
	return false
}

func baseTypeName(typ string) string {
	s := strings.ToUpper(strings.TrimSpace(typ))
	if i := strings.IndexByte(s, '('); i >= 0 {
		s = strings.TrimSpace(s[:i])
	}
	// Strip trailing UNSIGNED / ZEROFILL in MySQL
	if f := strings.Fields(s); len(f) > 1 {
		// Preserve multi-word types like "CHARACTER VARYING", "DOUBLE PRECISION", "TIMESTAMP WITHOUT TIME ZONE"
		last := f[len(f)-1]
		if last == "UNSIGNED" || last == "ZEROFILL" {
			s = strings.Join(f[:len(f)-1], " ")
		}
	}
	return s
}

func displayTableName(schema, table string) string {
	if schema == "" {
		return table
	}
	return schema + "." + table
}
