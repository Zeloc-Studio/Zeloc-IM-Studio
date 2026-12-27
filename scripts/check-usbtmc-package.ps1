# 仅读取刚构建的产物，验证实际释放的签名文件及许可。不启动主程序或驱动安装入口。
param([string]$PayloadRoot = "src-tauri/target/x86_64-pc-windows-msvc/release")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json).version
$helper = Join-Path $PayloadRoot "IVI/ZelocUsbTmc.exe"
$cache = Join-Path $root ".packaging-cache/driver-sources/USBTMC"
$flags = [Reflection.BindingFlags]'Static, NonPublic'
$names = @("ausbtmc.inf","ausbtmc.cat","amd64/ausbtmc.sys","EULA.rtf")
$assembly = [Reflection.Assembly]::LoadFile((Get-Item -LiteralPath $helper).FullName)
if ($assembly.GetName().Version.ToString(3) -ne $version) { throw "Unexpected version in $helper" }
$type = $assembly.GetType("SetupProgram", $true)
if ($type.GetMethod("UsbLicense", $flags).Invoke($null, $null) -notmatch "LICENSE AGREEMENT") { throw "Missing EULA" }
$target = Join-Path $root (".labdeck-ai/usb-check-" + [Guid]::NewGuid().ToString("N"))
$type.GetMethod("ExtractUsbDriver", $flags).Invoke($null, [object[]]@([string]$target))
foreach ($name in $names) {
    $source = (Get-FileHash -LiteralPath (Join-Path $cache $name)).Hash
    $stream = $assembly.GetManifestResourceStream("Zeloc.Usb.$name")
    if (!$stream) { throw "Missing $name" }
    try {
        if ((Get-FileHash -InputStream $stream).Hash -ne $source) { throw "Embedded $name mismatch" }
    } finally { $stream.Dispose() }
    if ($name -ne "EULA.rtf" -and (Get-FileHash -LiteralPath (Join-Path $target $name)).Hash -ne $source) {
        throw "Extracted $name mismatch"
    }
}
$cat = Get-AuthenticodeSignature -LiteralPath (Join-Path $target "ausbtmc.cat")
if ($cat.Status -ne 'Valid') { throw "Invalid catalog signature: $($cat.Status)" }
Write-Output "OK $helper - $($cat.SignerCertificate.Subject)"
$helperSha = (Get-FileHash -LiteralPath $helper).Hash.ToLowerInvariant()
$desktop = [IO.File]::ReadAllBytes((Get-Item -LiteralPath (Join-Path $PayloadRoot "labdeck.exe")).FullName)
if (![Text.Encoding]::ASCII.GetString($desktop).Contains($helperSha)) { throw "App does not pin this helper" }
Write-Output "OK app -> USBTMC helper $helperSha"
