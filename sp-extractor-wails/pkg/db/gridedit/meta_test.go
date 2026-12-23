package gridedit

import (
	"strings"
	"testing"

	"sp-extractor-wails/pkg/db"
)

func sampleUsersMeta() db.TableMeta {
	return db.TableMeta{
		Schema:      "dbo",
		Name:        "Users",
		PrimaryName: "PK_Users",
		PrimaryKey:  []string{"Id"},
		Columns: []db.MetaColumn{
			{Name: "Id", DataType: "int", Nullable: false, Identity: true},
			{Name: "Code", DataType: "varchar(20)", Nullable: false},
			{Name: "Name", DataType: "nvarchar(100)", Nullable: false},
			{Name: "Notes", DataType: "nvarchar(max)", Nullable: true},
			{Name: "FullLabel", DataType: "nvarchar(120)", Nullable: true, Computed: true},
			{Name: "RowVer", DataType: "timestamp", Nullable: false},
			{Name: "Avatar", DataType: "varbinary(max)", Nullable: true},
		},
		Indexes: []db.MetaIndex{
			{Name: "UQ_Users_Code", Unique: true, Columns: []string{"Code"}},
			{Name: "UQ_Users_Notes_Filtered", Unique: true, Filtered: true, Columns: []string{"Notes"}},
		},
	}
}

func TestBuildEditMetaPrimaryKeyAndReadOnlyColumns(t *testing.T) {
	meta := sampleUsersMeta()
	target := AnalyzeSelect("SELECT * FROM dbo.Users")
	resultCols := []string{"Id", "Code", "Name", "Notes", "FullLabel", "RowVer", "Avatar"}

	em := BuildEditMeta(db.SQLServer, target, resultCols, meta)
	if !em.Editable {
		t.Fatalf("expected editable=true, reason=%q", em.Reason)
	}
	if em.KeyKind != "PRIMARY_KEY" || len(em.KeyColumns) != 1 || em.KeyColumns[0] != "Id" || em.KeyColumnIndices[0] != 0 {
		t.Fatalf("unexpected key info: %+v", em)
	}

	// Id (Identity), FullLabel (Computed), RowVer (timestamp), Avatar (varbinary) -> read-only
	wantEditable := []bool{false, true, true, true, false, false, false}
	for i, want := range wantEditable {
		if em.Columns[i].Editable != want {
			t.Errorf("col[%d] %s editable=%v (reason=%q), want %v", i, em.Columns[i].ResultName, em.Columns[i].Editable, em.Columns[i].ReadOnlyReason, want)
		}
	}
	if !em.Columns[0].IsKey {
		t.Errorf("expected Id column to have IsKey=true")
	}
}

func TestBuildEditMetaAliasesAndShadowedExpression(t *testing.T) {
	meta := sampleUsersMeta()
	target := AnalyzeSelect("SELECT Id AS UserId, Name AS Nombre, UPPER(Notes) AS Notes FROM dbo.Users")
	resultCols := []string{"UserId", "Nombre", "Notes"}

	em := BuildEditMeta(db.SQLServer, target, resultCols, meta)
	if !em.Editable {
		t.Fatalf("expected editable=true, reason=%q", em.Reason)
	}
	if em.KeyColumnIndices[0] != 0 {
		t.Errorf("expected key index 0, got %v", em.KeyColumnIndices)
	}
	if em.Columns[1].SourceColumn != "Name" || !em.Columns[1].Editable {
		t.Errorf("expected Nombre -> Name editable, got %+v", em.Columns[1])
	}
	// Notes was produced by UPPER(Notes) AS Notes -> MUST stay read-only!
	if em.Columns[2].Editable || !strings.Contains(em.Columns[2].ReadOnlyReason, "calculada") {
		t.Errorf("expected shadowed expression column to be read-only, got %+v", em.Columns[2])
	}
}

func TestBuildEditMetaStarWithExtraExpression(t *testing.T) {
	meta := sampleUsersMeta()
	target := AnalyzeSelect("SELECT *, UPPER(Name) AS UpperName FROM dbo.Users")
	resultCols := []string{"Id", "Code", "Name", "Notes", "FullLabel", "RowVer", "Avatar", "UpperName"}

	em := BuildEditMeta(db.SQLServer, target, resultCols, meta)
	if !em.Editable {
		t.Fatalf("expected editable=true, reason=%q", em.Reason)
	}
	if !em.Columns[2].Editable || em.Columns[2].SourceColumn != "Name" {
		t.Errorf("expected Name editable, got %+v", em.Columns[2])
	}
	if em.Columns[7].Editable {
		t.Errorf("expected trailing expression UpperName to be read-only, got %+v", em.Columns[7])
	}
}

func TestBuildEditMetaFallbackToUniqueIndex(t *testing.T) {
	meta := sampleUsersMeta()
	// PK "Id" omitted, but non-filtered NOT NULL UNIQUE index on "Code" is present!
	target := AnalyzeSelect("SELECT Code, Name FROM dbo.Users")
	em := BuildEditMeta(db.SQLServer, target, []string{"Code", "Name"}, meta)

	if !em.Editable {
		t.Fatalf("expected editable via UNIQUE_INDEX, got reason=%q", em.Reason)
	}
	if em.KeyKind != "UNIQUE_INDEX" || em.KeyName != "UQ_Users_Code" || em.KeyColumns[0] != "Code" {
		t.Errorf("unexpected unique key info: %+v", em)
	}
}

func TestBuildEditMetaMissingKeyAndNoKeyTable(t *testing.T) {
	meta := sampleUsersMeta()
	// Neither PK (Id) nor UNIQUE (Code) included; filtered/nullable Notes unique index must be rejected.
	target := AnalyzeSelect("SELECT Name, Notes FROM dbo.Users")
	em := BuildEditMeta(db.SQLServer, target, []string{"Name", "Notes"}, meta)
	if em.Editable {
		t.Fatalf("expected editable=false when PK and valid UNIQUE are missing")
	}
	if len(em.MissingKeyColumns) != 1 || em.MissingKeyColumns[0] != "Id" {
		t.Errorf("expected MissingKeyColumns=[Id], got %v", em.MissingKeyColumns)
	}
	if !strings.Contains(em.Reason, "Id") {
		t.Errorf("expected Reason to mention missing PK Id, got %q", em.Reason)
	}

	// Table with no PK and no unique index at all
	noKeyMeta := db.TableMeta{
		Schema: "dbo",
		Name:   "AuditLog",
		Columns: []db.MetaColumn{
			{Name: "Msg", DataType: "nvarchar(200)", Nullable: true},
		},
	}
	em2 := BuildEditMeta(db.SQLServer, AnalyzeSelect("SELECT Msg FROM dbo.AuditLog"), []string{"Msg"}, noKeyMeta)
	if em2.Editable {
		t.Fatalf("expected editable=false for keyless table")
	}
	if !strings.Contains(strings.ToLower(em2.Reason), "llave primaria") {
		t.Errorf("expected clear reason about missing PK/unique key, got %q", em2.Reason)
	}
}

func TestBuildEditMetaDuplicateSelectedColumnsReadOnly(t *testing.T) {
	meta := sampleUsersMeta()
	target := AnalyzeSelect("SELECT Id, Name, Name FROM dbo.Users")
	em := BuildEditMeta(db.SQLServer, target, []string{"Id", "Name", "Name"}, meta)
	if em.Editable {
		t.Fatalf("expected editable=false when only editable column is duplicated")
	}
	if em.Columns[1].Editable || em.Columns[2].Editable {
		t.Errorf("duplicate columns must be read-only: %+v %+v", em.Columns[1], em.Columns[2])
	}
}
