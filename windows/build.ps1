param(
    [Parameter(Mandatory=$false)][string]$NodeExe = 'node',
    [Parameter(Mandatory=$false)][string]$FontsDir = '',
    [Parameter(Mandatory=$false)][string]$Version = '1.1.4',
    [Parameter(Mandatory=$false)][string]$FileVersion = '1.1.4.0',
    [Parameter(Mandatory=$true)][string]$Destination
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repo = Split-Path -Parent $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$icon = Join-Path $PSScriptRoot 'MeloLyrics.ico'
$manifest = Join-Path $PSScriptRoot 'app.manifest'
$destination = [IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $destination) { throw 'Choose an unused build directory.' }

function New-SmartZip([string]$sourceDir, [string]$zipPath) {
    if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
    $zip = [IO.Compression.ZipFile]::Open($zipPath, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($f in Get-ChildItem -LiteralPath $sourceDir -Recurse -File -Force) {
            $rel = $f.FullName.Substring($sourceDir.Length + 1).Replace('\', '/')
            $level = if ($f.Extension -eq '.zip') { [IO.Compression.CompressionLevel]::NoCompression }
                     else { [IO.Compression.CompressionLevel]::Optimal }
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $rel, $level) | Out-Null
        }
    } finally { $zip.Dispose() }
}

$payload = Join-Path $destination 'payload'
$scripts = Join-Path $payload 'windows'
$fonts = Join-Path $scripts 'fonts'
New-Item -ItemType Directory -Path $scripts,$fonts | Out-Null

# 1. Pre-compile the page injection bundle once at build time (zero Node.js shipped to users!).
$bundleOut = Join-Path $scripts 'page-bundle.js'
$launchUrl = (New-Object System.Uri((Join-Path $PSScriptRoot 'page-bundle.mjs'))).AbsoluteUri
$genScript = "import { writeFileSync } from 'node:fs'; import { buildPageBundle } from '$launchUrl'; writeFileSync(process.argv[1], await buildPageBundle(process.argv[2]), 'utf8');"
& $NodeExe -e $genScript -- $bundleOut $Version
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $bundleOut)) { throw 'Failed to generate windows/page-bundle.js.' }

Copy-Item -LiteralPath (Join-Path $repo 'LICENSE'),(Join-Path $PSScriptRoot 'README-Windows.md'),(Join-Path $PSScriptRoot 'THIRD-PARTY-NOTICES.txt') -Destination $payload
Set-Content -LiteralPath (Join-Path $payload '.melolyrics-windows') -Encoding ascii -Value $Version

# 2. Optionally pack open-source font ZIP archive (e.g. OFL-1.1 Inter + Source Han Sans SC).
$fontNames = @()
$fontSizes = @()
$fontShas = @()
$fontsArchiveSha = ''
if (-not [string]::IsNullOrWhiteSpace($FontsDir)) {
    $fnInput = Join-Path $destination 'fonts-input'
    $fnDir = Join-Path $fnInput 'windows\fonts'
    New-Item -ItemType Directory -Path $fnDir | Out-Null
    $resolvedFonts = (Resolve-Path -LiteralPath $FontsDir).Path
    foreach ($ttf in Get-ChildItem -LiteralPath $resolvedFonts -Filter '*.ttf' -File | Sort-Object Name) {
        Copy-Item -LiteralPath $ttf.FullName -Destination (Join-Path $fnDir $ttf.Name)
    }
    foreach ($lic in Get-ChildItem -LiteralPath $resolvedFonts -Filter 'OFL-*.txt' -File | Sort-Object Name) {
        Copy-Item -LiteralPath $lic.FullName -Destination (Join-Path $payload $lic.Name)
    }
    $collected = @(Get-ChildItem -LiteralPath $fnDir -Filter '*.ttf' -File | Sort-Object Name)
    if ($collected.Count -eq 0) { throw 'No .ttf fonts found to package.' }
    foreach ($f in $collected) {
        $fontNames += ('windows/fonts/' + $f.Name)
        $fontSizes += $f.Length
        $fontShas += (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
    }
    $fnArchive = Join-Path $payload 'fonts.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($fnInput, $fnArchive, [IO.Compression.CompressionLevel]::Optimal, $false)
    Remove-Item -LiteralPath $fnInput -Recurse -Force
    $fontsArchiveSha = (Get-FileHash -LiteralPath $fnArchive -Algorithm SHA256).Hash
}

# 3. Generate build-time ResourceArchive.cs and AssemblyInfo.cs.
$fontNamesCs = ($fontNames | ForEach-Object { '"' + $_ + '"' }) -join ','
$fontSizesCs = ($fontSizes | ForEach-Object { "${_}L" }) -join ','
$fontShasCs = ($fontShas | ForEach-Object { '"' + $_ + '"' }) -join ','
$digestSource = Join-Path $destination 'ResourceArchive.cs'
Set-Content -LiteralPath $digestSource -Encoding utf8 -Value @"
static class ResourceArchive
{
    internal const string Version = "$Version";
    internal const string FontsArchive = "fonts.zip";
    internal const string FontsArchiveSha256 = "$fontsArchiveSha";
    internal static readonly string[] FontNames = { $fontNamesCs };
    internal static readonly long[] FontSizes = { $fontSizesCs };
    internal static readonly string[] FontSha256s = { $fontShasCs };
}
"@

function Write-AssemblyInfo([string]$path, [string]$title, [string]$desc) {
    Set-Content -LiteralPath $path -Encoding utf8 -Value @"
using System.Reflection;
[assembly: AssemblyTitle("$title")]
[assembly: AssemblyDescription("$desc")]
[assembly: AssemblyProduct("MeloLyrics Windows")]
[assembly: AssemblyCompany("MeloLyrics")]
[assembly: AssemblyCopyright("Copyright (c) 2026 MeloLyrics (GPL-3.0-only)")]
[assembly: AssemblyVersion("$FileVersion")]
[assembly: AssemblyFileVersion("$FileVersion")]
[assembly: AssemblyInformationalVersion("$Version")]
"@
}

$asmLauncher = Join-Path $destination 'AssemblyInfo.Launcher.cs'
$asmUninstall = Join-Path $destination 'AssemblyInfo.Uninstall.cs'
$asmSetup = Join-Path $destination 'AssemblyInfo.Setup.cs'
Write-AssemblyInfo $asmLauncher 'MeloLyrics' 'MeloLyrics Windows Tray & Native CDP Bridge'
Write-AssemblyInfo $asmUninstall 'MeloLyrics Uninstaller' 'MeloLyrics Windows Uninstaller'
Write-AssemblyInfo $asmSetup 'MeloLyrics Setup' 'MeloLyrics Windows Installer'

$commonFlags = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+',
    "/win32icon:$icon", "/win32manifest:$manifest",
    '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll',
    '/r:System.Web.Extensions.dll', '/r:Microsoft.CSharp.dll')

