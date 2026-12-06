<#
 [INPUT]: windows/build.ps1、windows/ReleaseTransport.cs、windows/WindowsUpdater.cs 与 tests/windows-updater.test.cs。
 [OUTPUT]: 构建临时 1.1.3 真实包并编译运行 WindowsUpdaterTests.exe，离线验证安装版与便携版自动更新全链路；可选 -Live 校验真实 GitHub API。
 [POS]: Windows 自动更新回归测试脚本。
 [PROTOCOL]: Update this header on change, then check AGENTS.md
#>
param(
    [switch]$Live
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$winDir = Join-Path $repo 'windows'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

$tmpRoot = Join-Path $env:TEMP ('melolyrics-updater-test-' + [Guid]::NewGuid().ToString('N'))
$build113 = Join-Path $tmpRoot 'build-1.1.3'
$workDir = Join-Path $tmpRoot 'work'
$testExe = Join-Path $tmpRoot 'WindowsUpdaterTests.exe'
New-Item -ItemType Directory -Path $workDir | Out-Null

try {
    Write-Host 'Building temporary 1.1.3 test packages (no fonts)...'
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $winDir 'build.ps1') -Version '1.1.3' -FileVersion '1.1.3.0' -Destination $build113 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Failed to build 1.1.3 test packages.' }

    $digestSource = Join-Path $build113 'ResourceArchive.cs'
    $sources = @(
        (Join-Path $PSScriptRoot 'windows-updater.test.cs'),
        (Join-Path $winDir 'Launcher.cs'),
        (Join-Path $winDir 'PlayerDiscovery.cs'),
        (Join-Path $winDir 'NativeBridge.cs'),
        (Join-Path $winDir 'LoopbackFontServer.cs'),
        (Join-Path $winDir 'ReleaseTransport.cs'),
        (Join-Path $winDir 'WindowsUpdater.cs'),
        (Join-Path $winDir 'ShortcutIntegration.cs'),
        (Join-Path $winDir 'SharedAssets.cs'),
        (Join-Path $winDir 'PlayerCorners.cs'),
        (Join-Path $winDir 'SquircleGeometry.cs'),
        $digestSource
    )

    Write-Host 'Compiling WindowsUpdaterTests.exe...'
    & $csc /nologo /target:exe /platform:x64 /optimize+ /main:WindowsUpdaterTests `
        /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll `
        /r:System.Web.Extensions.dll /r:Microsoft.CSharp.dll `
        "/out:$testExe" @sources
    if ($LASTEXITCODE -ne 0) { throw 'Failed to compile WindowsUpdaterTests.exe.' }

    $runArgs = @($build113, $workDir)
    if ($Live) { $runArgs += '--live' }
    & $testExe @runArgs
    if ($LASTEXITCODE -ne 0) { throw "WindowsUpdaterTests failed with exit code $LASTEXITCODE." }
}
finally {
    if (Test-Path -LiteralPath $tmpRoot) {
        Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
