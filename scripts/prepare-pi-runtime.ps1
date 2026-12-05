param(
    [string]$NodeVersion = "26.12.1",
    [string]$PiVersion = "1.7.0",
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root "src-tauri\resources\pi-runtime"
$nodeDir = Join-Path $runtime "node"
$piDir = Join-Path $runtime "pi"
$nodeExe = Join-Path $nodeDir "node.exe"
$cli = Join-Path $piDir "node_modules\@earendil-works\pi-coding-agent\dist\cli.js"

New-Item -ItemType Directory -Force -Path $nodeDir, $piDir | Out-Null

if ($Force -or -not (Test-Path $nodeExe)) {
    $zip = Join-Path $env:TEMP "node-v$NodeVersion-win-x64.zip"
    $unpack = Join-Path $env:TEMP "pi-agent-node-runtime"
    $url = "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-win-x64.zip"
    Write-Host "Downloading Node.js $NodeVersion..."
    & curl.exe -L --fail --max-time 180 -o $zip $url
    if ($LASTEXITCODE -ne 0) { throw "Node.js download failed" }
    if (Test-Path $unpack) { Remove-Item -Recurse -Force $unpack }
    Expand-Archive -Path $zip -DestinationPath $unpack -Force
    $source = Join-Path $unpack "node-v$NodeVersion-win-x64"
    Copy-Item (Join-Path $source "node.exe") $nodeExe -Force
    Copy-Item (Join-Path $source "LICENSE") (Join-Path $nodeDir "LICENSE") -Force
    foreach ($name in @("npm", "npm.cmd", "npx", "npx.cmd")) {
        Copy-Item (Join-Path $source $name) (Join-Path $nodeDir $name) -Force
    }
    Copy-Item (Join-Path $source "node_modules") (Join-Path $nodeDir "node_modules") -Recurse -Force
    Remove-Item -Recurse -Force $unpack
    Remove-Item -Force $zip
}

if ($Force -or -not (Test-Path $cli)) {
    Write-Host "Installing pi coding agent $PiVersion..."
    $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
    & $npm install --prefix $piDir --omit=dev --no-audit --no-fund "@earendil-works/pi-coding-agent@$PiVersion"
    if ($LASTEXITCODE -ne 0) { throw "pi runtime install failed" }
}

"Node $( & $nodeExe --version ) / pi $PiVersion" | Set-Content -Encoding UTF8 (Join-Path $runtime "VERSION.txt")
Write-Host "Bundled runtime ready: $runtime"
