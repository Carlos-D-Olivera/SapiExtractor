package gridedit

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"sp-extractor-wails/pkg/db"
)

var (
	numericPattern = regexp.MustCompile(`^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$`)
	isoSpaceDT     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?$`)
)

// BindParam converts a string cell value into a dialect-specific SQL placeholder
// expression and typed argument. When val == nil, it returns literal "NULL" with
// hasArg = false so drivers never suffer nil-type inference issues.
func BindParam(dbType db.DatabaseType, dataType string, val *string, paramIdx int) (sqlExpr string, arg any, hasArg bool, err error) {
	if val == nil {
		return "NULL", nil, false, nil
	}

	raw := *val
	base := baseTypeName(dataType)
	placeholder := paramPlaceholder(dbType, paramIdx)

	switch dbType {
	case db.SQLServer:
		return bindSQLServer(base, dataType, raw, placeholder)
	case db.PostgreSQL:
		return bindPostgres(base, dataType, raw, placeholder)
	case db.MySQL:
		return bindMySQL(base, dataType, raw, placeholder)
	default:
		return placeholder, raw, true, nil
	}
}

func paramPlaceholder(dbType db.DatabaseType, idx int) string {
	switch dbType {
	case db.SQLServer:
		return fmt.Sprintf("@p%d", idx)
	case db.PostgreSQL:
		return fmt.Sprintf("$%d", idx)
	default:
		return "?"
	}
}

func bindSQLServer(base, dataType, raw, ph string) (string, any, bool, error) {
	trimmed := strings.TrimSpace(raw)
	switch base {
	case "TINYINT", "SMALLINT", "INT", "INTEGER", "BIGINT":
		n, err := strconv.ParseInt(trimmed, 10, 64)
		if err != nil {
			return "", nil, false, fmt.Errorf("valor entero inválido %q para tipo %s", raw, dataType)
		}
		return ph, n, true, nil
	case "BIT":
		b, ok := parseBoolValue(trimmed)
		if !ok {
			return "", nil, false, fmt.Errorf("valor booleano inválido %q para tipo %s (usa 1/0 o true/false)", raw, dataType)
		}
		return ph, b, true, nil
	case "FLOAT", "REAL":
		f, err := strconv.ParseFloat(trimmed, 64)
		if err != nil {
			return "", nil, false, fmt.Errorf("valor numérico inválido %q para tipo %s", raw, dataType)
		}
		return ph, f, true, nil
	case "MONEY":
		return fmt.Sprintf("CAST(%s AS money)", ph), trimmed, true, nil
	case "SMALLMONEY":
		return fmt.Sprintf("CAST(%s AS smallmoney)", ph), trimmed, true, nil
	case "XML":
		return fmt.Sprintf("CAST(%s AS xml)", ph), raw, true, nil
	case "DATE", "DATETIME", "DATETIME2", "SMALLDATETIME", "DATETIMEOFFSET":
		return ph, normalizeSQLServerDateArg(base, trimmed), true, nil
	default:
		// DECIMAL/NUMERIC/VARCHAR/NVARCHAR/CHAR/NCHAR/UNIQUEIDENTIFIER/TIME:
		// passing string preserves full decimal precision and Unicode characters.
		return ph, raw, true, nil
	}
}

// normalizeSQLServerDateArg avoids SQL Server LANGUAGE/DATEFORMAT dmy failures
// (where '2026-12-23 16:04:50' is misparsed as YYYY-DD-MM for DATETIME).
func normalizeSQLServerDateArg(base, trimmed string) any {
	if base == "DATETIMEOFFSET" {
		for _, layout := range []string{
			"2006-01-02 15:04:05.9999999 -07:00",
			"2006-01-02 15:04:05.9999999-07:00",
			time.RFC3339Nano,
		} {
			if t, err := time.Parse(layout, trimmed); err == nil {
				return t
			}
		}
		return trimmed
	}

	if base == "DATE" {
		if t, err := time.Parse("2006-01-02", trimmed); err == nil {
			return t
		}
	}

	// ISO-8601 with 'T' is language-independent in SQL Server for DATETIME/DATETIME2/SMALLDATETIME.
	if isoSpaceDT.MatchString(trimmed) {
		fields := strings.Fields(trimmed)
		if len(fields) == 2 {
			return fields[0] + "T" + fields[1]
		}
	}
	if t, err := time.Parse("2006-01-02", trimmed); err == nil {
		// Unambiguous YYYYMMDD string works for DATE, DATETIME, SMALLDATETIME, DATETIME2 regardless of DATEFORMAT.
		return t.Format("20060102")
	}
	// Any other user-supplied date format is delegated to SQL Server (SQLDbx behavior).
	return trimmed
}

func bindPostgres(base, dataType, raw, ph string) (string, any, bool, error) {
	trimmed := strings.TrimSpace(raw)
	switch base {
	case "SMALLINT", "INT2", "INTEGER", "INT", "INT4", "BIGINT", "INT8", "SERIAL", "BIGSERIAL", "SMALLSERIAL":
		n, err := strconv.ParseInt(trimmed, 10, 64)
		if err != nil {
			return "", nil, false, fmt.Errorf("valor entero inválido %q para tipo %s", raw, dataType)
		}
		return ph, n, true, nil
	case "BOOLEAN", "BOOL":
		b, ok := parseBoolValue(trimmed)
		if !ok {
			return "", nil, false, fmt.Errorf("valor booleano inválido %q para tipo %s (usa true/false o 1/0)", raw, dataType)
		}
		return ph, b, true, nil
	case "REAL", "FLOAT4", "DOUBLE PRECISION", "FLOAT8":
		f, err := strconv.ParseFloat(trimmed, 64)
		if err != nil {
			return "", nil, false, fmt.Errorf("valor numérico inválido %q para tipo %s", raw, dataType)
		}
		return ph, f, true, nil
	case "CHARACTER VARYING", "VARCHAR", "CHARACTER", "CHAR", "TEXT", "BPCHAR", "NAME":
		return ph, raw, true, nil
	default:
		// Explicit CAST handles numeric, uuid, json, jsonb, date, timestamp, inet, enums, etc. cleanly in pgx.
		if safeCastType(dataType) {
			return fmt.Sprintf("CAST(%s AS %s)", ph, dataType), trimmed, true, nil
		}
		return ph, raw, true, nil
	}
}

func bindMySQL(base, dataType, raw, ph string) (string, any, bool, error) {
	trimmed := strings.TrimSpace(raw)
	switch base {
	case "TINYINT":
		// MySQL uses TINYINT(1) for booleans.
		if strings.EqualFold(strings.TrimSpace(dataType), "tinyint(1)") {
			if b, ok := parseBoolValue(trimmed); ok {
				if b {
					return ph, int64(1), true, nil
				}
				return ph, int64(0), true, nil
			}
		}
		n, err := strconv.ParseInt(trimmed, 10, 64)
		if err != nil {
			return "", nil, false, fmt.Errorf("valor entero inválido %q para tipo %s", raw, dataType)
		}
		return ph, n, true, nil
	case "SMALLINT", "MEDIUMINT", "INT", "INTEGER", "BIGINT", "YEAR":
		n, err := strconv.ParseInt(trimmed, 10, 64)
		if err != nil {
			return "", nil, false, fmt.Errorf("valor entero inválido %q para tipo %s", raw, dataType)
		}
		return ph, n, true, nil
	case "BOOL", "BOOLEAN":
		b, ok := parseBoolValue(trimmed)
		if !ok {
			return "", nil, false, fmt.Errorf("valor booleano inválido %q para tipo %s (usa 1/0 o true/false)", raw, dataType)
		}
		if b {
			return ph, int64(1), true, nil
		}
		return ph, int64(0), true, nil
	case "FLOAT", "DOUBLE", "DOUBLE PRECISION", "REAL":
		f, err := strconv.ParseFloat(trimmed, 64)
		if err != nil {
			return "", nil, false, fmt.Errorf("valor numérico inválido %q para tipo %s", raw, dataType)
		}
		return ph, f, true, nil
	default:
		return ph, raw, true, nil
	}
}

func parseBoolValue(s string) (bool, bool) {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "1", "t", "true", "y", "yes", "si", "sí", "on":
		return true, true
	case "0", "f", "false", "n", "no", "off":
		return false, true
	default:
		return false, false
	}
}

// safeCastType guards against malformed type strings before interpolating into CAST($1 AS <type>).
var safePGTypeRe = regexp.MustCompile(`^[A-Za-z0-9_.\s,"()\[\]]+$`)

func safeCastType(dataType string) bool {
	t := strings.TrimSpace(dataType)
	return t != "" && safePGTypeRe.MatchString(t) && !strings.Contains(t, "--") && !strings.Contains(t, ";")
}

// FormatPreviewLiteral renders a human-readable SQL literal for "Ver SQL" and the Messages log.
func FormatPreviewLiteral(dbType db.DatabaseType, dataType string, val *string) string {
	if val == nil {
		return "NULL"
	}
	raw := *val
	trimmed := strings.TrimSpace(raw)
	base := baseTypeName(dataType)

	if isBoolColumnType(dbType, base, dataType) {
		if b, ok := parseBoolValue(trimmed); ok {
			if dbType == db.PostgreSQL {
				if b {
					return "TRUE"
				}
				return "FALSE"
			}
			if b {
				return "1"
			}
			return "0"
		}
	}
	if isNumericColumnType(base) && numericPattern.MatchString(trimmed) {
		return trimmed
	}
	switch dbType {
	case db.SQLServer:
		return "N'" + strings.ReplaceAll(raw, "'", "''") + "'"
	case db.MySQL:
		esc := strings.ReplaceAll(raw, `\`, `\\`)
		esc = strings.ReplaceAll(esc, "'", "''")
		return "'" + esc + "'"
	default:
		return "'" + strings.ReplaceAll(raw, "'", "''") + "'"
	}
}

func isNumericColumnType(base string) bool {
	switch base {
	case "TINYINT", "SMALLINT", "MEDIUMINT", "INT", "INTEGER", "BIGINT",
		"INT2", "INT4", "INT8", "SERIAL", "BIGSERIAL", "SMALLSERIAL",
		"DECIMAL", "NUMERIC", "NUMBER", "MONEY", "SMALLMONEY",
		"FLOAT", "FLOAT4", "FLOAT8", "REAL", "DOUBLE", "DOUBLE PRECISION", "YEAR":
		return true
	}
	return false
}

func isBoolColumnType(dbType db.DatabaseType, base, rawType string) bool {
	switch base {
	case "BOOL", "BOOLEAN":
		return true
	case "BIT":
		return dbType == db.SQLServer
	case "TINYINT":
		return dbType == db.MySQL && strings.EqualFold(strings.TrimSpace(rawType), "tinyint(1)")
	}
	return false
}
