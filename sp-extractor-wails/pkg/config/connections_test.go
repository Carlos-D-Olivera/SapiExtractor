package config

import (
	"os"
	"path/filepath"
	"testing"

	"sp-extractor-wails/pkg/db"
)

func TestSavedConnectionPasswordEncoding(t *testing.T) {
	conn := SavedConnection{}
	conn.SetPassword("SecretPass123!", true)

	if conn.PasswordBase64 == "" {
		t.Errorf("expected PasswordBase64 to be populated")
	}
	if got := conn.GetPassword(); got != "SecretPass123!" {
		t.Errorf("GetPassword() = %q, expected %q", got, "SecretPass123!")
	}

	// Disable remember password
	conn.SetPassword("SecretPass123!", false)
	if conn.PasswordBase64 != "" {
		t.Errorf("expected PasswordBase64 to be empty when remember=false")
	}
	if got := conn.GetPassword(); got != "" {
		t.Errorf("expected empty password, got %q", got)
	}
}

func TestSavedConnectionDisplayName(t *testing.T) {
	conn := SavedConnection{
		DbType: db.SQLServer,
		Host:   "db.example.com",
		Port:   "1433",
		DbName: "ProductionDB",
	}

	expected := "ProductionDB [SQL Server - db.example.com:1433]"
	if got := conn.DisplayName(); got != expected {
		t.Errorf("DisplayName() = %q, expected %q", got, expected)
	}

	// Whitespace-only name behaves like no name.
	conn.Name = "   "
	if got := conn.DisplayName(); got != expected {
		t.Errorf("DisplayName() with blank name = %q, expected %q", got, expected)
	}

	// Named connection prefixes the display name before the database name.
	conn.Name = "  Producción  "
	expectedNamed := "Producción · ProductionDB [SQL Server - db.example.com:1433]"
	if got := conn.DisplayName(); got != expectedNamed {
		t.Errorf("DisplayName() with name = %q, expected %q", got, expectedNamed)
	}
}

func TestSameConn(t *testing.T) {
	c1 := SavedConnection{
		DbType: db.MySQL,
		Host:   "localhost",
		Port:   "3306",
		DbName: "app_db",
		User:   "root",
	}
	c2 := SavedConnection{
		DbType: db.MySQL,
		Host:   "localhost",
		Port:   "3306",
		DbName: "app_db",
		User:   "root",
	}
	c3 := SavedConnection{
		DbType: db.MySQL,
		Host:   "localhost",
		Port:   "3306",
		DbName: "different_db",
		User:   "root",
	}

	if !sameConn(c1, c2) {
		t.Errorf("expected c1 and c2 to be the same connection")
	}
	if sameConn(c1, c3) {
		t.Errorf("expected c1 and c3 to be different")
	}
}

func TestSaveAndLoadConnectionsWithName(t *testing.T) {
	tmpHome := t.TempDir()
	t.Setenv("USERPROFILE", tmpHome)
	t.Setenv("HOME", tmpHome)

	// Legacy connections.json without "name" field must load cleanly.
	cfgDir := filepath.Join(tmpHome, ".spextractor")
	if err := os.MkdirAll(cfgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	legacyJSON := `[{"dbType":"SQL_SERVER","host":"10.0.0.5","port":"1433","dbName":"Ventas","user":"sa","rememberPassword":false,"lastUsed":1000}]`
	if err := os.WriteFile(filepath.Join(cfgDir, "connections.json"), []byte(legacyJSON), 0o644); err != nil {
		t.Fatal(err)
	}

	loaded, err := LoadConnections()
	if err != nil {
		t.Fatalf("LoadConnections legacy error: %v", err)
	}
	if len(loaded) != 1 || loaded[0].Name != "" || loaded[0].DbName != "Ventas" {
		t.Fatalf("unexpected legacy load: %+v", loaded)
	}

	// Upserting the same connection with a name updates it in-place and trims spaces.
	err = SaveConnection(SavedConnection{
		Name:   "  Prod Ventas  ",
		DbType: db.SQLServer,
		Host:   "10.0.0.5",
		Port:   "1433",
		DbName: "Ventas",
		User:   "sa",
	})
	if err != nil {
		t.Fatalf("SaveConnection error: %v", err)
	}

	loaded, err = LoadConnections()
	if err != nil {
		t.Fatalf("LoadConnections error: %v", err)
	}
	if len(loaded) != 1 {
		t.Fatalf("expected 1 deduplicated connection, got %d: %+v", len(loaded), loaded)
	}
	if loaded[0].Name != "Prod Ventas" {
		t.Errorf("Name = %q, expected %q", loaded[0].Name, "Prod Ventas")
	}
}
