package gridedit

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"sp-extractor-wails/pkg/db"
	"sp-extractor-wails/pkg/db/scriptgen"
)

// CellFormatter converts a scanned database value into its grid string representation.
type CellFormatter func(v any, types []string, colIdx int) *string

// ValidateRequest verifies that every table column, key set and change in req
// matches the authoritative TableMeta before building or executing SQL.
func ValidateRequest(dbType db.DatabaseType, meta db.TableMeta, req ApplyRequest) error {
	if len(meta.Columns) == 0 {
		return fmt.Errorf("no se encontraron columnas para la tabla %s", displayTableName(req.Schema, req.Table))
	}
	if len(req.Rows) == 0 {
		return fmt.Errorf("no hay cambios pendientes para guardar")
	}

	colMap := make(map[string]db.MetaColumn, len(meta.Columns))
	for _, mc := range meta.Columns {
		colMap[strings.ToLower(mc.Name)] = mc
	}

	validKeySets := collectValidKeySets(meta, colMap)
	if len(validKeySets) == 0 {
		return fmt.Errorf("la tabla %s no tiene llave primaria ni índice único válido para actualizar con seguridad", displayTableName(meta.Schema, meta.Name))
	}

	for _, r := range req.Rows {
		rowNum := r.RowIndex + 1
		if len(r.Changes) == 0 {
			return fmt.Errorf("fila %d: no tiene columnas modificadas", rowNum)
		}
		if len(r.Keys) == 0 {
			return fmt.Errorf("fila %d: faltan los valores de llave primaria / única", rowNum)
		}

		// Validate keys match either PK or a valid non-filtered NOT NULL unique index.
		keyCols := make([]string, 0, len(r.Keys))
		seenKey := map[string]bool{}
		for _, kv := range r.Keys {
			lk := strings.ToLower(kv.Column)
			if seenKey[lk] {
				return fmt.Errorf("fila %d: columna clave duplicada %q", rowNum, kv.Column)
			}
			seenKey[lk] = true
			if _, ok := colMap[lk]; !ok {
				return fmt.Errorf("fila %d: la columna clave %q no existe en la tabla", rowNum, kv.Column)
			}
			if kv.Value == nil {
				return fmt.Errorf("fila %d: la columna clave %q tiene valor NULL y no permite identificar un registro único", rowNum, kv.Column)
			}
			keyCols = append(keyCols, lk)
		}
		if !matchesAnyKeySet(keyCols, validKeySets) {
			return fmt.Errorf("fila %d: las columnas de la cláusula WHERE no corresponden a la llave primaria ni a un índice único válido", rowNum)
		}

		// Validate each changed column exists, is editable, and obeys nullability.
		seenChange := map[string]bool{}
		for _, ch := range r.Changes {
			lc := strings.ToLower(ch.Column)
			if seenChange[lc] {
				return fmt.Errorf("fila %d: columna duplicada en cambios (%q)", rowNum, ch.Column)
			}
			seenChange[lc] = true
			mc, ok := colMap[lc]
			if !ok {
				return fmt.Errorf("fila %d: la columna %q no existe en la tabla", rowNum, ch.Column)
			}
			if ro := columnReadOnlyReason(dbType, mc); ro != "" {
				return fmt.Errorf("fila %d, columna %s: %s", rowNum, mc.Name, ro)
			}
			if ch.Value == nil && !mc.Nullable {
				return fmt.Errorf("fila %d, columna %s: no admite NULL (escribe '' para cadena vacía)", rowNum, mc.Name)
			}
		}
	}

	return nil
}

func collectValidKeySets(meta db.TableMeta, colMap map[string]db.MetaColumn) []map[string]bool {
	var sets []map[string]bool
	if len(meta.PrimaryKey) > 0 {
		s := make(map[string]bool, len(meta.PrimaryKey))
		for _, pk := range meta.PrimaryKey {
			s[strings.ToLower(pk)] = true
		}
		sets = append(sets, s)
	}
	for _, ix := range meta.Indexes {
		if !ix.Unique || ix.Filtered || len(ix.Columns) == 0 {
			continue
		}
		valid := true
		s := make(map[string]bool, len(ix.Columns))
		for _, c := range ix.Columns {
			lc := strings.ToLower(c)
			mc, ok := colMap[lc]
			if !ok || mc.Nullable {
				valid = false
				break
			}
			s[lc] = true
		}
		if valid {
			sets = append(sets, s)
		}
	}
	return sets
}

