# Prepares the Windows PC that sits next to the radio. Run it once, from an
# administrator PowerShell window, signed in as the person who will use the PC:
#
#   powershell -ExecutionPolicy Bypass -File deploy\setup-pc.ps1
#
# It is safe to run again: settings and message history are kept.
param(
    [string]$Repository = "corilo-dave/meshy",
    [switch]$SkipRunner   # used by the pipeline, to test everything else
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$root = Join-Path $env:ProgramData "Meshy"
$runnerFolder = Join-Path $env:SystemDrive "meshy-runner"
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name

function Invoke-Checked([string]$what, [scriptblock]$command) {
    & $command
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
}

$identity = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Open PowerShell with 'Run as administrator' and try again."
}

# Python for all users: the deployment service cannot read one in your profile.
function Find-Python {
    foreach ($minor in 13, 12, 11) {
        $candidate = Join-Path $env:ProgramFiles "Python3$minor\python.exe"
        if (Test-Path $candidate) { return $candidate }
    }
}
if ($SkipRunner -and $env:MESHY_PYTHON) { $python = $env:MESHY_PYTHON } else { $python = Find-Python }
if (-not $python) {
    Write-Host "Installing Python 3.13 for all users"
    Invoke-Checked "Installing Python" {
        winget install --exact --id Python.Python.3.13 --scope machine --silent --accept-package-agreements --accept-source-agreements
    }
    $python = Find-Python
    if (-not $python) { throw "Python was installed but not found in $env:ProgramFiles" }
}
Write-Host "Python: $python"

# Folders. Only you, administrators and the deployment service can open them.
New-Item -ItemType Directory -Force $root | Out-Null
Invoke-Checked "Setting folder permissions" {
    icacls $root /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-20:(OI)(CI)M" "${user}:(OI)(CI)M" | Out-Null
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

# The GitHub Actions runner: a service that waits for deployments. It only
# connects outwards, and the chat keeps working when it cannot reach GitHub.
if ($SkipRunner) {
    Write-Host "Skipping the GitHub runner"
} elseif (Test-Path (Join-Path $runnerFolder ".runner")) {
    Write-Host "The GitHub runner is already installed"
} else {
    $page = "https://github.com/$Repository/settings/actions/runners/new?arch=x64&os=win"
    Write-Host ""
    Write-Host "Opening $page"
    Write-Host "Copy only the token: the letters and digits after --token, near the end of the page."
    Start-Process $page
    $token = (Read-Host "Token").Trim()

    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $release = Invoke-RestMethod "https://api.github.com/repos/actions/runner/releases/latest" -UseBasicParsing
    $asset = $release.assets | Where-Object { $_.name -match '^actions-runner-win-x64-[\d.]+\.zip$' } | Select-Object -First 1
    if (-not $asset) { throw "Could not find the runner download" }
    $zip = Join-Path $env:TEMP $asset.name
    Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
    $hash = "sha256:" + (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
    if ($hash -ne $asset.digest) { throw "The runner download does not match its published checksum" }
    New-Item -ItemType Directory -Force $runnerFolder | Out-Null
    Expand-Archive $zip $runnerFolder -Force
    Remove-Item $zip

    Push-Location $runnerFolder
    try {
        Invoke-Checked "Registering the runner" {
            .\config.cmd --unattended --replace --url "https://github.com/$Repository" --token $token `
                --name "$env:COMPUTERNAME-meshy" --labels meshy-pc `
                --runasservice --windowslogonaccount "NT AUTHORITY\NETWORK SERVICE"
        }
    } finally { Pop-Location }
}

Write-Host ""
Write-Host "Done. Waiting deployments start by themselves. Once one has finished, open on your phone:"
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } | ForEach-Object {
    Write-Host "  production  http://$($_.IPAddress):8000     staging  http://$($_.IPAddress):8001"
}
