package gridedit

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"

	"sp-extractor-wails/pkg/db"
)

func strPtr(s string) *string { return &s }

func TestBindParamByDialect(t *testing.T) {
	// NULL always binds as literal NULL with no argument.
	expr, arg, hasArg, err := BindParam(db.SQLServer, "nvarchar(50)", nil, 1)
	if err != nil || expr != "NULL" || arg != nil || hasArg {
		t.Fatalf("nil bind = (%q, %v, %v, %v)", expr, arg, hasArg, err)
	}

	// SQL Server money requires explicit CAST.
	expr, arg, hasArg, err = BindParam(db.SQLServer, "money", strPtr("125.50"), 1)
	if err != nil || expr != "CAST(@p1 AS money)" || arg != "125.50" || !hasArg {
		t.Errorf("mssql money = (%q, %v, %v, %v)", expr, arg, hasArg, err)
	}

	// SQL Server datetime normalizes space to 'T' for language/DMY safety.
	expr, arg, hasArg, err = BindParam(db.SQLServer, "datetime", strPtr("2026-12-23 16:04:50.123"), 2)
	if err != nil || expr != "@p2" || arg != "2026-12-23T16:04:50.123" || !hasArg {
		t.Errorf("mssql datetime = (%q, %v, %v, %v)", expr, arg, hasArg, err)
	}

	// SQL Server bit accepts Spanish "sí".
	expr, arg, _, err = BindParam(db.SQLServer, "bit", strPtr("sí"), 1)
	if err != nil || expr != "@p1" || arg != true {
		t.Errorf("mssql bit = (%q, %v, %v)", expr, arg, err)
	}

	// PostgreSQL uuid emits CAST($N AS uuid).
	expr, arg, hasArg, err = BindParam(db.PostgreSQL, "uuid", strPtr("550e8400-e29b-41d4-a716-446655440000"), 3)
	if err != nil || expr != "CAST($3 AS uuid)" || arg != "550e8400-e29b-41d4-a716-446655440000" || !hasArg {
		t.Errorf("pg uuid = (%q, %v, %v, %v)", expr, arg, hasArg, err)
	}

	// MySQL tinyint(1) accepts boolean literal.
	expr, arg, _, err = BindParam(db.MySQL, "tinyint(1)", strPtr("true"), 1)
	if err != nil || expr != "?" || arg != int64(1) {
		t.Errorf("mysql tinyint(1) = (%q, %v, %v)", expr, arg, err)
	}

	// Invalid integer returns error.
	if _, _, _, err := BindParam(db.SQLServer, "int", strPtr("not-a-number"), 1); err == nil {
		t.Errorf("expected error for invalid int")
	}
}

