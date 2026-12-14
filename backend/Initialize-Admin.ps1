# 최초 관리자 계정을 초기화합니다.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$environmentFile = Join-Path $PSScriptRoot '.env'
if (Test-Path -LiteralPath $environmentFile) {
    Get-Content -LiteralPath $environmentFile | ForEach-Object {
        if ($_ -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
            [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim('"'), 'Process')
        }
    }
}

$adminEmail = Read-Host 'Administrator email'
$securePassword = Read-Host 'Initial password (12 characters minimum)' -AsSecureString
$plainPassword = $null
try {
    $plainPassword = [System.Net.NetworkCredential]::new('', $securePassword).Password
    $plainPassword | & .\gradlew.bat bootstrapAdmin "-PadminEmail=$adminEmail"
    if ($LASTEXITCODE -ne 0) { throw 'Administrator bootstrap failed.' }
} finally {
    $plainPassword = $null
    $securePassword.Dispose()
}
