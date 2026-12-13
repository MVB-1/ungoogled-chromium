[CmdletBinding()]
param(
    [switch] $Package,
    [string] $NativeEngine
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$cache = Join-Path $root 'build'
$out = Join-Path $cache 'Wayfinder'
if ($NativeEngine) { $out = Join-Path $cache 'Wayfinder-native' }
$runtime = Join-Path $out 'Runtime'
$engine = Join-Path $out 'Engine'
$ui = Join-Path $out 'UI'
$agent = Join-Path $out 'Agent'
New-Item -ItemType Directory -Force -Path $out,$ui,$agent,$engine,$runtime | Out-Null

function Get-VerifiedArchive([string]$Name,[string]$Url,[string]$Digest) {
    $file = Join-Path $cache $Name
    if (-not (Test-Path -LiteralPath $file)) {
        Write-Host "Downloading $Name"
        & curl.exe --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 3 --output $file $Url
        if ($LASTEXITCODE -ne 0) {throw "Download failed for $Name"}
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Digest) {
        throw "Invalid checksum for $file. Remove the cached archive before trying again."
    }
    return $file
}
$version = (Get-Content (Join-Path $root 'chromium_version.txt') -Raw).Trim()
if ($version -ne '159.0.8154.58') { throw 'Update and verify the engine pins for the checked-out Chromium version first.' }
if ($NativeEngine) {
    if (-not (Test-Path (Join-Path $NativeEngine 'chrome.exe'))) {throw 'Expected an extracted Chromium distribution with chrome.exe.'}
    Copy-Item -Path (Join-Path $NativeEngine '*') -Destination $engine -Recurse -Force
    New-Item -ItemType File -Path (Join-Path $engine 'wayfinder.native') -Force | Out-Null
} else {
    $tag = "$version-1.1"
    $file = Get-VerifiedArchive 'engine.zip' "https://github.com/ungoogled-software/ungoogled-chromium-windows/releases/download/$tag/ungoogled-chromium_$($tag)_windows_x64.zip" '2d0d7967644adf1c96c668bb998fef14ff631c7cfc6ccd9af451a7dd49326d83'
    & tar.exe -xf $file --strip-components=1 -C $engine
    if ($LASTEXITCODE -ne 0) {throw 'Could not extract the browser. Close Wayfinder before rebuilding.'}
}
$node = Get-VerifiedArchive 'node.zip' 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip' '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
& tar.exe -xf $node --strip-components=1 -C $runtime node-v24.24.0-win-x64/node.exe node-v24.24.0-win-x64/LICENSE
if ($LASTEXITCODE -ne 0) {throw 'Could not extract Node. Exit the Wayfinder tray before rebuilding.'}
Copy-Item -Path (Join-Path $PSScriptRoot 'agent/*.mjs') -Destination $agent -Force
Copy-Item -Path (Join-Path $PSScriptRoot 'ui/*') -Destination $ui -Force
Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination (Join-Path $out 'LICENSE.txt') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'START.txt') -Destination $out -Force
& (Join-Path $PSScriptRoot 'native/icon.ps1') -OutDirectory $out
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path $csc)) {throw 'The .NET Framework 4.x x64 compiler is required.'}
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$out\Wayfinder.exe" "/win32icon:$out\Wayfinder.ico" /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $PSScriptRoot 'native/Wayfinder.cs')
if ($LASTEXITCODE -ne 0) {throw 'Could not build the Windows launcher.'}
Write-Host "Built $out\Wayfinder.exe"
if ($Package) {
    $name=Split-Path $out -Leaf
    $archive = Join-Path $cache "$name-windows-x64.zip"
    if (Test-Path -LiteralPath (Join-Path $ui 'bridge.json')) {throw 'Runtime files found in the distribution.'}
    & tar.exe -a -cf $archive -C $cache $name
    if ($LASTEXITCODE -ne 0) {throw 'Packaging failed.'}
    $hash=(Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant()
    "$hash  $(Split-Path $archive -Leaf)" | Set-Content -Encoding ascii -LiteralPath "$archive.sha256"
    Write-Host "Packaged $archive SHA256 $hash"
}
