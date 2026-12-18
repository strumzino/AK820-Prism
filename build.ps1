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
try {
    Copy-Item -LiteralPath src -Destination $stage -Recurse
    $native = 'node_modules/@koromix/koffi-win32-x64'
    $target = Join-Path $stage $native
    New-Item -ItemType Directory -Path "$target/win32_x64" -Force | Out-Null
    Copy-Item -LiteralPath "$native/index.js","$native/package.json" -Destination $target
    Copy-Item -LiteralPath "$native/win32_x64/koffi.node" -Destination "$target/win32_x64"
    node node_modules/@electron/asar/bin/asar.mjs pack $stage win/resources/prism.asar
    if ($LASTEXITCODE) { throw 'Could not package app.asar.' }
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
if ($TestTray) {
    # Load the packaged app with the simulated HID device before renaming it.
    & ./win/electron.exe ./tray_test.cjs --packed | Out-Host
    if ($LASTEXITCODE) { throw 'Electron tray test failed.' }
}
node stamp.mjs
if ($LASTEXITCODE) { throw 'Could not stamp Prism.exe.' }
Rename-Item -LiteralPath win/resources/prism.asar -NewName app.asar
Remove-Item -LiteralPath win/electron.exe,win/resources/default_app.asar
Copy-Item -LiteralPath 'START HERE.txt','src/THIRD-PARTY.txt' -Destination $win
[IO.Compression.ZipFile]::CreateFromDirectory($win, (Join-Path $PWD 'Prism.zip'))
Get-FileHash -LiteralPath Prism.zip -Algorithm SHA256
