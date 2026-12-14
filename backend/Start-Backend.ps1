# PostgreSQL과 Spring Boot 백엔드를 실행합니다.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$service = Get-Service -Name 'postgresql-x64-19' -ErrorAction Stop
if ($service.Status -ne 'Running') {
    try {
        Start-Service -Name $service.Name -ErrorAction Stop
    } catch {
        throw 'Could not start PostgreSQL. Run PowerShell as administrator or start the service in services.msc.'
    }
}

$databaseReady = $false
for ($attempt = 0; $attempt -lt 20; $attempt++) {
    $connection = [System.Net.Sockets.TcpClient]::new()
    try {
        $result = $connection.BeginConnect('127.0.0.1', 5432, $null, $null)
        if ($result.AsyncWaitHandle.WaitOne(1000)) {
            $connection.EndConnect($result)
            $databaseReady = $true
            break
        }
    } catch {
        Start-Sleep -Milliseconds 500
    } finally {
        $connection.Dispose()
    }
    Start-Sleep -Milliseconds 500
}

if (-not $databaseReady) {
    throw 'PostgreSQL is not accepting connections on localhost:5432. Check its port and service logs.'
}

& .\gradlew.bat bootRun
exit $LASTEXITCODE
