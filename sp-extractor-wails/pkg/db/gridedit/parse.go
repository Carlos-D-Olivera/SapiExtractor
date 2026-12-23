package gridedit

import (
	"strings"
	"unicode"
)

// SelectItem represents one top-level item in a SELECT projection list.
type SelectItem struct {
	IsStar       bool
	IsDirect     bool
	Qualifier    string
	SourceColumn string
	OutputAlias  string
}

// SelectTarget holds the parsed source table and projection list of a single-table SELECT.
type SelectTarget struct {
	Valid    bool
	Reason   string
	Database string
	Schema   string
	Table    string
	Alias    string
	HasStar  bool
	Items    []SelectItem
}

type tokenKind int

const (
	tokWord tokenKind = iota
	tokQuotedIdent
	tokString
	tokNumber
	tokLParen
	tokRParen
	tokComma
	tokDot
	tokStar
	tokEq
	tokSemi
	tokOther
)

type token struct {
	kind tokenKind
	raw  string
	val  string // unquoted value for identifiers/strings
}

// SplitTopLevelStatements splits a SQL batch on top-level semicolons, ignoring
// semicolons inside string literals, quoted identifiers, and comments.
func SplitTopLevelStatements(sqlText string) []string {
	var out []string
	start := 0
	n := len(sqlText)
	i := 0
	for i < n {
		c := sqlText[i]
		// Line comment --
		if c == '-' && i+1 < n && sqlText[i+1] == '-' {
			i += 2
			for i < n && sqlText[i] != '\n' {
				i++
			}
			continue
		}
		// Block comment /* ... */
		if c == '/' && i+1 < n && sqlText[i+1] == '*' {
			i += 2
			for i+1 < n && !(sqlText[i] == '*' && sqlText[i+1] == '/') {
				i++
			}
			if i+1 < n {
				i += 2
			} else {
				i = n
			}
			continue
		}
		// Single-quoted string literal
		if c == '\'' {
			i++
			for i < n {
				if sqlText[i] == '\'' {
					if i+1 < n && sqlText[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		// Quoted identifiers: [...], "...", `...`
		if c == '[' {
			i++
			for i < n {
				if sqlText[i] == ']' {
					if i+1 < n && sqlText[i+1] == ']' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		if c == '"' || c == '`' {
			q := c
			i++
			for i < n {
				if sqlText[i] == q {
					if i+1 < n && sqlText[i+1] == q {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		if c == ';' {
			part := strings.TrimSpace(sqlText[start:i])
			if part != "" {
				out = append(out, part)
			}
			start = i + 1
		}
		i++
	}
	if tail := strings.TrimSpace(sqlText[start:]); tail != "" {
		out = append(out, tail)
	}
	return out
}

func tokenizeSQL(s string) []token {
	var toks []token
	n := len(s)
	i := 0
	for i < n {
		c := s[i]
		if unicode.IsSpace(rune(c)) {
			i++
			continue
		}
		// Line comment
		if c == '-' && i+1 < n && s[i+1] == '-' {
			i += 2
			for i < n && s[i] != '\n' {
				i++
			}
			continue
		}
		// Block comment
		if c == '/' && i+1 < n && s[i+1] == '*' {
			i += 2
			for i+1 < n && !(s[i] == '*' && s[i+1] == '/') {
				i++
			}
			if i+1 < n {
				i += 2
			} else {
				i = n
			}
			continue
		}
		// N'...' Unicode string literal
		if (c == 'N' || c == 'n') && i+1 < n && s[i+1] == '\'' {
			start := i
			i += 2
			var b strings.Builder
			for i < n {
				if s[i] == '\'' {
					if i+1 < n && s[i+1] == '\'' {
						b.WriteByte('\'')
						i += 2
						continue
					}
					i++
					break
				}
				b.WriteByte(s[i])
				i++
			}
			toks = append(toks, token{kind: tokString, raw: s[start:i], val: b.String()})
			continue
		}
		// '...' string literal
		if c == '\'' {
			start := i
			i++
			var b strings.Builder
			for i < n {
				if s[i] == '\'' {
					if i+1 < n && s[i+1] == '\'' {
						b.WriteByte('\'')
						i += 2
						continue
					}
					i++
					break
				}
				b.WriteByte(s[i])
				i++
			}
			toks = append(toks, token{kind: tokString, raw: s[start:i], val: b.String()})
			continue
		}
		// [ident]
		if c == '[' {
			start := i
			i++
			var b strings.Builder
			for i < n {
				if s[i] == ']' {
					if i+1 < n && s[i+1] == ']' {
						b.WriteByte(']')
						i += 2
						continue
					}
					i++
					break
				}
				b.WriteByte(s[i])
				i++
			}
			toks = append(toks, token{kind: tokQuotedIdent, raw: s[start:i], val: b.String()})
			continue
		}
		// "ident" or `ident`
		if c == '"' || c == '`' {
			q := c
			start := i
			i++
			var b strings.Builder
			for i < n {
				if s[i] == q {
					if i+1 < n && s[i+1] == q {
						b.WriteByte(q)
						i += 2
						continue
					}
					i++
					break
				}
				b.WriteByte(s[i])
				i++
			}
			toks = append(toks, token{kind: tokQuotedIdent, raw: s[start:i], val: b.String()})
			continue
		}
		// Number
		if c >= '0' && c <= '9' {
			start := i
			for i < n && ((s[i] >= '0' && s[i] <= '9') || s[i] == '.') {
				i++
			}
			toks = append(toks, token{kind: tokNumber, raw: s[start:i], val: s[start:i]})
			continue
		}
		// Word / bare identifier (allow leading # or @ to detect temp tables/vars)
		if isWordStart(c) {
			start := i
			i++
			for i < n && isWordCont(s[i]) {
				i++
			}
			w := s[start:i]
			toks = append(toks, token{kind: tokWord, raw: w, val: w})
			continue
		}
		// Single-character punctuation
		switch c {
		case '(':
			toks = append(toks, token{kind: tokLParen, raw: "(", val: "("})
		case ')':
			toks = append(toks, token{kind: tokRParen, raw: ")", val: ")"})
		case ',':
			toks = append(toks, token{kind: tokComma, raw: ",", val: ","})
		case '.':
			toks = append(toks, token{kind: tokDot, raw: ".", val: "."})
		case '*':
			toks = append(toks, token{kind: tokStar, raw: "*", val: "*"})
		case '=':
			toks = append(toks, token{kind: tokEq, raw: "=", val: "="})
		case ';':
			toks = append(toks, token{kind: tokSemi, raw: ";", val: ";"})
		default:
			toks = append(toks, token{kind: tokOther, raw: string(c), val: string(c)})
		}
		i++
	}
	return toks
}

func isWordStart(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c == '#' || c == '@' || c == '$' || c >= 0x80
}

func isWordCont(c byte) bool {
	return isWordStart(c) || (c >= '0' && c <= '9')
}

func isKeyword(t token, kw string) bool {
	return t.kind == tokWord && strings.EqualFold(t.val, kw)
}

func isIdent(t token) bool {
	return t.kind == tokWord || t.kind == tokQuotedIdent
}

var clauseStopWords = map[string]bool{
	"WHERE": true, "ORDER": true, "GROUP": true, "HAVING": true,
	"LIMIT": true, "OFFSET": true, "FETCH": true, "OPTION": true,
	"FOR": true, "WITH": true, "JOIN": true, "INNER": true,
	"LEFT": true, "RIGHT": true, "FULL": true, "CROSS": true,
	"OUTER": true, "NATURAL": true, "APPLY": true, "UNION": true,
	"INTERSECT": true, "EXCEPT": true, "INTO": true, "SET": true,
	"ON": true, "WINDOW": true, "QUALIFY": true, "PIVOT": true,
	"UNPIVOT": true, "TABLESAMPLE": true,
}

var sqlServerTableHints = map[string]bool{
	"NOLOCK": true, "READUNCOMMITTED": true, "READCOMMITTED": true,
	"REPEATABLEREAD": true, "SERIALIZABLE": true, "UPDLOCK": true,
	"XLOCK": true, "HOLDLOCK": true, "ROWLOCK": true, "PAGLOCK": true,
	"TABLOCK": true, "TABLOCKX": true, "READPAST": true, "NOWAIT": true,
	"NOEXPAND": true, "FORCESEEK": true, "FORCESCAN": true,
	"KEEPIDENTITY": true, "KEEPDEFAULTS": true, "IGNORE_CONSTRAINTS": true,
	"IGNORE_TRIGGERS": true, "SNAPSHOT": true, "READCOMMITTEDLOCK": true,
	"INDEX": true, "FASTFIRSTROW": true,
}

// AnalyzeSelect inspects a single SQL statement and reports whether it is a
// directly editable single-table SELECT, along with its source table and
// projection-list column mapping.
func AnalyzeSelect(stmt string) SelectTarget {
	toks := tokenizeSQL(stmt)
	for len(toks) > 0 && toks[len(toks)-1].kind == tokSemi {
		toks = toks[:len(toks)-1]
	}
	if len(toks) == 0 {
		return SelectTarget{Reason: "Consulta vacía."}
	}
	if !isKeyword(toks[0], "SELECT") {
		return SelectTarget{Reason: "Solo se puede editar directamente el resultado de una consulta SELECT de una sola tabla."}
	}

	// Scan top-level tokens for disqualifying clauses and the main FROM.
	depth := 0
	fromIdx := -1
	for i := 1; i < len(toks); i++ {
		t := toks[i]
		switch t.kind {
		case tokLParen:
			depth++
			continue
		case tokRParen:
			if depth > 0 {
				depth--
			}
			continue
		}
		if depth != 0 {
			continue
		}
		if t.kind == tokSemi {
			return SelectTarget{Reason: "Solo se puede editar una consulta SELECT individual."}
		}
		if t.kind != tokWord {
			continue
		}
		up := strings.ToUpper(t.val)
		switch up {
		case "UNION", "INTERSECT", "EXCEPT":
			return SelectTarget{Reason: "No se admite edición directa en consultas con UNION, INTERSECT o EXCEPT."}
		case "GROUP":
			if i+1 < len(toks) && isKeyword(toks[i+1], "BY") {
				return SelectTarget{Reason: "No se admite edición directa en consultas con GROUP BY."}
			}
		case "HAVING":
			return SelectTarget{Reason: "No se admite edición directa en consultas con HAVING."}
		case "JOIN", "APPLY":
			return SelectTarget{Reason: "Solo se puede editar un SELECT sobre una única tabla (sin JOIN)."}
		case "PIVOT", "UNPIVOT":
			return SelectTarget{Reason: "No se admite edición directa en consultas con PIVOT/UNPIVOT."}
		case "INTO":
			if fromIdx == -1 {
				return SelectTarget{Reason: "No se admite edición directa en consultas SELECT INTO."}
			}
		case "FOR":
			if i+1 < len(toks) && (isKeyword(toks[i+1], "XML") || isKeyword(toks[i+1], "JSON")) {
				return SelectTarget{Reason: "No se admite edición directa en consultas FOR XML / FOR JSON."}
			}
		case "FROM":
			if fromIdx == -1 {
				fromIdx = i
			}
		}
	}

	if fromIdx == -1 || fromIdx+1 >= len(toks) {
		return SelectTarget{Reason: "La consulta no referencia una tabla en la cláusula FROM."}
	}

	// Parse leading modifiers after SELECT: ALL, DISTINCT, TOP n / TOP (n) [PERCENT] [WITH TIES].
	projStart := 1
	for projStart < fromIdx {
		if isKeyword(toks[projStart], "DISTINCT") {
			return SelectTarget{Reason: "No se admite edición directa en consultas con DISTINCT."}
		}
		if isKeyword(toks[projStart], "ALL") {
			projStart++
			continue
		}
		if isKeyword(toks[projStart], "TOP") {
			projStart++
			if projStart < fromIdx && toks[projStart].kind == tokLParen {
				projStart = skipBalancedParens(toks, projStart)
			} else if projStart < fromIdx {
				projStart++
			}
			if projStart < fromIdx && isKeyword(toks[projStart], "PERCENT") {
				projStart++
			}
			if projStart+1 < fromIdx && isKeyword(toks[projStart], "WITH") && isKeyword(toks[projStart+1], "TIES") {
				projStart += 2
			}
			continue
		}
		break
	}
	if projStart >= fromIdx {
		return SelectTarget{Reason: "No se encontraron columnas en la lista SELECT."}
	}

	// Parse FROM target: [db.][schema.]table [[AS] alias] [WITH (...)] [(NOLOCK)]
	idx := fromIdx + 1
	if toks[idx].kind == tokLParen {
		return SelectTarget{Reason: "No se admite edición directa sobre subconsultas en FROM."}
	}
	if !isIdent(toks[idx]) {
		return SelectTarget{Reason: "No se pudo identificar la tabla origen en FROM."}
	}

	parts := []string{toks[idx].val}
	idx++
	for idx+1 < len(toks) && toks[idx].kind == tokDot {
		if isIdent(toks[idx+1]) {
			parts = append(parts, toks[idx+1].val)
			idx += 2
		} else if toks[idx+1].kind == tokDot && idx+2 < len(toks) && isIdent(toks[idx+2]) {
			// SQL Server shorthand db..table (empty schema)
			parts = append(parts, "", toks[idx+2].val)
			idx += 3
		} else {
			return SelectTarget{Reason: "No se pudo interpretar el nombre calificado de la tabla en FROM."}
		}
	}

	if len(parts) > 3 {
		return SelectTarget{Reason: "No se admite edición directa sobre servidores vinculados."}
	}

	var dbName, schemaName, tableName string
	switch len(parts) {
	case 1:
		tableName = parts[0]
	case 2:
		schemaName, tableName = parts[0], parts[1]
	case 3:
		dbName, schemaName, tableName = parts[0], parts[1], parts[2]
	}

	if strings.HasPrefix(tableName, "#") || strings.HasPrefix(tableName, "@") {
		return SelectTarget{Reason: "No se admite edición directa sobre tablas temporales o variables de tabla."}
	}

	// Check for TVF call right after table name (unless it's a SQL Server bare table hint like (NOLOCK)).
	if idx < len(toks) && toks[idx].kind == tokLParen {
		if isBareSQLServerTableHint(toks, idx) {
			idx = skipBalancedParens(toks, idx)
		} else {
			return SelectTarget{Reason: "No se admite edición directa sobre funciones de tabla en FROM."}
		}
	}

	// Optional alias: [AS] alias
	alias := ""
	if idx < len(toks) && isKeyword(toks[idx], "AS") {
		if idx+1 < len(toks) && isIdent(toks[idx+1]) {
			alias = toks[idx+1].val
			idx += 2
		}
	} else if idx < len(toks) && isIdent(toks[idx]) {
		if toks[idx].kind == tokQuotedIdent || !clauseStopWords[strings.ToUpper(toks[idx].val)] {
			alias = toks[idx].val
			idx++
		}
	}

	// Optional SQL Server table hints: WITH (NOLOCK, ...) or bare (NOLOCK)
	for idx < len(toks) {
		if isKeyword(toks[idx], "WITH") && idx+1 < len(toks) && toks[idx+1].kind == tokLParen {
			idx = skipBalancedParens(toks, idx+1)
			continue
		}
		if toks[idx].kind == tokLParen && isBareSQLServerTableHint(toks, idx) {
			idx = skipBalancedParens(toks, idx)
			continue
		}
		break
	}

	// Verify nothing after the table target introduces a second table/join.
	if idx < len(toks) {
		next := toks[idx]
		if next.kind == tokComma {
			return SelectTarget{Reason: "Solo se puede editar un SELECT sobre una única tabla (sin múltiples tablas en FROM)."}
		}
		if next.kind == tokWord {
			up := strings.ToUpper(next.val)
			switch up {
			case "JOIN", "INNER", "LEFT", "RIGHT", "FULL", "CROSS", "OUTER", "NATURAL", "APPLY":
				return SelectTarget{Reason: "Solo se puede editar un SELECT sobre una única tabla (sin JOIN)."}
			case "WHERE", "ORDER", "LIMIT", "OFFSET", "FETCH", "OPTION", "FOR":
				// Allowed post-FROM clauses (disqualifying ones were already checked above).
			default:
				return SelectTarget{Reason: "No se pudo verificar que el SELECT corresponda a una única tabla editable."}
			}
		}
	}

	// Parse projection items between projStart and fromIdx.
	items, hasStar := parseSelectItems(toks[projStart:fromIdx])
	if len(items) == 0 {
		return SelectTarget{Reason: "No se encontraron columnas en la lista SELECT."}
	}

	return SelectTarget{
		Valid:    true,
		Database: dbName,
		Schema:   schemaName,
		Table:    tableName,
		Alias:    alias,
		HasStar:  hasStar,
		Items:    items,
	}
}

func skipBalancedParens(toks []token, start int) int {
	if start >= len(toks) || toks[start].kind != tokLParen {
		return start
	}
	depth := 0
	for i := start; i < len(toks); i++ {
		if toks[i].kind == tokLParen {
			depth++
		} else if toks[i].kind == tokRParen {
			depth--
			if depth == 0 {
				return i + 1
			}
		}
	}
	return len(toks)
}

func isBareSQLServerTableHint(toks []token, lparen int) bool {
	end := skipBalancedParens(toks, lparen)
	inner := toks[lparen+1 : end-1]
	if len(inner) == 0 {
		return false
	}
	hasHint := false
	for i := 0; i < len(inner); i++ {
		t := inner[i]
		if t.kind == tokComma {
			continue
		}
		if t.kind == tokWord && sqlServerTableHints[strings.ToUpper(t.val)] {
			hasHint = true
			// INDEX(idx_name) or INDEX = idx_name
			if strings.EqualFold(t.val, "INDEX") {
				if i+1 < len(inner) && inner[i+1].kind == tokLParen {
					i = skipBalancedParens(inner, i+1) - 1
				} else if i+2 < len(inner) && inner[i+1].kind == tokEq {
					i += 2
				}
			}
			continue
		}
		return false
	}
	return hasHint
}

func parseSelectItems(proj []token) ([]SelectItem, bool) {
	var items []SelectItem
	hasStar := false

	depth := 0
	start := 0
	flush := func(end int) {
		seg := proj[start:end]
		if len(seg) == 0 {
			return
		}
		it := parseSingleSelectItem(seg)
		if it.IsStar {
			hasStar = true
		}
		items = append(items, it)
	}

	for i, t := range proj {
		switch t.kind {
		case tokLParen:
			depth++
		case tokRParen:
			if depth > 0 {
				depth--
			}
		case tokComma:
			if depth == 0 {
				flush(i)
				start = i + 1
			}
		}
	}
	flush(len(proj))
	return items, hasStar
}

func parseSingleSelectItem(seg []token) SelectItem {
	n := len(seg)
	if n == 0 {
		return SelectItem{}
	}
	// *
	if n == 1 && seg[0].kind == tokStar {
		return SelectItem{IsStar: true}
	}
	// qualifier.*  (e.g. u.* or dbo.Users.*)
	if seg[n-1].kind == tokStar && n >= 3 && seg[n-2].kind == tokDot {
		allIdentDots := true
		for i := 0; i < n-2; i++ {
			if i%2 == 0 && !isIdent(seg[i]) {
				allIdentDots = false
				break
			}
			if i%2 == 1 && seg[i].kind != tokDot {
				allIdentDots = false
				break
			}
		}
		if allIdentDots {
			return SelectItem{IsStar: true, Qualifier: seg[n-3].val}
		}
	}

	// T-SQL alias form: Alias = col  or  Alias = t.col
	if n >= 3 && seg[1].kind == tokEq && (isIdent(seg[0]) || seg[0].kind == tokString) {
		if qual, col, ok := parseColumnRef(seg[2:]); ok {
			return SelectItem{
				IsDirect:     true,
				Qualifier:    qual,
				SourceColumn: col,
				OutputAlias:  seg[0].val,
			}
		}
		return SelectItem{IsDirect: false, OutputAlias: seg[0].val}
	}

	// Plain column ref: col or qual.col
	if qual, col, ok := parseColumnRef(seg); ok {
		return SelectItem{
			IsDirect:     true,
			Qualifier:    qual,
			SourceColumn: col,
			OutputAlias:  col,
		}
	}

	// Column ref with AS alias: <colRef> AS <alias>
	if n >= 3 && isKeyword(seg[n-2], "AS") && (isIdent(seg[n-1]) || seg[n-1].kind == tokString) {
		if qual, col, ok := parseColumnRef(seg[:n-2]); ok {
			return SelectItem{
				IsDirect:     true,
				Qualifier:    qual,
				SourceColumn: col,
				OutputAlias:  seg[n-1].val,
			}
		}
		return SelectItem{IsDirect: false, OutputAlias: seg[n-1].val}
	}

	// Column ref with implicit alias: <colRef> <alias>
	if n >= 2 && (isIdent(seg[n-1]) || seg[n-1].kind == tokString) {
		if qual, col, ok := parseColumnRef(seg[:n-1]); ok {
			return SelectItem{
				IsDirect:     true,
				Qualifier:    qual,
				SourceColumn: col,
				OutputAlias:  seg[n-1].val,
			}
		}
	}

	// Any other expression (functions, operators, literals, subqueries) -> not directly editable.
	return SelectItem{IsDirect: false}
}

func parseColumnRef(seg []token) (qualifier, column string, ok bool) {
	if len(seg) == 0 {
		return "", "", false
	}
	// Accept col, alias.col, schema.table.col (1..3 identifiers separated by dots)
	if len(seg)%2 == 0 || len(seg) > 5 {
		return "", "", false
	}
	for i, t := range seg {
		if i%2 == 0 {
			if !isIdent(t) {
				return "", "", false
			}
			// Reject bare SQL keywords like NULL, TRUE, FALSE, CURRENT_TIMESTAMP as column names
			if len(seg) == 1 && t.kind == tokWord && isScalarKeyword(t.val) {
				return "", "", false
			}
		} else if t.kind != tokDot {
			return "", "", false
		}
	}
	col := seg[len(seg)-1].val
	qual := ""
	if len(seg) >= 3 {
		qual = seg[len(seg)-3].val
	}
	return qual, col, true
}

func isScalarKeyword(w string) bool {
	switch strings.ToUpper(w) {
	case "NULL", "TRUE", "FALSE", "CURRENT_TIMESTAMP", "CURRENT_DATE", "CURRENT_TIME", "CURRENT_USER", "SESSION_USER", "SYSTEM_USER", "USER":
		return true
	}
	return false
}
