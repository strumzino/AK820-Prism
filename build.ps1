# Run from a clean checkout with PowerShell 7 and the root build dependencies.
param([string]$ElectronZip, [switch]$TestTray)
$ErrorActionPreference = 'Stop'
$package = Get-Content -LiteralPath src/package.json -Raw | ConvertFrom-Json
$electron = $package.devDependencies.electron
$expected = '79952d052efe63056a11e868b1261585222a2bad42591d92ee90e7c0e10d1178'
if ((Test-Path win) -or (Test-Path Prism.zip) -or (Test-Path src/node_modules)) {
    throw 'Build from a clean checkout without win, Prism.zip or src/node_modules.'
}
if (!$ElectronZip) {
    $ElectronZip = Join-Path ([IO.Path]::GetTempPath()) "electron-v$electron-win32-x64.zip"
    $url = "https://github.com/electron/electron/releases/download/v$electron/electron-v$electron-win32-x64.zip"
    Invoke-WebRequest -Uri $url -OutFile $ElectronZip
}
if ((Get-FileHash -LiteralPath $ElectronZip -Algorithm SHA256).Hash -ne $expected) {
    throw 'Unexpected Electron archive checksum.'
}
$win = Join-Path $PWD 'win'
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path -LiteralPath $ElectronZip).Path, $win)
$stage = Join-Path ([IO.Path]::GetTempPath()) ("prism-" + [guid]::NewGuid())
$build = "$stage-build"
try {
    Copy-Item -LiteralPath src -Destination $stage -Recurse
    New-Item -ItemType Directory -Path $build | Out-Null
    if ($IsWindows) {
        $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
        $vc = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -find 'VC\Auxiliary\Build\vcvars64.bat' | Select-Object -First 1
        if (!$vc) { throw 'Install Visual Studio C++ x64 build tools and Windows SDK.' }
        & cmd.exe /d /c service\build.cmd "$vc" "$build"
        if ($LASTEXITCODE) { throw 'Windows tray helper compilation failed.' }
        Copy-Item -LiteralPath "$build/PrismLighting.exe" -Destination $stage
        node service_test.cjs "$build/engine_test.exe"
    } else {
        & zig c++ -target x86_64-windows-gnu -std=c++17 -O2 -s service/host.cpp -lhid -lcfgmgr32 -luser32 -lshell32 '-Wl,--subsystem,windows' -o "$build/PrismLighting.exe"
        if ($LASTEXITCODE) { throw 'Windows tray helper cross-compilation failed.' }
        Copy-Item -LiteralPath "$build/PrismLighting.exe" -Destination $stage
        & c++ -std=c++17 -O2 service/engine_test.cpp -o "$build/engine_test"
        if ($LASTEXITCODE) { throw 'Test compilation failed.' }
        node service_test.cjs "$build/engine_test"
    }
    if ($LASTEXITCODE) { throw 'FF13 rendering and protocol tests failed.' }
    $native = 'node_modules/@koromix/koffi-win32-x64'
    $target = Join-Path $stage $native
    New-Item -ItemType Directory -Path "$target/win32_x64" -Force | Out-Null
    Copy-Item -LiteralPath "$native/index.js","$native/package.json" -Destination $target
    Copy-Item -LiteralPath "$native/win32_x64/koffi.node" -Destination "$target/win32_x64"
    node node_modules/@electron/asar/bin/asar.mjs pack $stage win/resources/prism.asar
    if ($LASTEXITCODE) { throw 'Could not package app.asar.' }
} finally {
    if (Test-Path -LiteralPath $build) { Remove-Item -LiteralPath $build -Recurse -Force }
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
if ($TestTray) {
    # Load the packaged app with the simulated HID device before renaming it.
    & ./win/electron.exe ./tray_test.cjs --packed | Out-Host
    if ($LASTEXITCODE) { throw 'Electron tray test failed.' }
    node windows_service_test.cjs
    if ($LASTEXITCODE) { throw 'Windows tray helper test failed.' }
}
node stamp.mjs
if ($LASTEXITCODE) { throw 'Could not stamp Prism.exe.' }
Rename-Item -LiteralPath win/resources/prism.asar -NewName app.asar
Remove-Item -LiteralPath win/electron.exe,win/resources/default_app.asar
Copy-Item -LiteralPath 'START HERE.txt','src/THIRD-PARTY.txt' -Destination $win
[IO.Compression.ZipFile]::CreateFromDirectory($win, (Join-Path $PWD 'Prism.zip'))
Get-FileHash -LiteralPath Prism.zip -Algorithm SHA256