func TestValidateAndPreviewSQL(t *testing.T) {
	meta := db.TableMeta{
		Schema:     "dbo",
		Name:       "Products",
		PrimaryKey: []string{"Id"},
		Columns: []db.MetaColumn{
			{Name: "Id", DataType: "int", Nullable: false, Identity: true},
			{Name: "Name", DataType: "nvarchar(80)", Nullable: false},
			{Name: "Price", DataType: "decimal(10,2)", Nullable: false},
			{Name: "Active", DataType: "bit", Nullable: false},
			{Name: "Notes", DataType: "nvarchar(200)", Nullable: true},
			{Name: "Total", DataType: "decimal(10,2)", Nullable: true, Computed: true},
		},
	}

	req := ApplyRequest{
		Schema: "dbo",
		Table:  "Products",
		Rows: []RowUpdate{
			{
				RowIndex: 0,
				Keys:     []CellValue{{Column: "Id", Value: strPtr("10")}},
				Changes: []CellValue{
					{Column: "Name", Value: strPtr("Café O'Connor")},
					{Column: "Price", Value: strPtr("19.95")},
					{Column: "Active", Value: strPtr("true")},
					{Column: "Notes", Value: nil},
				},
			},
		},
	}

	script, stmts, err := BuildPreviewSQL(db.SQLServer, meta, req)
	if err != nil {
		t.Fatalf("BuildPreviewSQL error: %v", err)
	}
	if len(stmts) != 1 {
		t.Fatalf("expected 1 statement, got %d", len(stmts))
	}
	for _, want := range []string{
		"BEGIN TRANSACTION;",
		"UPDATE [dbo].[Products]",
		"[Name] = N'Café O''Connor'",
		"[Price] = 19.95",
		"[Active] = 1",
		"[Notes] = NULL",
		"WHERE [Id] = 10;",
		"COMMIT;",
	} {
		if !strings.Contains(script, want) {
			t.Errorf("SQL Server preview missing %q:\n%s", want, script)
		}
	}

	// PostgreSQL preview
	pgMeta := meta
	pgMeta.Schema = "public"
	pgMeta.Columns[3].DataType = "boolean"
	pgScript, _, err := BuildPreviewSQL(db.PostgreSQL, pgMeta, req)
	if err != nil {
		t.Fatalf("PG BuildPreviewSQL error: %v", err)
	}
	if !strings.Contains(pgScript, `"public"."Products"`) || !strings.Contains(pgScript, `"Active" = TRUE`) {
		t.Errorf("unexpected PG preview:\n%s", pgScript)
	}

	// Reject NULL on NOT NULL column
	badNull := ApplyRequest{
		Schema: "dbo",
		Table:  "Products",
		Rows: []RowUpdate{{
			RowIndex: 0,
			Keys:     []CellValue{{Column: "Id", Value: strPtr("10")}},
			Changes:  []CellValue{{Column: "Name", Value: nil}},
		}},
	}
	if err := ValidateRequest(db.SQLServer, meta, badNull); err == nil {
		t.Errorf("expected error when setting NULL on NOT NULL column")
	}

	// Reject editing Identity or Computed column
	badIdentity := ApplyRequest{
		Schema: "dbo",
		Table:  "Products",
		Rows: []RowUpdate{{
			RowIndex: 0,
			Keys:     []CellValue{{Column: "Id", Value: strPtr("10")}},
			Changes:  []CellValue{{Column: "Id", Value: strPtr("11")}},
		}},
	}
	if err := ValidateRequest(db.SQLServer, meta, badIdentity); err == nil {
		t.Errorf("expected error when editing Identity column")
	}

	badComputed := ApplyRequest{
		Schema: "dbo",
		Table:  "Products",
		Rows: []RowUpdate{{
			RowIndex: 0,
			Keys:     []CellValue{{Column: "Id", Value: strPtr("10")}},
			Changes:  []CellValue{{Column: "Total", Value: strPtr("50")}},
		}},
	}
	if err := ValidateRequest(db.SQLServer, meta, badComputed); err == nil {
		t.Errorf("expected error when editing Computed column")
	}
}

// ---- Mock sql.Driver for atomic transaction tests ----

type mockStep struct {
	queryPrefix string
	rows        [][]driver.Value
	cols        []string
	affected    int64
	err         error
}

type mockState struct {
	mu         sync.Mutex
	steps      []mockStep
	stepIdx    int
	executed   []string
	committed  int
	rolledBack int
}

var (
	mockRegOnce sync.Once
	mockStates  sync.Map // dsn -> *mockState
)

func openMockDB(t *testing.T, state *mockState) *sql.DB {
	t.Helper()
	mockRegOnce.Do(func() {
		sql.Register("gridedit_mock", &mockDriver{})
	})
	dsn := t.Name()
	mockStates.Store(dsn, state)
	t.Cleanup(func() { mockStates.Delete(dsn) })
	dbConn, err := sql.Open("gridedit_mock", dsn)
	if err != nil {
		t.Fatalf("sql.Open mock: %v", err)
	}
	t.Cleanup(func() { _ = dbConn.Close() })
	return dbConn
}

type mockDriver struct{}

func (d *mockDriver) Open(dsn string) (driver.Conn, error) {
	v, ok := mockStates.Load(dsn)
	if !ok {
		return nil, errors.New("mock state not found")
	}
	return &mockConn{state: v.(*mockState)}, nil
}

type mockConn struct{ state *mockState }

func (c *mockConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("unused") }
func (c *mockConn) Close() error                        { return nil }
func (c *mockConn) Begin() (driver.Tx, error)           { return &mockTx{state: c.state}, nil }
func (c *mockConn) BeginTx(context.Context, driver.TxOptions) (driver.Tx, error) {
	return &mockTx{state: c.state}, nil
}

func (c *mockConn) nextStep(query string) (mockStep, error) {
	c.state.mu.Lock()
	defer c.state.mu.Unlock()
	c.state.executed = append(c.state.executed, query)
	if c.state.stepIdx >= len(c.state.steps) {
		return mockStep{}, errors.New("unexpected query: " + query)
	}
	st := c.state.steps[c.state.stepIdx]
	c.state.stepIdx++
	if st.queryPrefix != "" && !strings.HasPrefix(query, st.queryPrefix) {
		return mockStep{}, errors.New("query mismatch: got " + query + ", want prefix " + st.queryPrefix)
	}
	return st, st.err
}

