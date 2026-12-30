param(
  [Parameter(Mandatory = $true)][string]$SupabaseUrl,
  [Parameter(Mandatory = $true)][string]$BootstrapToken,
  [Parameter(Mandatory = $true)][string]$AdminEmail,
  [Parameter(Mandatory = $true)][string]$DisplayName,
  [string]$EmployeeCode = "WHT-001",
  [string]$CompanyName = "WorkHourTrack Corp"
)

$ErrorActionPreference = "Stop"

$body = @{
  email         = $AdminEmail
  display_name  = $DisplayName
  employee_code = $EmployeeCode
  company_name  = $CompanyName
} | ConvertTo-Json

$headers = @{
  "Content-Type"      = "application/json"
  "x-bootstrap-token" = $BootstrapToken
  "x-request-id"      = [guid]::NewGuid().ToString()
}

$endpoint = "$($SupabaseUrl.TrimEnd('/'))/functions/v1/bootstrap-admin"
Write-Host "Calling $endpoint ..." -ForegroundColor Cyan

$resp = Invoke-RestMethod -Method Post -Uri $endpoint -Headers $headers -Body $body
$resp | ConvertTo-Json -Depth 6