func matchesAnyKeySet(cols []string, validSets []map[string]bool) bool {
	for _, s := range validSets {
		if len(cols) != len(s) {
			continue
		}
		ok := true
		for _, c := range cols {
			if !s[c] {
				ok = false
				break
			}
		}
		if ok {
			return true
		}
	}
	return false
}

// BuildPreviewSQL renders human-readable UPDATE statements for "Ver SQL" and the Messages log.
func BuildPreviewSQL(dbType db.DatabaseType, meta db.TableMeta, req ApplyRequest) (script string, statements []string, err error) {
	if err := ValidateRequest(dbType, meta, req); err != nil {
		return "", nil, err
	}

	colMap := make(map[string]db.MetaColumn, len(meta.Columns))
	for _, mc := range meta.Columns {
		colMap[strings.ToLower(mc.Name)] = mc
	}
	tableSQL := scriptgen.QualifiedName(dbType, meta.Schema, meta.Name)

	statements = make([]string, 0, len(req.Rows))
	for _, r := range req.Rows {
		setParts := make([]string, 0, len(r.Changes))
		for _, ch := range r.Changes {
			mc := colMap[strings.ToLower(ch.Column)]
			lit := FormatPreviewLiteral(dbType, mc.DataType, ch.Value)
			setParts = append(setParts, fmt.Sprintf("%s = %s", scriptgen.QuoteIdent(dbType, mc.Name), lit))
		}
		whereParts := make([]string, 0, len(r.Keys))
		for _, kv := range r.Keys {
			mc := colMap[strings.ToLower(kv.Column)]
			lit := FormatPreviewLiteral(dbType, mc.DataType, kv.Value)
			whereParts = append(whereParts, fmt.Sprintf("%s = %s", scriptgen.QuoteIdent(dbType, mc.Name), lit))
		}
		stmt := fmt.Sprintf("UPDATE %s\nSET %s\nWHERE %s;",
			tableSQL,
			strings.Join(setParts, ",\n    "),
			strings.Join(whereParts, "\n  AND "),
		)
		statements = append(statements, stmt)
	}

	var b strings.Builder
	fmt.Fprintf(&b, "-- %d fila(s) a actualizar en %s\n", len(req.Rows), tableSQL)
	if dbType == db.SQLServer {
		b.WriteString("BEGIN TRANSACTION;\n\n")
	} else if dbType == db.PostgreSQL {
		b.WriteString("BEGIN;\n\n")
	} else {
		b.WriteString("START TRANSACTION;\n\n")
	}
	b.WriteString(strings.Join(statements, "\n\n"))
	b.WriteString("\n\nCOMMIT;\n")
	return b.String(), statements, nil
}

