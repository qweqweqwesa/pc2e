$ErrorActionPreference='Stop'
$pc=Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $pc
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$binary=Join-Path $pc 'src-tauri\target\release\archive-desktop.exe'
if(!(Test-Path -LiteralPath $binary -PathType Leaf)){throw "Missing $binary"}
$bin=Join-Path $pc 'installer-output'
[void][IO.Directory]::CreateDirectory($bin)
$common=@('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/win32manifest:installer\installer.manifest','/win32icon:src-tauri\icons\icon.ico','/reference:System.Windows.Forms.dll','/reference:Microsoft.CSharp.dll','/reference:System.Drawing.dll','/reference:System.Core.dll')
& $compiler @common /define:MANAGER /out:installer\ArchiveManager.exe installer\Installer.cs
if($LASTEXITCODE -ne 0){throw 'Manager compiler failed'}
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'app.sha256'),(Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash)
& $compiler @common '/resource:src-tauri\target\release\archive-desktop.exe,Archive.payload' '/resource:installer\app.sha256,Archive.hash' '/resource:installer\ArchiveManager.exe,Archive.manager' /out:installer-output\ArchiveSetup.exe installer\Installer.cs
if($LASTEXITCODE -ne 0){throw 'Installer compiler failed'}
$hash=(Get-FileHash -LiteralPath (Join-Path $bin 'ArchiveSetup.exe') -Algorithm SHA256).Hash
[IO.File]::WriteAllText((Join-Path $bin 'ArchiveSetup.sha256'),$hash)
if ($env:GITHUB_STEP_SUMMARY) {
    "ArchiveSetup.exe SHA256: $hash" | Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Encoding utf8 -Append
} else {
    Write-Output "ArchiveSetup.exe SHA256: $hash"
}
