using System;
using System.ComponentModel;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static partial class SetupProgram
{
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool SetupCopyOEMInfW(string source, string media, uint mediaType, uint flags,
        IntPtr destination, uint length, IntPtr required, IntPtr component);

    internal static bool HasUsbDriver
    {
        get { return Assembly.GetExecutingAssembly().GetManifestResourceInfo("Zeloc.Usb.ausbtmc.inf") != null; }
    }

    internal static void ExtractUsbDriver(string folder)
    {
        Directory.CreateDirectory(Path.Combine(folder, "amd64"));
        Action<string, string> write = (name, sha) => {
            byte[] bytes = UsbFile(name, sha);
            using (var f = new FileStream(Path.Combine(folder, name), FileMode.CreateNew, FileAccess.Write, FileShare.None))
                f.Write(bytes, 0, bytes.Length);
        };
        write("ausbtmc.inf", "3eb2e743b5835dfccc72edbbb75a9ca0b52d5f91183ab2d78f481b9741334562");
        write("ausbtmc.cat", "b64fcea8f3e4ecadb9ca82d99c9af6b432d9a7334dcd24f128fbb346ac11f045");
        write("amd64/ausbtmc.sys", "169664179b6d12c4aa7d6b4a7c41ee479fe3417c874459806362c9e2c845f68d");
    }

    internal static bool InstallUsbDriver()
    {
        string folder = CreatePrivateStagingDirectory(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles));
        try
        {
            ExtractUsbDriver(folder);
            // SPOST_PATH。只预存原始签名包，保留 Windows 的签名和驱动排名检查。
            if (!SetupCopyOEMInfW(Path.Combine(folder, "ausbtmc.inf"), folder, 1, 0,
                    IntPtr.Zero, 0, IntPtr.Zero, IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            return UsbDevices.InstallMissing();
        }
        finally { CleanTemporaryDirectory(folder); }
    }
}

internal sealed partial class SetupWindow
{
    // 在深色背景保留禁用文字的对比度。同时保留按钮原本的禁用状态和无障碍信息。
    private sealed class DriverInstallerButton : Button
    {
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (Enabled || HighContrast) return;
            var area = Rectangle.Inflate(ClientRectangle, -2, -2);
            using (var fill = new SolidBrush(BackColor)) e.Graphics.FillRectangle(fill, area);
            TextRenderer.DrawText(e.Graphics, Text, Font, area, Color.White,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    internal SetupSurface UsbTmcDialog()
    {
        var dialog = new SetupSurface(618, 490) {
            Text = T("USBTMC 驱动", "USBTMC driver"), ClientSize = new Size(618, 490),
            StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            Font = Font, Icon = Icon, BackColor = BackgroundColor, ForeColor = TextColor,
            ShowInTaskbar = false, MaximizeBox = false, MinimizeBox = false
        };
        AddLabel("IVI Foundation · USBTMC / USB488", 24, 16, 570, 34, 16, TextColor, true, dialog);
        AddLabel(T("仅为缺驱动的标准接口（代码 28）匹配驱动。未连接时可预装。此项不包含 VISA。",
            "Match standard interfaces with code 28 only. You can stage the driver before connecting. VISA is separate."),
            24, 56, 570, 46, 10, Muted, false, dialog);
        Func<int, int, TextBox> box = (y, h) => {
            var field = new TextBox { Bounds = new Rectangle(24, y, 570, h), BackColor = Surface,
                ForeColor = TextColor, ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Vertical };
            dialog.Controls.Add(field);
            return field;
        };
        var list = box(106, 82);
        list.AccessibleName = T("标准接口", "Standard interfaces");
        var license = box(199, 103);
        license.AccessibleName = T("驱动许可", "Driver license");
        bool bundled = SetupProgram.HasUsbDriver;
        license.Text = bundled ? SetupProgram.UsbLicense() : T("此版本未附驱动。", "Driver not bundled.");
        var agree = new CheckBox {
            Text = T("我同意上述 IVI Foundation 驱动许可", "I accept the IVI Foundation driver license above"),
            Enabled = bundled, Bounds = new Rectangle(24, 311, 570, 29), ForeColor = TextColor
        };
        dialog.Controls.Add(agree);
        var status = box(350, 65);
        status.AccessibleName = T("处理结果", "Result");
        var check = AddButton(T("重新检测", "Check again"), 24, 433, 135, 36, false, dialog);
        var back = AddButton(T("返回", "Back"), 300, 433, 105, 36, false, dialog);
        var install = AddButton(T("安装 USBTMC 驱动", "Install USBTMC"), 417, 433, 177, 36, false, dialog, new DriverInstallerButton());
        if (!HighContrast) install.ForeColor = Color.White;
        back.DialogResult = DialogResult.Cancel;
        dialog.CancelButton = back;
        dialog.ActiveControl = check;
        bool busy = false;
        bool noDevice = false;
        Action scan = delegate {
            noDevice = false;
            try
            {
                var found = UsbDevices.Present();
                list.Lines = found.ConvertAll(d => d.Name + " · " +
                    (d.MissingDriver ? T("缺驱动（代码 28）", "Missing driver (code 28)") :
                     d.Problem != 0 ? T("错误代码 ", "Error code ") + d.Problem :
                     d.Service.Length == 0 ? T("未报告驱动服务", "No service reported") : d.Service)).ToArray();
                noDevice = found.Count == 0;
                if (noDevice)
                    list.Text = T("未发现标准接口。请确认仪器 USB Device 端口已设为 USBTMC。",
                        "No matching interface. Check the USB Device port and USBTMC mode.");
                status.Text = found.Count == 0
                    ? T("可预装驱动。插入仪器后请重新检测。", "You can stage the driver now. Connect the instrument and check again.")
                    : found.Exists(d => d.MissingDriver)
                    ? T("可安装离线驱动，Windows 会选择最佳匹配。", "Windows will select the best matching driver.")
                    : found.Exists(d => d.Problem != 0)
                    ? T("请在设备管理器查看具体错误，工具不会替换这些驱动。", "Check errors in Device Manager. These drivers will be left unchanged.")
                    : T("已有驱动但没有地址时，请检查 NI MAX 和 NI-VISA USB 支持。", "If no address appears, check NI MAX and NI-VISA USB support.");
            }
            catch (Exception ex) { list.Text = ""; status.Text = T("检测失败 · ", "Check failed · ") + ex.Message; }
        };
        install.Enabled = false;
        agree.CheckedChanged += delegate { install.Enabled = agree.Checked && bundled && !busy; };
        check.Click += delegate { scan(); };
        dialog.FormClosing += delegate(object sender, FormClosingEventArgs e) { e.Cancel = busy; };
        install.Click += async delegate {
            if (!bundled || !agree.Checked || busy) return;
            busy = true;
            check.Enabled = back.Enabled = agree.Enabled = install.Enabled = false;
            status.Text = T("正在预存并匹配驱动…", "Staging and matching drivers…");
            try
            {
                bool reboot = await Task.Run(() => SetupProgram.InstallUsbDriver());
                scan();
                status.Text = (reboot ? T("Windows 要求重启。", "Restart Windows.") :
                    T("已预存驱动。请重新插拔并刷新 VISA 资源。", "Driver staged. Reconnect and refresh VISA.")) + (noDevice ? "" : " " + status.Text);
            }
            catch (Exception ex)
            {
                scan();
                var os = ex as Win32Exception;
                status.Text = T("安装未完成 · ", "Installation incomplete · ") +
                    (os == null ? "" : "0x" + os.NativeErrorCode.ToString("X8") + " ") + ex.Message;
            }
            finally
            {
                busy = false;
                agree.Checked = false;
                check.Enabled = back.Enabled = agree.Enabled = true;
            }
        };
        scan();
        return dialog;
    }
}