func (c *mockConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	st, err := c.nextStep(query)
	if err != nil {
		return nil, err
	}
	return driver.RowsAffected(st.affected), nil
}

func (c *mockConn) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	st, err := c.nextStep(query)
	if err != nil {
		return nil, err
	}
	return &mockRows{cols: st.cols, data: st.rows}, nil
}

type mockTx struct{ state *mockState }

func (tx *mockTx) Commit() error {
	tx.state.mu.Lock()
	tx.state.committed++
	tx.state.mu.Unlock()
	return nil
}

func (tx *mockTx) Rollback() error {
	tx.state.mu.Lock()
	tx.state.rolledBack++
	tx.state.mu.Unlock()
	return nil
}

type mockRows struct {
	cols []string
	data [][]driver.Value
	idx  int
}

func (r *mockRows) Columns() []string { return r.cols }
func (r *mockRows) Close() error      { return nil }
func (r *mockRows) Next(dest []driver.Value) error {
	if r.idx >= len(r.data) {
		return io.EOF
	}
	copy(dest, r.data[r.idx])
	r.idx++
	return nil
}

func simpleFormatter(v any, _ []string, _ int) *string {
	if v == nil {
		return nil
	}
	switch x := v.(type) {
	case string:
		return &x
	default:
		s := ""
		if n, ok := x.(int64); ok {
			s = string(rune('0' + n))
		}
		return &s
	}
}

func TestApplySQLServerAtomicCommitAndRefetch(t *testing.T) {
	meta := db.TableMeta{
		Schema:     "dbo",
		Name:       "Users",
		PrimaryKey: []string{"Code"},
		Columns: []db.MetaColumn{
			{Name: "Code", DataType: "varchar(10)", Nullable: false},
			{Name: "Name", DataType: "nvarchar(50)", Nullable: false},
		},
	}

	st := &mockState{
		steps: []mockStep{
			{queryPrefix: "UPDATE [dbo].[Users] SET", cols: []string{"cnt"}, rows: [][]driver.Value{{int64(1)}}},
			{queryPrefix: "SELECT [Code], [Name] FROM [dbo].[Users] WHERE [Code] = @p1", cols: []string{"Code", "Name"}, rows: [][]driver.Value{{"A2", "Alice Updated"}}},
		},
	}
	conn := openMockDB(t, st)

	// Update both a regular column AND the non-identity PK column (Code: A1 -> A2).
	req := ApplyRequest{
		Schema: "dbo",
		Table:  "Users",
		Rows: []RowUpdate{{
			RowIndex: 0,
			Keys:     []CellValue{{Column: "Code", Value: strPtr("A1")}},
			Changes: []CellValue{
				{Column: "Code", Value: strPtr("A2")},
				{Column: "Name", Value: strPtr("Alice Updated")},
			},
		}},
		SelectColumns: []string{"Code", "Name", ""},
	}

	resp, err := Apply(context.Background(), conn, db.SQLServer, meta, req, simpleFormatter)
	if err != nil {
		t.Fatalf("Apply returned unexpected error: %v", err)
	}
	if !resp.Applied || resp.UpdatedRows != 1 || st.committed != 1 || st.rolledBack != 0 {
		t.Fatalf("unexpected apply result: resp=%+v committed=%d rolledBack=%d", resp, st.committed, st.rolledBack)
	}
	if len(resp.Refreshed) != 1 || *resp.Refreshed[0].Values[0] != "A2" || *resp.Refreshed[0].Values[1] != "Alice Updated" || resp.Refreshed[0].Values[2] != nil {
		t.Errorf("unexpected refreshed row: %+v", resp.Refreshed)
	}
}