$launchSources = @(
    (Join-Path $PSScriptRoot 'Launcher.cs'),
    (Join-Path $PSScriptRoot 'PlayerDiscovery.cs'),
    (Join-Path $PSScriptRoot 'NativeBridge.cs'),
    (Join-Path $PSScriptRoot 'LoopbackFontServer.cs'),
    (Join-Path $PSScriptRoot 'FontDownloader.cs'),
    (Join-Path $PSScriptRoot 'ReleaseTransport.cs'),
    (Join-Path $PSScriptRoot 'WindowsUpdater.cs'),
    (Join-Path $PSScriptRoot 'ShortcutIntegration.cs'),
    (Join-Path $PSScriptRoot 'SharedAssets.cs'),
    (Join-Path $PSScriptRoot 'PlayerCorners.cs'),
    (Join-Path $PSScriptRoot 'SquircleGeometry.cs'),
    $digestSource
)

$launcher = Join-Path $payload 'MeloLyrics.exe'
& $csc @commonFlags /main:Launcher "/out:$launcher" $asmLauncher @launchSources
if ($LASTEXITCODE -ne 0) { throw 'Launcher compile failed.' }

$uninstall = Join-Path $payload 'Uninstall.exe'
$owned = @(Get-ChildItem -LiteralPath $payload -Recurse -File -Force | ForEach-Object {
    $_.FullName.Substring($payload.Length + 1).Replace('\','/')
}) + @('Uninstall.exe', '.portable', '.portable-initialized', 'MeloLyrics.log', 'MeloLyrics.prev.log',
    'windows/fonts/Inter-Variable.ttf', 'windows/fonts/SourceHanSansCN-VF.ttf') + $fontNames
$owned = @($owned | Select-Object -Unique)
$ownedSource = Join-Path $destination 'OwnedFiles.cs'
Set-Content -LiteralPath $ownedSource -Encoding utf8 -Value ('static class OwnedFiles { internal static readonly string[] Names = {' + (($owned | ForEach-Object { '"' + $_ + '"' }) -join ',') + '}; }')
& $csc @commonFlags /main:Uninstall "/out:$uninstall" $asmUninstall (Join-Path $PSScriptRoot 'Uninstall.cs') $ownedSource @launchSources
if ($LASTEXITCODE -ne 0) { throw 'Uninstaller compile failed.' }

$archive = Join-Path $destination 'payload.zip'
New-SmartZip $payload $archive

$setup = Join-Path $destination "MeloLyrics-$Version-x64-Setup.exe"
& $csc @commonFlags /main:Setup "/resource:$archive,payload.zip" "/out:$setup" $asmSetup (Join-Path $PSScriptRoot 'Setup.cs') @launchSources
if ($LASTEXITCODE -ne 0) { throw 'Installer compile failed.' }

$portableMarker = Join-Path $payload '.portable'
$portable = Join-Path $destination "MeloLyrics-$Version-x64-Portable.zip"
Set-Content -LiteralPath $portableMarker -Encoding ascii -Value 'portable'
try { New-SmartZip $payload $portable }
finally { Remove-Item -LiteralPath $portableMarker }

Get-Item -LiteralPath $setup,$portable
