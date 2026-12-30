param(
  [string]$DbUrl = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
)

$ErrorActionPreference = "Stop"
$testFile = Join-Path (Split-Path -Parent $PSScriptRoot) "supabase\tests\rls_and_integrity_test.sql"

if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
  throw "psql is not installed on PATH. Install PostgreSQL client tools or run inside the Supabase Docker db container."
}

Write-Host "Running SQL integrity & RLS verification suite..." -ForegroundColor Cyan
psql $DbUrl -v ON_ERROR_STOP=1 -f $testFile
if ($LASTEXITCODE -ne 0) { throw "SQL verification suite failed." }
Write-Host "All SQL integrity & RLS assertions passed." -ForegroundColor Green