// Apply executes all RowUpdates inside a single atomic database transaction.
// Every UPDATE must match exactly 1 row; otherwise the entire transaction is rolled back.
func Apply(
	ctx context.Context,
	conn *sql.DB,
	dbType db.DatabaseType,
	meta db.TableMeta,
	req ApplyRequest,
	formatCell CellFormatter,
) (ApplyResponse, error) {
	start := time.Now()
	resp := ApplyResponse{ErrorRow: -1}

	if err := ValidateRequest(dbType, meta, req); err != nil {
		resp.Error = err.Error()
		resp.DurationMs = time.Since(start).Milliseconds()
		return resp, nil
	}

	_, previewStmts, err := BuildPreviewSQL(dbType, meta, req)
	if err != nil {
		resp.Error = err.Error()
		resp.DurationMs = time.Since(start).Milliseconds()
		return resp, nil
	}

	colMap := make(map[string]db.MetaColumn, len(meta.Columns))
	for _, mc := range meta.Columns {
		colMap[strings.ToLower(mc.Name)] = mc
	}
	tableSQL := scriptgen.QualifiedName(dbType, meta.Schema, meta.Name)

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return resp, fmt.Errorf("no se pudo iniciar la transacción: %w", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback()
		}
	}()

	refreshed := make([]RefreshedRow, 0, len(req.Rows))

	for _, r := range req.Rows {
		rowNum := r.RowIndex + 1
		query, args, err := buildParameterizedUpdate(dbType, tableSQL, colMap, r)
		if err != nil {
			resp.Error = fmt.Sprintf("Fila %d: %v. Se revirtieron todos los cambios.", rowNum, err)
			resp.ErrorRow = r.RowIndex
			resp.DurationMs = time.Since(start).Milliseconds()
			return resp, nil
		}

		affected, err := execUpdateCount(ctx, tx, dbType, tableSQL, colMap, r, query, args)
		if err != nil {
			resp.Error = fmt.Sprintf("Fila %d: %v. Se revirtieron todos los cambios.", rowNum, err)
			resp.ErrorRow = r.RowIndex
			resp.DurationMs = time.Since(start).Milliseconds()
			return resp, nil
		}
		if affected == 0 {
			resp.Error = fmt.Sprintf("Fila %d: no se encontró el registro en la base de datos (pudo haber sido modificado o eliminado por otro usuario). Se revirtieron todos los cambios.", rowNum)
			resp.ErrorRow = r.RowIndex
			resp.DurationMs = time.Since(start).Milliseconds()
			return resp, nil
		}
		if affected > 1 {
			resp.Error = fmt.Sprintf("Fila %d: la actualización afectaría %d filas en lugar de 1. Se revirtieron todos los cambios por seguridad.", rowNum, affected)
			resp.ErrorRow = r.RowIndex
			resp.DurationMs = time.Since(start).Milliseconds()
			return resp, nil
		}

		if len(req.SelectColumns) > 0 && formatCell != nil {
			if vals, ok := refetchUpdatedRow(ctx, tx, dbType, tableSQL, colMap, req.SelectColumns, r, formatCell); ok {
				refreshed = append(refreshed, RefreshedRow{
					RowIndex: r.RowIndex,
					Values:   vals,
				})
			}
		}
	}

	if err := tx.Commit(); err != nil {
		resp.Error = fmt.Sprintf("Error al confirmar la transacción (COMMIT): %v", err)
		resp.DurationMs = time.Since(start).Milliseconds()
		return resp, nil
	}
	committed = true

	resp.Applied = true
	resp.UpdatedRows = len(req.Rows)
	resp.DurationMs = time.Since(start).Milliseconds()
	resp.Statements = previewStmts
	resp.Refreshed = refreshed
	return resp, nil
}

func buildParameterizedUpdate(
	dbType db.DatabaseType,
	tableSQL string,
	colMap map[string]db.MetaColumn,
	r RowUpdate,
) (string, []any, error) {
	var args []any
	paramIdx := 1

	setParts := make([]string, 0, len(r.Changes))
	for _, ch := range r.Changes {
		mc := colMap[strings.ToLower(ch.Column)]
		expr, arg, hasArg, err := BindParam(dbType, mc.DataType, ch.Value, paramIdx)
		if err != nil {
			return "", nil, fmt.Errorf("columna %s: %w", mc.Name, err)
		}
		if hasArg {
			args = append(args, arg)
			paramIdx++
		}
		setParts = append(setParts, fmt.Sprintf("%s = %s", scriptgen.QuoteIdent(dbType, mc.Name), expr))
	}

	whereParts := make([]string, 0, len(r.Keys))
	for _, kv := range r.Keys {
		mc := colMap[strings.ToLower(kv.Column)]
		expr, arg, hasArg, err := BindParam(dbType, mc.DataType, kv.Value, paramIdx)
		if err != nil {
			return "", nil, fmt.Errorf("llave %s: %w", mc.Name, err)
		}
		if hasArg {
			args = append(args, arg)
			paramIdx++
		}
		whereParts = append(whereParts, fmt.Sprintf("%s = %s", scriptgen.QuoteIdent(dbType, mc.Name), expr))
	}

	query := fmt.Sprintf("UPDATE %s SET %s WHERE %s",
		tableSQL,
		strings.Join(setParts, ", "),
		strings.Join(whereParts, " AND "),
	)
	return query, args, nil
}

func execUpdateCount(
	ctx context.Context,
	tx *sql.Tx,
	dbType db.DatabaseType,
	tableSQL string,
	colMap map[string]db.MetaColumn,
	r RowUpdate,
	query string,
	args []any,
) (int64, error) {
	if dbType == db.SQLServer {
		// SELECT @@ROWCOUNT returns the exact rowcount of the UPDATE statement itself,
		// immune to AFTER UPDATE triggers and SET NOCOUNT ON.
		var affected int64
		if err := tx.QueryRowContext(ctx, query+"; SELECT @@ROWCOUNT;", args...).Scan(&affected); err != nil {
			return 0, err
		}
		return affected, nil
	}

	res, err := tx.ExecContext(ctx, query, args...)
	if err != nil {
		return 0, err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return 0, err
	}

	// MySQL without clientFoundRows=true returns 0 when the new value equals the existing value.
	// Verify within the same transaction whether the target row still exists uniquely.
	if dbType == db.MySQL && affected == 0 {
		count, cerr := countMatchingRows(ctx, tx, dbType, tableSQL, colMap, r.Keys)
		if cerr != nil {
			return 0, cerr
		}
		return count, nil
	}
	return affected, nil
}

