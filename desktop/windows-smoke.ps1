[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $Archive
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not $env:RUNNER_TEMP) {
    throw 'Run the ZIP smoke test on a disposable Windows runner.'
}
if (Get-NetTCPConnection -State Listen -LocalPort 4317,4318 -ErrorAction SilentlyContinue) {
    throw 'An existing process is using an Anthias port.'
}
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$root = Join-Path $env:RUNNER_TEMP ('anthias-smoke-' + [guid]::NewGuid())
$extracted = Join-Path $root 'app'
$profile = Join-Path $root 'profile'
$appPath = $null
$local = 'http://127.0.0.1:4317'
$remote = 'http://127.0.0.1:4318'
$process = $null

function Get-Health([string] $Address) {
    Invoke-WebRequest -Uri $Address -SkipHttpErrorCheck -TimeoutSec 3
}

New-Item -ItemType Directory -Path $root | Out-Null
try {
    Expand-Archive -LiteralPath $archivePath -DestinationPath $extracted
    $apps = @(Get-ChildItem -LiteralPath $extracted -Filter Anthias.exe -Recurse -File |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.DirectoryName 'resources/server/bin/node.exe') })
    if ($apps.Count -ne 1) {
        throw 'Expected one Anthias.exe next to its bundled server in the Windows ZIP.'
    }
    $appPath = $apps[0].FullName
    $appDir = $apps[0].DirectoryName

    $bundledNode = Join-Path $appDir 'resources/server/bin/node.exe'
    $nodeVersion = & $bundledNode --version
    if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v24\.') {
        throw 'The bundled Windows Node.js runtime did not start.'
    }
    $bundledNpm = Join-Path $appDir 'resources/npm/bin/npm-cli.js'
    $npmVersion = & $bundledNode $bundledNpm --version
    if ($LASTEXITCODE -ne 0 -or $npmVersion -notmatch '^\d+\.\d+\.\d+') {
        throw 'The npm CLI included in the archive did not start.'
    }

    $process = Start-Process -FilePath $appPath -ArgumentList "--user-data-dir=`"$profile`"" -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(85)
    do {
        $process.Refresh()
        if ($process.HasExited) {
            throw "Anthias exited during startup with code $($process.ExitCode)."
        }
        try {
            $page = Get-Health "$local/"
            if ($page.StatusCode -eq 200 -and $page.Content -match 'Anthias' -and
                $process.MainWindowTitle -match 'Anthias') {
                break
            }
        } catch {
            # The first launch may still be creating its workspace and starting the server.
        }
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)

    if ($process.MainWindowTitle -notmatch 'Anthias' -or (Get-Health "$local/").StatusCode -ne 200) {
        throw 'Anthias did not open its desktop window and start its local server.'
    }
    if ((Get-Health "$local/state").StatusCode -ne 401 -or (Get-Health "$remote/state").StatusCode -ne 401) {
        throw 'An unauthenticated request to a Windows server listener was not denied.'
    }
    if ((Get-Health "$remote/").StatusCode -ne 200) {
        throw 'The remote browser entry page did not load.'
    }
    Write-Output 'Windows ZIP extraction, desktop window, bundled runtime, and both listener boundaries passed.'
} finally {
    $children = Get-Process -Name Anthias -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -eq $appPath
    }
    $children | Stop-Process -Force -ErrorAction SilentlyContinue
    $children | Wait-Process -Timeout 15 -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $root -Recurse -Force
}
