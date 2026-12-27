# 离线编译 USB 枚举逻辑，测试固定样本后只读查询本机。无需安装 VISA 或连接仪器。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $root '.labdeck-ai\usb-devices'
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$test = Join-Path $cache 'CheckUsbDevices.cs'
$program = Join-Path $cache 'CheckUsbDevices.exe'
$source = Join-Path $root 'src-tauri\installer\UsbDevices.cs'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
@'
using System;

internal static class CheckUsbDevices
{
    private static void Check(bool ok, string test)
    {
        if (!ok) throw new Exception("Failed: " + test);
    }

    public static void Main()
    {
        Check(Environment.Is64BitProcess, "x64");
        const string tmc = @"USB\Class_FE&SubClass_03&Prot_00";
        const string ieee = @"usb\class_fe&subclass_03&prot_01";
        Check(UsbDevices.Protocol(tmc) == "USBTMC", "protocol 00");
        Check(UsbDevices.Protocol("USB\\MS_COMP_WINUSB\0" + ieee + "\0\0") == "USB488", "protocol 01 in list");
        foreach (string other in new [] { null, "", "USB Test and Measurement Device", "USBTMC",
            @"USB\Class_FE&SubClass_03", @"USB\Class_FE&SubClass_03&Prot_02",
            @"USB\Class_FE&SubClass_01&Prot_00", @"USB\COMPOSITE", @"USB\Class_03&SubClass_01&Prot_01",
            @"USB\VID_1234&PID_4321&MI_00", tmc + "1", "prefix" + tmc })
            Check(UsbDevices.Protocol(other) == null, "exclude " + other);
        var missing = UsbDevices.Describe("Scope", null, 0x408, 28);
        Check(missing.Name == "Scope" && missing.Service == "" && missing.Problem == 28, "unbound interface");
        Check(missing.MissingDriver, "code 28 is eligible");
        foreach (uint code in new uint[] { 0, 10, 14, 22, 31, 39, 43, 52 })
            Check(!UsbDevices.Describe("Scope", null, 0x400, code).MissingDriver, "skip code " + code);
        Check(!UsbDevices.Describe("Scope", "WinUSB", 8, 28).MissingDriver, "ignore stale code 28");
        var ok = UsbDevices.Describe("Scope", "WinUSB", 8, UInt32.MaxValue);
        Check(ok.Service == "WinUSB" && ok.Problem == 0, "ignore undefined problem code");
        Check(UsbDevices.Describe("Scope", "ausbtmc", 0x400, 10).Problem == 10, "bound but not started");

        int unbound = 0, problems = 0;
        var devices = UsbDevices.Present();
        foreach (var device in devices)
        {
            Check(!String.IsNullOrWhiteSpace(device.Name) && device.Service != null, "native properties");
            if (device.Service.Length == 0) unbound++;
            if (device.Problem != 0) problems++;
        }
        Console.WriteLine("PASS: USBTMC/USB488 fixtures and native x64 enumeration. Present={0}, no service={1}, problems={2}.",
            devices.Count, unbound, problems);
    }
}
'@ | Set-Content -LiteralPath $test -Encoding UTF8
& $compiler /nologo /langversion:5 /platform:x64 /target:exe /utf8output "/out:$program" $test $source
if ($LASTEXITCODE -ne 0) { throw 'USB 枚举测试编译失败' }
& $program
if ($LASTEXITCODE -ne 0) { throw 'USB 枚举测试未通过' }