func countMatchingRows(
	ctx context.Context,
	tx *sql.Tx,
	dbType db.DatabaseType,
	tableSQL string,
	colMap map[string]db.MetaColumn,
	keys []CellValue,
) (int64, error) {
	var args []any
	whereParts := make([]string, 0, len(keys))
	paramIdx := 1
	for _, kv := range keys {
		mc := colMap[strings.ToLower(kv.Column)]
		expr, arg, hasArg, err := BindParam(dbType, mc.DataType, kv.Value, paramIdx)
		if err != nil {
			return 0, err
		}
		if hasArg {
			args = append(args, arg)
			paramIdx++
		}
		whereParts = append(whereParts, fmt.Sprintf("%s = %s", scriptgen.QuoteIdent(dbType, mc.Name), expr))
	}
	q := fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE %s", tableSQL, strings.Join(whereParts, " AND "))
	var n int64
	if err := tx.QueryRowContext(ctx, q, args...).Scan(&n); err != nil {
		return 0, err
	}
	return n, nil
}

// refetchUpdatedRow reads back the updated row's real columns inside the same transaction
// using the post-update key values (in case a non-identity PK column was modified).
func refetchUpdatedRow(
	ctx context.Context,
	tx *sql.Tx,
	dbType db.DatabaseType,
	tableSQL string,
	colMap map[string]db.MetaColumn,
	selectCols []string,
	r RowUpdate,
	formatCell CellFormatter,
) ([]*string, bool) {
	// Only re-fetch real table columns; empty entries correspond to expressions in SELECT.
	realIndices := make([]int, 0, len(selectCols))
	quotedCols := make([]string, 0, len(selectCols))
	for i, c := range selectCols {
		if c == "" {
			continue
		}
		mc, ok := colMap[strings.ToLower(c)]
		if !ok {
			continue
		}
		realIndices = append(realIndices, i)
		quotedCols = append(quotedCols, scriptgen.QuoteIdent(dbType, mc.Name))
	}
	if len(quotedCols) == 0 {
		return nil, false
	}

	// Build effective post-update key values (prefer new value if a key column itself was changed).
	changedMap := map[string]*string{}
	for _, ch := range r.Changes {
		changedMap[strings.ToLower(ch.Column)] = ch.Value
	}
	var args []any
	whereParts := make([]string, 0, len(r.Keys))
	paramIdx := 1
	for _, kv := range r.Keys {
		lc := strings.ToLower(kv.Column)
		mc := colMap[lc]
		val := kv.Value
		if nextVal, edited := changedMap[lc]; edited {
			val = nextVal
		}
		expr, arg, hasArg, err := BindParam(dbType, mc.DataType, val, paramIdx)
		if err != nil {
			return nil, false
		}
		if hasArg {
			args = append(args, arg)
			paramIdx++
		}
		whereParts = append(whereParts, fmt.Sprintf("%s = %s", scriptgen.QuoteIdent(dbType, mc.Name), expr))
	}

	q := fmt.Sprintf("SELECT %s FROM %s WHERE %s",
		strings.Join(quotedCols, ", "),
		tableSQL,
		strings.Join(whereParts, " AND "),
	)
	rows, err := tx.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, false
	}
	defer rows.Close()

	var typeNames []string
	if cts, err := rows.ColumnTypes(); err == nil {
		typeNames = make([]string, len(cts))
		for i, ct := range cts {
			typeNames[i] = ct.DatabaseTypeName()
		}
	}
	if !rows.Next() {
		return nil, false
	}
	vals := make([]any, len(quotedCols))
	ptrs := make([]any, len(quotedCols))
	for i := range vals {
		ptrs[i] = &vals[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, false
	}

	// Populate full slice aligned with selectCols (nil for expression columns; frontend only overwrites realIndices).
	out := make([]*string, len(selectCols))
	for k, origIdx := range realIndices {
		out[origIdx] = formatCell(vals[k], typeNames, k)
	}
	return out, true
}
