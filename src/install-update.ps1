# Windows PowerShell 5.1. The parent has verified the GitHub asset's size and SHA-256.
$ErrorActionPreference = 'Stop'
$stage = $PSScriptRoot
$root = [IO.Path]::GetDirectoryName($stage)
$parent = Get-Process -Id ([int]$env:PRISM_PID)
$exe = Join-Path $root 'Prism.exe'
if ([IO.Path]::GetFullPath($parent.Path) -ne $exe -or (Split-Path $stage -Leaf) -notlike '.prism-update-*') {
    throw 'Unexpected application location.'
}
$new = Join-Path $stage 'new'
$backup = Join-Path $stage 'backup'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $stage 'Prism.zip'), $new)
$info = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $new 'Prism.exe'))
$version = '{0}.{1}.{2}' -f $info.ProductMajorPart, $info.ProductMinorPart, $info.ProductBuildPart
if ($version -ne $env:PRISM_VERSION -or $info.ProductName -ne 'Prism AK820' -or
    !(Test-Path -LiteralPath (Join-Path $new 'resources/app.asar') -PathType Leaf)) {
    throw ('Expected Prism {0}, received {1} {2}.' -f $env:PRISM_VERSION, $info.ProductName, $version)
}
$files = Get-ChildItem -LiteralPath $new -File -Recurse | ForEach-Object {
    $_.FullName.Substring($new.Length + 1)
}
foreach ($dir in 'resources', 'locales') {
    $target = Join-Path $root $dir
    if ((Test-Path -LiteralPath $target) -and
        ([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Linked application directory.'
    }
}
# Never replace the entire portable folder. It may contain unrelated user files.
foreach ($name in $files) {
    if ($name -notmatch '^(Prism\.exe|[\w.-]+\.(dll|bin|pak)|icudtl\.dat|vk_swiftshader_icd\.json|LICENSE|LICENSES\.chromium\.html|version|START HERE\.txt|THIRD-PARTY\.txt|locales[\\/][\w-]+\.pak|resources[\\/]app\.asar)$') {
        throw ('Unexpected package path: ' + $name)
    }
}
$log = Join-Path $stage 'update.log'
function Write-UpdateLog([string]$Message) {
    [IO.File]::AppendAllText($log, $Message + [Environment]::NewLine)
}
trap {
    Write-UpdateLog $_.Exception.Message
    break
}
Write-UpdateLog 'Waiting for Prism to close.'
Write-Output 'READY'
if (!$parent.WaitForExit(60000)) { throw 'Prism did not exit within 60 seconds.' }
$parent.Dispose()
Write-UpdateLog 'Replacing application files.'
Set-Location -LiteralPath $root
[Environment]::CurrentDirectory = $root
$placed = [Collections.Generic.Stack[string]]::new()
$saved = [Collections.Generic.Stack[string]]::new()
try {
    foreach ($name in $files) {
        $dest = Join-Path $root $name
        $old = Join-Path $backup $name
        if ([IO.File]::Exists($dest)) {
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($old))
            [IO.File]::Move($dest, $old)
            $saved.Push($name)
        }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
        [IO.File]::Move((Join-Path $new $name), $dest)
        $placed.Push($name)
    }
    Write-UpdateLog 'Restarting Prism.'
    Start-Process -FilePath $exe -WorkingDirectory $root
} catch {
    Write-UpdateLog ('Rolling back. ' + $_.Exception.Message)
    Add-Type -AssemblyName System.Windows.Forms
    try {
        foreach ($name in $placed) { [IO.File]::Delete((Join-Path $root $name)) }
        foreach ($name in $saved) { [IO.File]::Move((Join-Path $backup $name), (Join-Path $root $name)) }
        Start-Process -FilePath $exe -WorkingDirectory $root
    } catch {
        Write-UpdateLog ('Recovery failed. ' + $_.Exception.Message)
        [void][Windows.Forms.MessageBox]::Show(('Update failed. Recovery files are in ' + $stage), 'Prism')
        exit 1
    }
    [void][Windows.Forms.MessageBox]::Show('Update failed. Prism restored the previous version.', 'Prism')
}
Remove-Item -LiteralPath $stage -Recurse -Force
