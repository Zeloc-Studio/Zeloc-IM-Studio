# 在 NEW 下运行。编译测试入口，不启动安装器主流程、不安装或卸载。
param([switch]$WithoutIvi)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$cache = Join-Path $root '.labdeck-ai\setup-layout'
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$test = Join-Path $cache 'CheckLayout.cs'
$program = Join-Path $cache 'CheckLayout.exe'
@'
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Globalization;
using System.Reflection;
using System.Threading;
using System.Collections.Generic;
[assembly: AssemblyVersion("1.0.0.0")]

internal static class CheckLayout {
    static int runs;
    static Control Field(SetupWindow f, string key) {
        return (Control)typeof(SetupWindow).GetField(key,BindingFlags.NonPublic|BindingFlags.Instance).GetValue(f);
    }
    static void SimulatePage(SetupWindow f, bool progress) {
        foreach (var key in new[] {"pathLabel","path","agreementPanel","browse"})
            Field(f,key).Visible = !progress;
        ((TextBox)Field(f,"path")).ReadOnly = false;
        Field(f,"path").Width = 530;
        Field(f,"progress").Visible = progress;
        Field(f,"status").Top = progress ? 270 : 373;
        bool zh = Thread.CurrentThread.CurrentUICulture.Name == "zh-CN";
        Field(f,"description").Text = progress ? @"C:\Programs\Zeloc I&M Studio" : zh ? "可以更改目录后重试。" : "You can change the location and try again.";
        if (progress) {
            Field(f,"status").Text = zh ? "从桌面或开始菜单打开应用。需要驱动时，请前往「设置 → 驱动管理」。" : "Open the app from the desktop or Start menu. For drivers, go to Settings → Driver management.";
            Field(f,"heading").Text = zh ? "应用已就绪" : "Ready to use";
            Field(f,"cancel").Visible = false;
            Field(f,"action").Text = zh ? "完成" : "Finish";
        } else {
            Field(f,"heading").Text = zh ? "安装未完成" : "Installation did not complete";
            Field(f,"action").Text = zh ? "重试" : "Retry";
            Field(f,"status").Text = zh ? "Windows 拒绝写入。请检查目录权限，或选择其他可写目录。" : "Windows denied write access. Check folder permissions or choose a writable location.";
        }
    }
    static void Assert(bool ok, string label) {
        if (!ok) throw new InvalidOperationException(label);
    }
    static void Verify(Control parent, string id, bool scroll) {
        var seen = new List<Control>();
        foreach (Control c in parent.Controls) {
            if (!c.Visible) continue;
            if (!scroll) Assert(parent.ClientRectangle.Contains(c.Bounds), id + " outside: " + c.Text + c.Bounds + parent.ClientRectangle);
            foreach (var previous in seen)
                Assert(!c.Bounds.IntersectsWith(previous.Bounds), id + " overlap: " + c.Text + " / " + previous.Text);
            seen.Add(c);
            if (c is Button || c is CheckBox || c is Label) {
                var flags = TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak;
                var width = c.Width - (c is CheckBox ? 28 : c is Button ? 7 : 0);
                var dim = TextRenderer.MeasureText(c.Text, c.Font, new Size(width, 10000), flags);
                Assert(dim.Width <= width && dim.Height <= c.Height, id + " clipped: " + c.Text + dim + " / " + c.Size);
            }
            if (c.HasChildren) Verify(c,id,false);
        }
    }
    static void Check(SetupSurface f, string name) {
        f.ShowInTaskbar = false;
        f.Opacity = 0;
        f.Show();
        var cases = new[] {
            new[] { 1920, 1040, 96 }, new[] { 1280, 680, 144 },
            new[] { 1024, 712, 192 }, new[] { 1366, 704, 120 },
            new[] { 1920, 998, 192 }, new[] { 3840, 2050, 240 },
            new[] { 800, 436, 144 }, new[] { 600, 398, 96 }, new[] { 1920, 1040, 96 },
        };
        Rectangle initial = Rectangle.Empty;
        foreach (var spec in cases) {
            var w = new Rectangle(-spec[0], -75, spec[0], spec[1]);
            var id = name + " " + w.Width + "x" + w.Height + "@" + spec[2];
            f.FitDisplay(w, spec[2], w, true);
            Assert(w.Contains(f.Bounds), id + " work area " + f.Bounds);
            Verify(f, id, f.AutoScroll);
            if (spec[2] == 96 && spec[0] == 1920) {
                if (initial.IsEmpty) initial = f.Controls[0].Bounds;
                Assert(!f.AutoScroll && f.Controls[0].Bounds == initial, id + " drift");
            }
            if (f.AutoScroll) {
                f.AutoScrollPosition = new Point(10000,10000);
                Assert(f.AutoScrollPosition.X < 0 || f.AutoScrollPosition.Y < 0, id + " no scroll");
            }
            if (spec[0] == 1280) {
                using (var bmp = new Bitmap(f.Width,f.Height)) {
                    f.DrawToBitmap(bmp, new Rectangle(0,0,bmp.Width,bmp.Height));
                    bmp.Save(System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, name + ".png"));
                }
            }
            f.FitDisplay(w,spec[2],new Rectangle(20, 30, f.Width, f.Height),false);
            Assert(w.Contains(f.Bounds), id + " clamp");
            runs++;
        }
        f.Hide();
    }
    [STAThread] static int Main() {
        try {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            foreach (var culture in new[] {"en-US", "zh-CN"}) {
                Thread.CurrentThread.CurrentUICulture = new CultureInfo(culture);
                using(var f = new SetupWindow()) {
                    Check(f, culture+"-setup");
                    var terms = (CheckBox)Field(f,"acceptAgreement");
                    Assert(!terms.Checked && !Field(f,"action").Enabled, "License acceptance must default to off.");
                    Assert(terms.Text.Contains("MPL 2.0") && terms.Text.Contains("IVI") == SetupProgram.HasUsbLicense,
                        "License prompt does not match bundled components.");
                    using(var usb = f.UsbTmcDialog()) {
                        Check(usb, culture+"-usb");
                        var consent = (CheckBox)usb.Controls[4];
                        var install = (Button)usb.Controls[usb.Controls.Count - 1];
                        Assert(!consent.Checked && !install.Enabled, "Driver consent must default to off.");
                        if (SetupProgram.HasUsbDriver) {
                            Assert(SetupProgram.UsbLicense().Contains("LICENSE AGREEMENT"), "Missing EULA");
                            consent.Checked = true;
                            Assert(install.Enabled, "Cannot enable USBTMC installation");
                            consent.Checked = false;
                            Assert(!install.Enabled, "USBTMC consent not enforced");
                        }
                    }
                    using(var license = f.AgreementDialog()) {
                        Check(license, culture+"-license");
                        var notice = (TextBox)license.Controls[0];
                        Assert(notice.ReadOnly && notice.Text.Contains("Mozilla Public License Version 2.0")
                            && notice.Text.Contains("https://zeloc-studio.com"), "Missing MPL-2.0 or studio link");
                        if (SetupProgram.HasUsbLicense) {
                            license.Show();
                            ((Button)license.Controls[2]).PerformClick();
                            Assert(notice.Text.Contains("LICENSE AGREEMENT"), "IVI license switch failed");
                            ((Button)license.Controls[1]).PerformClick();
                            Assert(notice.Text.Contains("Mozilla Public License Version 2.0"), "MPL switch failed");
                        }
                    }
                }
                using(var f = new SetupWindow()) {
                    SimulatePage(f,false);
                    Check(f, culture+"-retry");
                }
                using(var f = new SetupWindow()) {
                    SimulatePage(f,true);
                    Check(f, culture+"-progress");
                }
                using(var f = new SetupWindow(@"C:\Programs\Zeloc I&M Studio", "unused")) Check(f,culture+"-uninstall");
            }
            Console.WriteLine("OK: {0} layout checks. No installation or removal.",runs);
            return 0;
        } catch(Exception error) { Console.WriteLine(error); return 1; }
    }
}
'@ | Set-Content -LiteralPath $test -Encoding UTF8
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$installer = Join-Path $root 'src-tauri\installer'
$sources = @('SetupProgram.cs','LicenseText.cs','SetupWindow.cs', 'UsbDevices.cs', 'UsbTmc.cs') | ForEach-Object { Join-Path $installer $_ }
$driver = Join-Path $root '.packaging-cache\driver-sources\USBTMC'
$usb = @()
if (!$WithoutIvi -and (Test-Path -LiteralPath $driver)) {
    foreach ($file in 'ausbtmc.inf','ausbtmc.cat','amd64/ausbtmc.sys','EULA.rtf') {
        $usb += "/resource:$(Join-Path $driver $file),Zeloc.Usb.$file"
    }
}
$logo = Join-Path $root 'src\assets\zeloc-logo.png'
& $compiler /nologo /platform:x64 /target:exe /main:CheckLayout /define:LABDECK_UNINSTALL /reference:System.Drawing.dll /reference:System.Windows.Forms.dll "/out:$program" "/resource:$logo,Zeloc.Logo.png" "/resource:$root\LICENSE,Zeloc.MPL.txt" $test $sources $usb
if ($LASTEXITCODE) { throw 'Layout harness compilation failed.' }
& $program
if ($LASTEXITCODE) { throw 'Setup layout regression.' }