func TestApplyRollbackOnMultiRowOrMissingOrSQLError(t *testing.T) {
	meta := db.TableMeta{
		Schema:     "dbo",
		Name:       "Users",
		PrimaryKey: []string{"Id"},
		Columns: []db.MetaColumn{
			{Name: "Id", DataType: "int", Nullable: false, Identity: true},
			{Name: "Name", DataType: "nvarchar(50)", Nullable: false},
		},
	}

	req := ApplyRequest{
		Schema: "dbo",
		Table:  "Users",
		Rows: []RowUpdate{
			{RowIndex: 0, Keys: []CellValue{{Column: "Id", Value: strPtr("1")}}, Changes: []CellValue{{Column: "Name", Value: strPtr("OK")}}},
			{RowIndex: 4, Keys: []CellValue{{Column: "Id", Value: strPtr("2")}}, Changes: []CellValue{{Column: "Name", Value: strPtr("Bad")}}},
		},
	}

	t.Run("rolls back when second row affects >1 rows", func(t *testing.T) {
		st := &mockState{
			steps: []mockStep{
				{queryPrefix: "UPDATE [dbo].[Users]", cols: []string{"cnt"}, rows: [][]driver.Value{{int64(1)}}},
				{queryPrefix: "UPDATE [dbo].[Users]", cols: []string{"cnt"}, rows: [][]driver.Value{{int64(2)}}},
			},
		}
		resp, err := Apply(context.Background(), openMockDB(t, st), db.SQLServer, meta, req, nil)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if resp.Applied || resp.ErrorRow != 4 || st.committed != 0 || st.rolledBack != 1 {
			t.Fatalf("expected rollback on row 4: resp=%+v committed=%d rolledBack=%d", resp, st.committed, st.rolledBack)
		}
	})

	t.Run("rolls back when row affects 0 rows", func(t *testing.T) {
		st := &mockState{
			steps: []mockStep{
				{queryPrefix: "UPDATE [dbo].[Users]", cols: []string{"cnt"}, rows: [][]driver.Value{{int64(0)}}},
			},
		}
		resp, err := Apply(context.Background(), openMockDB(t, st), db.SQLServer, meta, req, nil)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if resp.Applied || resp.ErrorRow != 0 || st.rolledBack != 1 {
			t.Fatalf("expected rollback on missing row 0: resp=%+v rolledBack=%d", resp, st.rolledBack)
		}
	})

	t.Run("rolls back on SQL constraint error", func(t *testing.T) {
		st := &mockState{
			steps: []mockStep{
				{queryPrefix: "UPDATE [dbo].[Users]", cols: []string{"cnt"}, rows: [][]driver.Value{{int64(1)}}},
				{queryPrefix: "UPDATE [dbo].[Users]", err: errors.New("FK violation")},
			},
		}
		resp, err := Apply(context.Background(), openMockDB(t, st), db.SQLServer, meta, req, nil)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if resp.Applied || resp.ErrorRow != 4 || !strings.Contains(resp.Error, "FK violation") || st.rolledBack != 1 {
			t.Fatalf("expected rollback on FK error: resp=%+v rolledBack=%d", resp, st.rolledBack)
		}
	})
}

func TestApplyMySQLNoOpFallbackCheck(t *testing.T) {
	meta := db.TableMeta{
		Schema:     "shop",
		Name:       "items",
		PrimaryKey: []string{"id"},
		Columns: []db.MetaColumn{
			{Name: "id", DataType: "int", Nullable: false, Identity: true},
			{Name: "label", DataType: "varchar(50)", Nullable: false},
		},
	}
	req := ApplyRequest{
		Schema: "shop",
		Table:  "items",
		Rows: []RowUpdate{{
			RowIndex: 0,
			Keys:     []CellValue{{Column: "id", Value: strPtr("7")}},
			Changes:  []CellValue{{Column: "label", Value: strPtr("Same")}},
		}},
	}

	// MySQL returns 0 changed rows, then SELECT COUNT(*) confirms row exists (1) -> commit!
	stOK := &mockState{
		steps: []mockStep{
			{queryPrefix: "UPDATE `items`", affected: 0},
			{queryPrefix: "SELECT COUNT(*) FROM `items`", cols: []string{"c"}, rows: [][]driver.Value{{int64(1)}}},
		},
	}
	resp, err := Apply(context.Background(), openMockDB(t, stOK), db.MySQL, meta, req, nil)
	if err != nil || !resp.Applied || stOK.committed != 1 {
		t.Fatalf("expected MySQL no-op equal value to commit: resp=%+v err=%v committed=%d", resp, err, stOK.committed)
	}

	// MySQL returns 0 changed rows, then SELECT COUNT(*) returns 0 (deleted) -> rollback!
	stGone := &mockState{
		steps: []mockStep{
			{queryPrefix: "UPDATE `items`", affected: 0},
			{queryPrefix: "SELECT COUNT(*) FROM `items`", cols: []string{"c"}, rows: [][]driver.Value{{int64(0)}}},
		},
	}
	resp2, err := Apply(context.Background(), openMockDB(t, stGone), db.MySQL, meta, req, nil)
	if err != nil || resp2.Applied || stGone.rolledBack != 1 {
		t.Fatalf("expected MySQL missing row to rollback: resp=%+v err=%v rolledBack=%d", resp2, err, stGone.rolledBack)
	}
}
