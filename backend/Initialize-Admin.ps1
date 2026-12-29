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

$adminLoginId = (Read-Host 'Administrator ID (3-40 letters, digits, underscores or hyphens)').Trim()
if ($adminLoginId -cnotmatch '\A[a-zA-Z0-9_-]{3,40}\z') {
    throw 'Invalid administrator ID.'
}
$securePassword = Read-Host 'Initial password (12+ characters, include a symbol, max 72 UTF-8 bytes)' -AsSecureString
$plainPassword = $null
try {
    $plainPassword = [System.Net.NetworkCredential]::new('', $securePassword).Password
    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    $plainPassword | & .\gradlew.bat bootstrapAdmin "-PadminLoginId=$adminLoginId"
    if ($LASTEXITCODE -ne 0) { throw 'Administrator bootstrap failed.' }
} finally {
    $plainPassword = $null
    $securePassword.Dispose()
}
