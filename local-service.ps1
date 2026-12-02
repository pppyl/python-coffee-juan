param(
    [ValidateSet('Start', 'Stop', 'Status')]
    [string]$Action = 'Start',
    [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
$projectDir = $PSScriptRoot
$pythonPath = Join-Path $projectDir '.venv\Scripts\python.exe'
$runtimeDir = Join-Path $projectDir 'runtime'
$statePath = Join-Path $runtimeDir 'local-service.json'
$baseUrl = 'http://127.0.0.1:5700'

function Get-ServiceHealth {
    try { return Invoke-RestMethod "$baseUrl/health" -TimeoutSec 2 } catch { return $null }
}

function Get-OwnedProcess {
    if (-not (Test-Path -LiteralPath $statePath)) { return $null }
    try {
        $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
        $owned = Get-Process -Id $state.pid -ErrorAction Stop
        if ($owned.StartTime.ToUniversalTime().Ticks -eq $state.started -and
            $owned.Path -eq $pythonPath -and $state.project -eq $projectDir) {
            return $owned
        }
    } catch { }
    return $null
}

if ($Action -eq 'Stop') {
    $owned = Get-OwnedProcess
    if ($null -eq $owned) {
        Write-Host 'No managed service is running.'
        exit 0
    }
    & taskkill.exe /PID $owned.Id /T /F | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not stop the local service.' }
    Remove-Item -LiteralPath $statePath -ErrorAction SilentlyContinue
    Write-Host 'Local service stopped.'
    exit 0
}

if ($Action -eq 'Status') {
    $health = Get-ServiceHealth
    if ($null -eq $health) { Write-Host 'Local service is offline.'; exit 1 }
    Write-Host "Local service: $($health.service), URL: $baseUrl"
    $status = Invoke-RestMethod "$baseUrl/api/status" -TimeoutSec 3
    Write-Host "Protocol ready: $($status.provider.ready)"
    Write-Host $status.provider.message
    exit 0
}

$health = Get-ServiceHealth
if ($null -ne $health) {
    if ($health.service -ne 'starbucks-local') { throw 'Port 5700 is occupied by another service.' }
    Write-Host "Local service is already running: $baseUrl"
    if ($OpenBrowser) { Start-Process $baseUrl }
    exit 0
}

if (-not (Test-Path -LiteralPath $pythonPath)) { throw 'Missing .venv. Install the Python dependencies first.' }
New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
$serviceProcess = Start-Process -FilePath $pythonPath -ArgumentList '-u', 'app.py' -WorkingDirectory $projectDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtimeDir 'service.stdout.log') -RedirectStandardError (Join-Path $runtimeDir 'service.stderr.log') -PassThru
@{ pid = $serviceProcess.Id; started = $serviceProcess.StartTime.ToUniversalTime().Ticks; project = $projectDir } | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8

for ($attempt = 0; $attempt -lt 40; $attempt++) {
    Start-Sleep -Milliseconds 250
    $serviceProcess.Refresh()
    if ($serviceProcess.HasExited) { throw 'Service exited. See runtime\service.stderr.log.' }
    $health = Get-ServiceHealth
    if ($null -ne $health -and $health.service -eq 'starbucks-local') {
        Write-Host "Local service started: $baseUrl"
        if ($OpenBrowser) { Start-Process $baseUrl }
        exit 0
    }
}
throw 'Service did not become ready. See runtime\service.stderr.log.'
