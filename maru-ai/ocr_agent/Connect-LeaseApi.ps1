#Requires -Version 5.1
# Analysis opens its own SSH session. This helper only checks or preloads the model.
[CmdletBinding()]
param(
    [ValidateSet('Status', 'Warmup')]
    [string]$Action = 'Status'
)

$ErrorActionPreference = 'Stop'
$ssh = Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe'
$options = @('-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
             '-o', 'UpdateHostKeys=no', '-o', 'ConnectTimeout=10',
             '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no')
$operation = if ($Action -eq 'Warmup') { 'Warmup' } else { 'Status' }
$result = & $ssh @options H200_Server "python3 -B ~/moaon-h200-*/moaon-h200-v1/lease_api_v2/ocr_agent/lease_control.py $operation"
if ($LASTEXITCODE -eq 255) { throw 'SSH failed. Check WireGuard and H200_Server.' }
if ($LASTEXITCODE -ne 0 -or $result -isnot [string] -or $result -cnotmatch '^(READY|STARTING|STOPPED)$') {
    throw 'Lease API check failed. Verify the H200 deployment.'
}
if ($operation -eq 'Warmup' -and $result -cne 'READY') { throw 'Managed warmup failed.' }
Write-Host "H200 lease API: $result"
