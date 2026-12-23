// Package gridedit implements safe, SQLDbx-style inline result-grid editing:
// single-table SELECT analysis, primary/unique key validation, dialect-aware
// SQL preview generation, and atomic transactional UPDATE execution.
package gridedit

// ColumnEditMeta describes the editability of one column in a query ResultSet.
type ColumnEditMeta struct {
	Index          int    `json:"index"`
	ResultName     string `json:"resultName"`
	SourceColumn   string `json:"sourceColumn,omitempty"`
	DataType       string `json:"dataType,omitempty"`
	Nullable       bool   `json:"nullable"`
	IsKey          bool   `json:"isKey"`
	Editable       bool   `json:"editable"`
	ReadOnlyReason string `json:"readOnlyReason,omitempty"`
}

// EditMeta is attached to a ResultSet so the frontend knows whether inline
// editing is allowed, which table/key backs it, and which columns are editable.
type EditMeta struct {
	Editable          bool             `json:"editable"`
	Reason            string           `json:"reason,omitempty"`
	Schema            string           `json:"schema,omitempty"`
	Table             string           `json:"table,omitempty"`
	KeyKind           string           `json:"keyKind,omitempty"` // "PRIMARY_KEY" | "UNIQUE_INDEX"
	KeyName           string           `json:"keyName,omitempty"`
	KeyColumns        []string         `json:"keyColumns,omitempty"`
	KeyColumnIndices  []int            `json:"keyColumnIndices,omitempty"`
	MissingKeyColumns []string         `json:"missingKeyColumns,omitempty"`
	Columns           []ColumnEditMeta `json:"columns,omitempty"`
}

// CellValue binds a real source column name to a string value (nil = SQL NULL).
type CellValue struct {
	Column string  `json:"column"`
	Value  *string `json:"value"`
}

// RowUpdate describes all edits made to a single row in the grid, keyed by its
// original primary/unique key values.
type RowUpdate struct {
	RowIndex int         `json:"rowIndex"`
	Keys     []CellValue `json:"keys"`
	Changes  []CellValue `json:"changes"`
}

// ApplyRequest is sent by the frontend to preview or commit a batch of grid edits.
type ApplyRequest struct {
	Schema        string      `json:"schema"`
	Table         string      `json:"table"`
	Rows          []RowUpdate `json:"rows"`
	SelectColumns []string    `json:"selectColumns,omitempty"`
}

// RefreshedRow carries the re-queried column values for a committed row so DB
// formatting, defaults and AFTER UPDATE triggers reflect immediately in the grid.
type RefreshedRow struct {
	RowIndex int       `json:"rowIndex"`
	Values   []*string `json:"values"`
}

// ApplyResponse reports the atomic result of ApplyGridEdits.
type ApplyResponse struct {
	Applied     bool           `json:"applied"`
	UpdatedRows int            `json:"updatedRows"`
	DurationMs  int64          `json:"durationMs"`
	Statements  []string       `json:"statements,omitempty"`
	Refreshed   []RefreshedRow `json:"refreshed,omitempty"`
	Error       string         `json:"error,omitempty"`
	ErrorRow    int            `json:"errorRow"` // -1 when no specific row failed
}
