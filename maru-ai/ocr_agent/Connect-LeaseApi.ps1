#Requires -Version 5.1
# Only an explicit Start may launch the shared API. Disconnect is local only.
[CmdletBinding()]
param(
    [ValidateSet('Connect', 'Status', 'Start', 'Disconnect')]
    [string]$Action = 'Connect',
    [ValidateRange(1024, 65535)]
    [int]$LocalPort = 19123
)

$ErrorActionPreference = 'Stop'
$ssh = Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe'
$options = @('-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
             '-o', 'UpdateHostKeys=no', '-o', 'ConnectTimeout=10')
$session = Get-Variable -Name MoaonLeaseTunnel -Scope Global -ValueOnly -ErrorAction SilentlyContinue

function Close-LeaseConnection {
    if ($session) {
        $process = $session.Process
        if (!$process.HasExited) {
            $process.StandardInput.Close()
            if (!$process.WaitForExit(2500)) { $process.Kill() }
        }
        $process.Dispose()
        Remove-Variable -Name MoaonLeaseTunnel -Scope Global
        $env:MOAON_LEASE_API_ORIGIN = $null
        $env:MOAON_LEASE_API_TOKEN = $null
    }
}

function Get-LeaseService([switch]$Start) {
    # Run in memory on H200. A stale socket file or PID file alone is not proof of life.
    $probe = @'
import fcntl, http.client, os, socket, subprocess, sys
from pathlib import Path

roots = list(Path.home().glob("moaon-h200-*/moaon-h200-v1/lease_api_v2"))
if len(roots) != 1:
    sys.exit("Expected one lease_api_v2 deployment")
os.chdir(roots[0])
if not all(Path(p).is_file() for p in ("launch.sh", "serve.py")):
    sys.exit("Missing lease launcher")

def ready():
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(5)
        try:
            sock.connect("api.sock")
        except (FileNotFoundError, ConnectionRefusedError):
            return False
        sock.sendall(b"POST /v1/lease/analyze HTTP/1.1\r\nHost: localhost\r\n"
                     b"Connection: close\r\nContent-Length: 0\r\n\r\n")
        with http.client.HTTPResponse(sock) as response:
            response.begin()
            if response.status != 401 or not Path("api.token").is_file():
                sys.exit("Unexpected lease API response or missing credential")
        return True

def state():
    if ready():
        return "READY"
    # Hold the launch gate across the shell preflight, before serve.py locks api.lock.
    # The child inherits the descriptor, so a second Start cannot launch another copy.
    gate = os.open(".", os.O_RDONLY)
    try:
        fcntl.flock(gate, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if Path("api.lock").exists():
            with open("api.lock", "rb") as existing:
                fcntl.flock(existing, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        return "STARTING"
    if sys.argv[1] != "Start":
        return "STOPPED"
    os.umask(0o077)
    with open("api.log", "ab") as log:
        subprocess.Popen(["bash", "launch.sh"], stdin=subprocess.DEVNULL,
                         stdout=log, stderr=log, start_new_session=True, pass_fds=(gate,))
    return "LAUNCHED"

print(state(), Path.cwd(), sep="|")
'@
    $operation = if ($Start) { 'Start' } else { 'Status' }
    $result = $probe | & $ssh @options -o ClearAllForwardings=yes H200_Server "python3 -B - $operation"
    if ($LASTEXITCODE -eq 255) { throw 'SSH failed. Check WireGuard, the H200_Server alias and the trusted host key.' }
    if ($LASTEXITCODE -ne 0 -or $result -isnot [string] -or
        $result -cnotmatch '^(READY|STARTING|STOPPED|LAUNCHED)\|(/[-a-zA-Z0-9_./]+/moaon-h200-[-a-zA-Z0-9_]+/moaon-h200-v1/lease_api_v2)$') {
        throw 'Shared API state unknown. Check the deployment with the operator before retrying.'
    }
    return [pscustomobject]@{ State = $Matches[1]; Directory = $Matches[2] }
}

function Open-LeaseConnection([string]$Directory) {

    # SSH binds before running the remote command. EOF on the private stdin pipe
    # ends this session's tunnel, including when the PowerShell window closes.
    $forward = "127.0.0.1:${LocalPort}:$Directory/api.sock"
    $arguments = $options + @('-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=20',
        '-o', 'ServerAliveCountMax=3', '-L', $forward, 'H200_Server',
        "echo ready && read -r request && cat $Directory/api.token && echo && read -r finished")
    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $ssh
    $info.Arguments = $arguments -join ' '
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $process = [System.Diagnostics.Process]::Start($info)
    return [pscustomobject]@{ Process = $process; Port = $LocalPort }
}

function Read-LeaseLine {
    $line = $session.Process.StandardOutput.ReadLineAsync()
    if (!$line.Wait(15000)) { throw 'Timed out waiting for the SSH tunnel.' }
    return $line.Result
}

function Test-LeaseEndpoint([string]$Origin, [string]$Token) {
    Add-Type -AssemblyName System.Net.Http
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $handler.AllowAutoRedirect = $false
    $http = [System.Net.Http.HttpClient]::new($handler)
    $http.Timeout = [TimeSpan]::FromSeconds(8)
    try {
        # Invalid input is rejected before model inference, even with a valid token.
        foreach ($expected in 401, 422) {
            if ($expected -eq 422) {
                if (!$Token) {
                    $session.Process.StandardInput.WriteLine('credential')
                    $Token = Read-LeaseLine
                }
                if ($Token -cnotmatch '^[a-zA-Z0-9_-]{64}$') { throw 'Lease API credential unavailable.' }
                $http.DefaultRequestHeaders.Authorization = [System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $Token)
            }
            $body = [System.Net.Http.StringContent]::new('{}', [Text.Encoding]::UTF8, 'application/json')
            $response = $null
            try {
                $response = $http.PostAsync("$Origin/v1/lease/analyze", $body).GetAwaiter().GetResult()
                if ([int]$response.StatusCode -ne $expected) { throw 'Unexpected API response' }
            } catch {
                throw 'Lease API or authentication check failed. Check the shared service with the operator.'
            } finally {
                if ($response) { $response.Dispose() }
                $body.Dispose()
            }
        }
        $env:MOAON_LEASE_API_ORIGIN = $Origin
        $env:MOAON_LEASE_API_TOKEN = $Token
    } finally {
        $http.Dispose()
    }
}

if ($Action -eq 'Disconnect') {
    Close-LeaseConnection
    Write-Host 'Disconnected in this PowerShell session. Shared API unchanged.'
    return
}
if ($session -and $session.Process.HasExited) {
    Close-LeaseConnection
    $session = $null
}
if ($session -and $PSBoundParameters.ContainsKey('LocalPort') -and $LocalPort -ne $session.Port) {
    throw 'Disconnect this session before changing LocalPort.'
}
if ($Action -eq 'Status') {
    $service = Get-LeaseService
    Write-Host "H200 lease API: $($service.State)"
    if ($session) { Write-Host "Local tunnel: 127.0.0.1:$($session.Port)" }
    else { Write-Host 'Local tunnel: none in this PowerShell session.' }
    return
}

if (!$session) {
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($LocalPort -in $listeners.Port) { throw "Port $LocalPort is busy. Choose another -LocalPort." }
}
$service = Get-LeaseService -Start:($Action -eq 'Start')
if ($Action -eq 'Start' -and $service.State -ne 'READY') {
    Write-Host "H200 lease API: $($service.State). Waiting for readiness..."
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Seconds 4
        $service = Get-LeaseService
        if ($service.State -eq 'STOPPED') { throw 'API startup failed. Ask the operator to check api.log.' }
        if ($service.State -eq 'READY') { break }
        if ($timer.Elapsed.TotalSeconds -ge 240) { throw 'Still not ready. Check Status before retrying.' }
    } while ($true)
}
if ($service.State -eq 'STOPPED') { throw 'H200 lease API is STOPPED. Use -Action Start to launch and connect.' }
if ($service.State -ne 'READY') { throw 'H200 lease API is STARTING. Check Status again shortly.' }

try {
    if (!$session) {
        $session = Open-LeaseConnection $service.Directory
        $global:MoaonLeaseTunnel = $session
        if ((Read-LeaseLine) -cne 'ready') { throw 'SSH failed to open the local tunnel.' }
        $token = $null
    } else {
        $token = $env:MOAON_LEASE_API_TOKEN
        if (!$token) { throw 'Session credential missing. Reconnect in this terminal.' }
    }
    # Verify the local listener belongs to our SSH process before sending any token.
    $pattern = '^\s*TCP\s+127\.0\.0\.1:' + $session.Port + '\s+0\.0\.0\.0:0\s+\S+\s+' + $session.Process.Id + '\s*$'
    $listener = & "$env:WINDIR\System32\netstat.exe" -ano -p tcp | Select-String -Pattern $pattern
    if (!$listener -or $session.Process.HasExited) {
        throw 'Could not verify the local SSH listener.'
    }
    $origin = "http://127.0.0.1:$($session.Port)"
    Test-LeaseEndpoint $origin $token
    Write-Host "Connected to lease API via $origin. Authentication checked."
} catch {
    Close-LeaseConnection
    throw
} finally {
    $token = $null
}
