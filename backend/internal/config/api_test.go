package config

import (
	"log/slog"
	"os"
	"path/filepath"
	"testing"
)

func TestFileEnvValueReturnsEmptyWhenUnset(t *testing.T) {
	const envVar = "COGNOS_TEST_SECRET_FILE_UNSET"
	t.Setenv(envVar, "")

	got, err := fileEnvValue(envVar)
	if err != nil {
		t.Fatalf("fileEnvValue(%q) error = %v", envVar, err)
	}
	if got != "" {
		t.Fatalf("fileEnvValue(%q) = %q, want empty string", envVar, got)
	}
}

func TestFileEnvValueReadsTrimmedFileContents(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "secret")
	if err := os.WriteFile(path, []byte("test-secret\n"), 0o600); err != nil {
		t.Fatalf("WriteFile(%q) error = %v", path, err)
	}

	const envVar = "COGNOS_TEST_SECRET_FILE_SET"
	t.Setenv(envVar, path)

	got, err := fileEnvValue(envVar)
	if err != nil {
		t.Fatalf("fileEnvValue(%q) error = %v", envVar, err)
	}
	if got != "test-secret" {
		t.Fatalf("fileEnvValue(%q) = %q, want %q", envVar, got, "test-secret")
	}
}

func TestBillingPriceOverrides(t *testing.T) {
	t.Setenv("COGNOS_BILLING_REQUESTY_REPORTS_LIST", "true")
	t.Setenv("COGNOS_BILLING_MARGIN_BPS", "2750")
	cfg := MustLoadAPIConfig(slog.Default())
	if !cfg.BillingRequestyReportsList || cfg.BillingMarginBPS != 2750 {
		t.Errorf("billing overrides = (%t,%d), want (true,2750)", cfg.BillingRequestyReportsList, cfg.BillingMarginBPS)
	}
}
