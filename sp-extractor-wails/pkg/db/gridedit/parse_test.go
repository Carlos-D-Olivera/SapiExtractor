package gridedit

import "testing"

func TestSplitTopLevelStatements(t *testing.T) {
	sql := `
		-- first; comment
		SELECT * FROM dbo.Users WHERE note = 'a;b';
		/* block; comment */
		SELECT id, [col;1] FROM dbo.Orders;
	`
	got := SplitTopLevelStatements(sql)
	if len(got) != 2 {
		t.Fatalf("expected 2 statements, got %d: %#v", len(got), got)
	}
	if got[0] == "" || got[1] == "" {
		t.Fatalf("unexpected empty statement: %#v", got)
	}
}

func TestAnalyzeSelectValid(t *testing.T) {
	cases := []struct {
		name       string
		sql        string
		wantDB     string
		wantSchema string
		wantTable  string
		wantStar   bool
		wantItems  int
	}{
		{
			name:       "simple star with schema",
			sql:        "SELECT * FROM dbo.Users",
			wantSchema: "dbo",
			wantTable:  "Users",
			wantStar:   true,
			wantItems:  1,
		},
		{
			name:       "sqlserver top nolock where order",
			sql:        "/* comment */\nSELECT TOP 100 * FROM [dbo].[Users] WITH (NOLOCK) WHERE active = 1 ORDER BY id DESC;",
			wantSchema: "dbo",
			wantTable:  "Users",
			wantStar:   true,
			wantItems:  1,
		},
		{
			name:       "bare nolock hint and aliases",
			sql:        "SELECT TOP (50) PERCENT u.id, u.name AS FullName, EmailAddr = u.email, UPPER(u.name) AS UpperName FROM dbo.Users u (NOLOCK)",
			wantSchema: "dbo",
			wantTable:  "Users",
			wantStar:   false,
			wantItems:  4,
		},
		{
			name:       "postgres double quotes and star plus expr",
			sql:        `SELECT *, a + b AS total FROM "public"."orders" WHERE status = 'open' LIMIT 25`,
			wantSchema: "public",
			wantTable:  "orders",
			wantStar:   true,
			wantItems:  2,
		},
		{
			name:      "mysql backticks no schema",
			sql:       "SELECT id, `name` FROM `items` WHERE id > 0 LIMIT 10",
			wantTable: "items",
			wantStar:  false,
			wantItems: 2,
		},
		{
			name:       "three-part name",
			sql:        "SELECT id, name FROM SalesDB.dbo.Customers",
			wantDB:     "SalesDB",
			wantSchema: "dbo",
			wantTable:  "Customers",
			wantStar:   false,
			wantItems:  2,
		},
		{
			name:       "qualified star with alias",
			sql:        "SELECT u.* FROM dbo.Users AS u WHERE u.id = 1",
			wantSchema: "dbo",
			wantTable:  "Users",
			wantStar:   true,
			wantItems:  1,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := AnalyzeSelect(tc.sql)
			if !got.Valid {
				t.Fatalf("AnalyzeSelect(%q) valid=false, reason=%q", tc.sql, got.Reason)
			}
			if got.Database != tc.wantDB || got.Schema != tc.wantSchema || got.Table != tc.wantTable {
				t.Errorf("target = (%q, %q, %q), want (%q, %q, %q)", got.Database, got.Schema, got.Table, tc.wantDB, tc.wantSchema, tc.wantTable)
			}
			if got.HasStar != tc.wantStar || len(got.Items) != tc.wantItems {
				t.Errorf("hasStar=%v items=%d, want hasStar=%v items=%d", got.HasStar, len(got.Items), tc.wantStar, tc.wantItems)
			}
		})
	}
}

func TestAnalyzeSelectProjectionItems(t *testing.T) {
	got := AnalyzeSelect("SELECT u.id, u.name AS FullName, EmailAddr = u.email, UPPER(u.name) AS name, 'const' AS tag FROM dbo.Users u")
	if !got.Valid {
		t.Fatalf("expected valid select, got reason: %s", got.Reason)
	}
	if len(got.Items) != 5 {
		t.Fatalf("expected 5 items, got %d", len(got.Items))
	}
	if !got.Items[0].IsDirect || got.Items[0].SourceColumn != "id" {
		t.Errorf("item[0] = %+v", got.Items[0])
	}
	if !got.Items[1].IsDirect || got.Items[1].SourceColumn != "name" || got.Items[1].OutputAlias != "FullName" {
		t.Errorf("item[1] = %+v", got.Items[1])
	}
	if !got.Items[2].IsDirect || got.Items[2].SourceColumn != "email" || got.Items[2].OutputAlias != "EmailAddr" {
		t.Errorf("item[2] = %+v", got.Items[2])
	}
	if got.Items[3].IsDirect {
		t.Errorf("item[3] UPPER(u.name) should NOT be direct: %+v", got.Items[3])
	}
	if got.Items[4].IsDirect {
		t.Errorf("item[4] literal should NOT be direct: %+v", got.Items[4])
	}
}

func TestAnalyzeSelectRejected(t *testing.T) {
	cases := []string{
		"SELECT * FROM dbo.A INNER JOIN dbo.B ON A.id = B.id",
		"SELECT * FROM dbo.A LEFT JOIN dbo.B ON A.id = B.id",
		"SELECT * FROM dbo.A, dbo.B WHERE A.id = B.id",
		"SELECT DISTINCT name FROM dbo.Users",
		"SELECT dept, COUNT(*) FROM dbo.Users GROUP BY dept",
		"SELECT id FROM dbo.A UNION SELECT id FROM dbo.B",
		"WITH cte AS (SELECT id FROM dbo.Users) SELECT * FROM cte",
		"SELECT * FROM (SELECT * FROM dbo.Users) sub",
		"SELECT * FROM dbo.fn_GetUsers(1)",
		"SELECT * FROM #tempUsers",
		"SELECT * FROM @tableVar",
		"SELECT * INTO dbo.UsersCopy FROM dbo.Users",
		"SELECT * FROM dbo.Users FOR JSON AUTO",
		"EXEC dbo.usp_GetUsers",
		"UPDATE dbo.Users SET name = 'x' WHERE id = 1",
		"SELECT 1",
		"SELECT * FROM LinkedSrv.DB.dbo.Users",
	}

	for _, sql := range cases {
		got := AnalyzeSelect(sql)
		if got.Valid {
			t.Errorf("AnalyzeSelect(%q) unexpectedly returned Valid=true (%+v)", sql, got)
		}
		if got.Reason == "" {
			t.Errorf("AnalyzeSelect(%q) should provide a descriptive Reason", sql)
		}
	}
}
