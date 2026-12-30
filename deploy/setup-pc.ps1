# Prepares the Windows PC that sits next to the radio. Run it once, from an
# administrator PowerShell window, signed in as the person who will use the PC:
#
#   powershell -ExecutionPolicy Bypass -File deploy\setup-pc.ps1
#
# It is safe to run again: settings and message history are kept.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$root = Join-Path $env:ProgramData "Meshy"
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name

function Invoke-Checked([string]$what, [scriptblock]$command) {
    & $command
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
}

$identity = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Open PowerShell with 'Run as administrator' and try again."
}

# Python for all users, so that it does not depend on one person's profile.
function Find-Python {
    foreach ($minor in 13, 12, 11) {
        $candidate = Join-Path $env:ProgramFiles "Python3$minor\python.exe"
        if (Test-Path $candidate) { return $candidate }
    }
}
if ($env:MESHY_PYTHON) { $python = $env:MESHY_PYTHON } else { $python = Find-Python }
if (-not $python) {
    Write-Host "Installing Python 3.13 for all users"
    Invoke-Checked "Installing Python" {
        winget install --exact --id Python.Python.3.13 --scope machine --silent --accept-package-agreements --accept-source-agreements
    }
    $python = Find-Python
    if (-not $python) { throw "Python was installed but not found in $env:ProgramFiles" }
}
Write-Host "Python: $python"

# Folders. Only you and administrators can open them.
New-Item -ItemType Directory -Force $root | Out-Null
Invoke-Checked "Setting folder permissions" {
    icacls $root /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "${user}:(OI)(CI)M" | Out-Null
}
Set-Content -Path (Join-Path $root "python.txt") -Value $python -Encoding ASCII

# Stop what is running before replacing host.py.
foreach ($name in "staging", "production") {
    Get-ScheduledTask -TaskName "Meshy $name" -ErrorAction SilentlyContinue | Stop-ScheduledTask
}
Copy-Item (Join-Path $PSScriptRoot "host.py") $root -Force

$pythonw = Join-Path (Split-Path $python) "pythonw.exe"
foreach ($name in "staging", "production") {
    $folder = Join-Path $root $name
    New-Item -ItemType Directory -Force (Join-Path $folder "releases"), (Join-Path $folder "data") | Out-Null
    $config = Join-Path $folder "config.toml"
    if (-not (Test-Path $config)) { Copy-Item (Join-Path $PSScriptRoot "$name.toml") $config }

    # Runs as you, after you sign in, because Bluetooth pairing belongs to you.
    $action = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$root\host.py`" run $name" -WorkingDirectory $folder
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
        -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName "Meshy $name" -Action $action -Trigger $trigger `
        -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName "Meshy $name"
}

# Let phones on the same network in, and nobody else.
Get-NetFirewallRule -DisplayName "Meshy" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "Meshy" -Direction Inbound -Protocol TCP `
    -LocalPort 8000, 8001 -RemoteAddress LocalSubnet -Action Allow | Out-Null

Write-Host ""
Write-Host "Done. Install a copy with: python deploy\host.py deploy production --version NAME"
Write-Host "Then open on your phone:"
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } | ForEach-Object {
    Write-Host "  production  http://$($_.IPAddress):8000     staging  http://$($_.IPAddress):8001"
}
