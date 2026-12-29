# 在独立 Windows PowerShell -STA 进程中执行。只校验发布文件和构造安装窗口，不运行安装入口。
param([Parameter(Mandatory=$true)][string]$PayloadRoot)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$release = Join-Path $root 'src-tauri/target/x86_64-pc-windows-msvc/release'
function Assert-Artifact([string]$Path, [string]$Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) { throw "Checksum mismatch: $Path" }
}
# 校验的是实际 NSIS 内容，同时检查文件缺失和错误版本，避免误用开发目录中的脚本。
$bundledFiles = @{
    'licenses/MPL-2.0.txt' = 'LICENSE'
    'licenses/DEPENDENCIES.txt' = 'licenses/DEPENDENCIES.txt'
    'licenses/inventory.json' = 'licenses/inventory.json'
    'licenses/DISTRIBUTION.md' = 'docs/DISTRIBUTION.md'
    'licenses/ASSETS.md' = 'docs/ASSETS.md'
    'licenses/DRIVER-LICENSES.md' = 'docs/DRIVER-LICENSES.md'
    'licenses/THIRD_PARTY_NOTICES.txt' = 'THIRD_PARTY_NOTICES.txt'
    'licenses/RsInstrument-LICENSE.txt' = 'engine/rs_scpi/LICENSE'
    'AI/zeloc-desktop.mjs' = 'server/zeloc-desktop.mjs'
    'AI/zeloc-desktop/SKILL.md' = 'docs/desktop-skill/SKILL.md'
}
foreach ($file in $bundledFiles.GetEnumerator()) {
    $source = Join-Path $root $file.Value
    Assert-Artifact (Join-Path $PayloadRoot $file.Key) (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
}
# 按相对路径逐个比对外置模块、许可、准确源码及构建材料。
foreach ($pair in @(@('lgpl-source', 'licenses/lgpl-source'), @('src-tauri/binaries/engine-libs', 'engine-libs'))) {
    $original = (Get-Item -LiteralPath (Join-Path $root $pair[0])).FullName
    $installedRoot = Join-Path $PayloadRoot $pair[1]
    $originals = @(Get-ChildItem -LiteralPath $original -Recurse -File)
    if ($originals.Count -ne @(Get-ChildItem -LiteralPath $installedRoot -Recurse -File).Count) {
        throw "Unexpected library or source files in $installedRoot"
    }
    foreach ($file in $originals) {
        $part = $file.FullName.Substring($original.Length + 1)
        Assert-Artifact (Join-Path $installedRoot $part) (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }
}
# 公开版不允许混入旧构建缓存的离线文件。
if (Test-Path -LiteralPath (Join-Path $PayloadRoot 'IVI')) { throw 'Unexpected IVI payload' }
$unexpected = Get-ChildItem -LiteralPath $PayloadRoot -Recurse -File | Where-Object {
    $_.Name -match '^(?:ausbtmc\.|IviShared|IviNetShared|IviDriverCore|ZelocUsbTmc\.exe)|\.pdf$'
}
if ($unexpected) { throw "Unexpected driver or PDF: $unexpected" }
Assert-Artifact (Join-Path $PayloadRoot 'labdeck-engine.exe') (Get-FileHash -LiteralPath (Join-Path $release 'labdeck-engine.exe')).Hash
# Tauri 在生成 NSIS 时把唯一的包类型标记从 UNK 改成 NSS，随后还原编译目录里的副本。
# 在内存中按同一规则生成期望值，不修改文件，仍校验完整的 EXE。
$bytes = [IO.File]::ReadAllBytes((Get-Item -LiteralPath (Join-Path $release 'labdeck.exe')).FullName)
$marker = '__TAURI_BUNDLE_TYPE_VAR_UNK'
$ascii = [Text.Encoding]::ASCII.GetString($bytes)
# 编译器的错误位置应映射到通用路径，避免公开构建机的用户目录和工程位置。
$unicode = [Text.Encoding]::Unicode.GetString($bytes)
$utf8 = [Text.Encoding]::UTF8.GetString($bytes)
foreach ($prefix in @($env:USERPROFILE, $root)) {
    if ([string]::IsNullOrWhiteSpace($prefix)) { continue }
    foreach ($variant in @($prefix, $prefix.Replace('\','/'))) {
        if ($utf8.IndexOf($variant, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
            $unicode.IndexOf($variant, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
            throw 'Local build path embedded in desktop binary'
        }
    }
}
$at = $ascii.IndexOf($marker, [StringComparison]::Ordinal)
if ($at -lt 0 -or $at -ne $ascii.LastIndexOf($marker, [StringComparison]::Ordinal)) { throw 'Unexpected Tauri bundle marker' }
[Text.Encoding]::ASCII.GetBytes('NSS').CopyTo($bytes, $at + $marker.Length - 3)
$stream = [IO.MemoryStream]::new($bytes, $false)
try { Assert-Artifact (Join-Path $PayloadRoot 'labdeck.exe') (Get-FileHash -InputStream $stream).Hash }
finally { $stream.Dispose() }
$webView = Join-Path $PayloadRoot '$PLUGINSDIR/MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
$cache = Join-Path $root 'src-tauri/target/.tauri/x64/dce095bb-66f3-4fd6-b0f0-fe4592ee7bc4/MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
Assert-Artifact $webView (Get-FileHash -LiteralPath $cache).Hash
Write-Output "Verified desktop, AI connector and Skill, engine, WebView2 and no bundled IVI or USBTMC resources."

$setup = (Get-Item -LiteralPath (Join-Path $root "Zeloc-IM-Studio_${version}_x64-setup.exe")).FullName
$bundle = (Get-Item -LiteralPath (Join-Path $release "bundle/nsis/Zeloc I&M Studio_$($version)_x64-setup.exe")).FullName
$desktop = Get-Item -LiteralPath (Join-Path $PayloadRoot 'labdeck.exe')
$assembly = [Reflection.Assembly]::LoadFrom($setup)
if ($assembly.GetName().Version.ToString() -ne "$version.0" -or $desktop.VersionInfo.ProductVersion -ne $version) { throw 'Release version mismatch' }
function Measure-Resource([string]$resourceName) {
    $resource = $assembly.GetManifestResourceStream($resourceName)
    if (!$resource) { throw "Missing resource: $resourceName" }
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($hasher.ComputeHash($resource)).Replace('-', '') }
    finally { $resource.Dispose(); $hasher.Dispose() }
}
$nsisDigest = Measure-Resource 'LabDeck.Payload'
if ($nsisDigest -ne (Get-FileHash -LiteralPath $bundle -Algorithm SHA256).Hash) { throw 'Embedded payload differs from NSIS build' }
$mplDigest = Measure-Resource 'Zeloc.MPL.txt'
Assert-Artifact (Join-Path $root 'LICENSE') $mplDigest
foreach ($resource in $assembly.GetManifestResourceNames()) {
    if ($resource -eq 'LabDeck.IviSharedComponents' -or ($resource -like 'Zeloc.Usb.*')) {
        throw "Unexpected driver resource in setup: $resource"
    }
}
$flags = [Reflection.BindingFlags]'Instance, NonPublic'
$windowType = $assembly.GetType('SetupWindow', $true)
$ctor = $windowType.GetConstructor($flags, $null, [type[]]@([string], [string], [bool]), $null)
$form = $ctor.Invoke([object[]]@($null, $null, $false))
try {
    # 触发实际 OnLoad 和首次布局。隐藏窗体，任何时候都不点击安装或更新。
    $form.Opacity = 0
    $form.ShowInTaskbar = $false
    $form.Show()
    [Windows.Forms.Application]::DoEvents()
    if (!$form.IsHandleCreated -or !$form.Visible) { throw 'Setup form did not load' }
    $form.Hide()
    $installed = $windowType.GetField('existingPath', $flags).GetValue($form)
    if ($installed) {
        $pathControl = $windowType.GetField('path', $flags).GetValue($form)
        if ($pathControl.Text -ne $installed) { throw 'Unexpected upgrade path' }
        Write-Output "Detected update directory: $installed"
    }
    $action = $windowType.GetField('action', $flags).GetValue($form)
    $agreement = $windowType.GetField('acceptAgreement', $flags).GetValue($form)
    if ($agreement.Checked -or $action.Enabled) { throw 'License consent is not required' }
    $language = $windowType.GetMethod('ChangeLanguage', $flags)
    $language.Invoke($form, [object[]]@($false)) | Out-Null
    if ($agreement.Text -ne 'I accept MPL 2.0') { throw 'English notice unavailable' }
    $agreement.Checked = $true
    if (!$action.Enabled) { throw 'Setup action did not enable' }
    $language.Invoke($form, [object[]]@($true)) | Out-Null
    if ($agreement.Text -ne '我同意 MPL 2.0 许可' -or !$action.Enabled) { throw 'Chinese notice switch failed' }
    if ($installed -and $action.Text -ne '更新') { throw 'Installed version not detected' }
    $agreement.Checked = $false
    if ($windowType.GetMethod('DriversDialog', $flags) -or $windowType.GetMethod('UsbTmcDialog', $flags) -or
        $windowType.GetField('instrumentDrivers', $flags)) { throw 'Unexpected driver UI in setup' }
    $license = $windowType.GetMethod('AgreementDialog', $flags).Invoke($form, $null)
    try {
        $text = $license.Controls[0].Text
        if (!$text.Contains('Mozilla Public License Version 2.0') -or !$text.Contains('载流子 Zeloc') -or
            !$text.Contains('http://zeloc-studio.com') -or !$text.Contains("Zeloc-IM-Studio_$($version)_source.zip")) {
            throw 'MPL-2.0 or project information missing'
        }
    } finally { $license.Dispose() }
    'Installer UI and bilingual consent passed without running installation.'
} finally { $form.Dispose() }
[PSCustomObject]@{
    Setup = $setup
    Size = (Get-Item -LiteralPath $setup).Length
    SHA256 = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash
    AppVersion = $desktop.VersionInfo.ProductVersion
    EmbeddedNsisSHA256 = $nsisDigest
    EmbeddedMplSHA256 = $mplDigest
    SignatureStatus = (Get-AuthenticodeSignature -LiteralPath $setup).Status.ToString()
} | ConvertTo-Json -Compress
