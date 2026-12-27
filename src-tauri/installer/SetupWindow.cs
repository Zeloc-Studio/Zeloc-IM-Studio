using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

// 所有尺寸以 96 DPI 的设计坐标保存。高缩放低分辨率下先适配工作区，
// 极小桌面保留可读字号并提供滚动，避免把确认或取消按钮放到屏幕外。
internal class SetupSurface : Form
{
    private readonly Size design;
    private readonly Dictionary<Control, Rectangle> boxes = new Dictionary<Control, Rectangle>();
    private readonly Dictionary<Control, float> points = new Dictionary<Control, float>();
    private readonly Dictionary<Control, Font> scaled = new Dictionary<Control, Font>();
    private bool ready, layingOut;
    protected float Zoom { get; private set; }

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr window);

    internal SetupSurface(int width, int height)
    {
        Zoom = 1;
        design = new Size(width, height);
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = design;
        DoubleBuffered = true;
    }

    private int WindowDpi()
    {
        try
        {
            var dpi = GetDpiForWindow(Handle);
            if (dpi > 0) return (int)dpi;
        }
        catch (EntryPointNotFoundException) { }
        using (var g = CreateGraphics()) return (int)Math.Round(g.DpiX);
    }

    private void Remember(Control parent)
    {
        foreach (Control child in parent.Controls)
        {
            boxes.Add(child, child.Bounds);
            points.Add(child, child is Label && !(child is LinkLabel) ? child.Font.SizeInPoints : 10f);
            Remember(child);
        }
    }

    private int Px(int coordinate) { return (int)Math.Round(coordinate * Zoom); }

    protected void SetDesignTop(Control control, int top)
    {
        if (boxes.ContainsKey(control))
        {
            var bounds = boxes[control];
            bounds.Y = top;
            boxes[control] = bounds;
        }
        control.Top = Px(top) + AutoScrollPosition.Y;
    }

    private void Arrange(Control parent)
    {
        parent.SuspendLayout();
        try
        {
            foreach (Control child in parent.Controls)
            {
                var b = boxes[child];
                // 固定像素字号可避免点值被 WinForms 按系统 DPI 再次放大。
                var height = points[child] * Zoom * (96f / 72);
                Font old;
                if (!scaled.TryGetValue(child, out old) || Math.Abs(old.Size - height) > .01f)
                {
                    var font = new Font(child.Font.FontFamily, height, child.Font.Style, GraphicsUnit.Pixel);
                    scaled[child] = font;
                    child.Font = font;
                    if (old != null) old.Dispose();
                }
                child.Bounds = Rectangle.FromLTRB(Px(b.Left), Px(b.Top), Px(b.Right), Px(b.Bottom));
                if (child.HasChildren) Arrange(child);
            }
        }
        finally { parent.ResumeLayout(false); }
    }

    // anchor 是系统建议的新窗口位置。只有首次显示时才在当前屏幕或父窗口居中。
    internal void FitDisplay(Rectangle work, int dpi, Rectangle anchor, bool center)
    {
        if (layingOut || IsDisposed || work.Width <= 0 || work.Height <= 0) return;
        layingOut = true;
        SuspendLayout();
        try
        {
            if (boxes.Count == 0) Remember(this);
            AutoScrollPosition = Point.Empty;
            AutoScrollMinSize = Size.Empty;
            AutoScroll = false;
            var frame = SizeFromClientSize(Size.Empty);
            int gap = Math.Min(16, Math.Min(work.Width, work.Height) / 40);
            int w = Math.Max(1, work.Width - frame.Width - 2 * gap);
            int h = Math.Max(1, work.Height - frame.Height - 2 * gap);
            float fit = Math.Min(w / (float)design.Width, h / (float)design.Height);
            Zoom = Math.Max(.90f, Math.Min(dpi / 96f, fit));
            var content = new Size(Px(design.Width), Px(design.Height));
            // 高度不足时预留竖向滚动条，避免本来放得下的宽度也被挤出横向滚动条。
            var outer = SizeFromClientSize(new Size(
                Math.Min(content.Width + (content.Height > h ? SystemInformation.VerticalScrollBarWidth : 0), w),
                Math.Min(content.Height + (content.Width > w ? SystemInformation.HorizontalScrollBarHeight : 0), h)));
            int x = anchor.X + (center ? (anchor.Width - outer.Width) / 2 : 0);
            int y = anchor.Y + (center ? (anchor.Height - outer.Height) / 2 : 0);
            int left = Math.Max(work.Left + gap, Math.Min(x, work.Right - gap - outer.Width));
            int top = Math.Max(work.Top + gap, Math.Min(y, work.Bottom - gap - outer.Height));
            Bounds = new Rectangle(left, top, outer.Width, outer.Height);
            Arrange(this);
            if (content.Width > w || content.Height > h || Width < outer.Width || Height < outer.Height)
            {
                AutoScroll = true;
                AutoScrollMinSize = content;
            }
        }
        finally
        {
            ResumeLayout(true);
            layingOut = false;
            Invalidate(true);
        }
    }

    protected override void OnLoad(EventArgs e)
    {
        var work = Screen.FromHandle(Handle).WorkingArea;
        FitDisplay(work, WindowDpi(), Owner == null ? work : Owner.Bounds, true);
        ready = true;
        base.OnLoad(e);
    }

    protected override void WndProc(ref Message m)
    {
        const int DpiChanged = 0x02E0, DisplayChanged = 0x007E, SettingChanged = 0x001A, EndMove = 0x0232;
        if (ready && m.Msg == DpiChanged && m.LParam != IntPtr.Zero)
        {
            var r = m.LParam;
            var suggested = Rectangle.FromLTRB(Marshal.ReadInt32(r), Marshal.ReadInt32(r, 4),
                Marshal.ReadInt32(r, 8), Marshal.ReadInt32(r, 12));
            FitDisplay(Screen.FromRectangle(suggested).WorkingArea, (int)(m.WParam.ToInt64() & 0xffff), suggested, false);
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
        if (ready && !layingOut && (m.Msg == DisplayChanged || m.Msg == SettingChanged || m.Msg == EndMove)
            && IsHandleCreated && !IsDisposed && WindowState == FormWindowState.Normal)
        {
            var work = Screen.FromHandle(Handle).WorkingArea;
            // 等 DPI 屏幕间移动也可能改变可用高度，例如竖屏或任务栏在顶部。
            FitDisplay(work, WindowDpi(), Bounds, false);
        }
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing)
        {
            foreach (var font in scaled.Values) font.Dispose();
            scaled.Clear();
        }
    }
}

internal sealed partial class SetupWindow : SetupSurface
{
    private const int WindowWidth = 724;
    private const int WindowHeight = 480;
    private static readonly bool HighContrast = SystemInformation.HighContrast;
    private static readonly Color BackgroundColor = SetupColor(SystemColors.Window, 24, 30, 36);
    private static readonly Color Surface = SetupColor(SystemColors.Control, 32, 40, 48);
    private static readonly Color Border = SetupColor(SystemColors.WindowText, 59, 72, 84);
    private static readonly Color TextColor = SetupColor(SystemColors.WindowText, 232, 241, 246);
    private static readonly Color Muted = SetupColor(SystemColors.WindowText, 173, 190, 200);
    private static readonly Color Accent = SetupColor(SystemColors.Highlight, 166, 211, 237);
    private static readonly Color OnAccent = HighContrast ? SystemColors.HighlightText : BackgroundColor;
    private static readonly Color AccentHover = SetupColor(SystemColors.Highlight, 197, 229, 248);
    private static readonly Color ErrorColor = SetupColor(SystemColors.WindowText, 255, 155, 169);
    private static readonly Color RemoveColor = SetupColor(SystemColors.Highlight, 240, 167, 151);
    private static readonly Color RemoveHover = SetupColor(SystemColors.Highlight, 249, 192, 177);
    private static readonly Color ActiveSurface = SetupColor(SystemColors.Highlight, 53, 72, 86);
    private static readonly Color DisabledSurface = SetupColor(SystemColors.Control, 127, 146, 160);
    private static readonly Color ButtonHover = SetupColor(SystemColors.Control, 55, 68, 78);

    private static Color SetupColor(Color system, int red, int green, int blue)
    {
        return HighContrast ? system : Color.FromArgb(red, green, blue);
    }

    private bool chinese = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh";
    private readonly Label heading, description, pathLabel, status, agreementNote;
    private readonly TextBox path;
    private readonly Button browse, cancel, action, close;
    private readonly Panel progress, agreementPanel;
    private readonly Timer motion;
    private readonly ToolTip errorDetails = new ToolTip();
    private readonly Bitmap productLogo;
    private readonly string existingPath;
    private readonly string uninstallBackend;
    private readonly CheckBox deleteData;
    private readonly Button chineseLanguage, englishLanguage;
    private readonly CheckBox acceptAgreement;
    private readonly Button viewAgreement;
    private readonly string installedVersion;
    private readonly bool newerVersion;
    private bool installing, complete, installFailed;
    private string target;
    private string attemptedPath;

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hwnd, int message, IntPtr wparam, IntPtr lparam);

    internal SetupWindow(string uninstallPath = null, string backend = null, bool deleteAppData = false)
        : base(WindowWidth, WindowHeight)
    {
        SuspendLayout();
        uninstallBackend = backend;
        var product = SetupProgram.ProductName;
        Text = product + (backend == null ? T(" 安装", " Setup") : T(" 卸载", " Uninstall"));
        using (var stream = typeof(SetupWindow).Assembly.GetManifestResourceStream("Zeloc.Logo.png"))
        using (var source = Image.FromStream(stream))
            productLogo = new Bitmap(source);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font(SystemFonts.MessageBoxFont.FontFamily, Math.Max(10f, SystemFonts.MessageBoxFont.SizeInPoints));
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = BackgroundColor;
        ForeColor = TextColor;
        DoubleBuffered = true;
        ClientSize = new Size(WindowWidth, WindowHeight);

        var title = AddLabel(product, 74, 15, 327, 29, 14, TextColor, true);
        var version = AddLabel("v" + SetupProgram.AppVersion + "  ·  Windows x64", 75, 44, 240, 20, 9, Muted);
        close = AddButton("×", 661, 21, 33, 31, false);
        close.AccessibleName = T("关闭安装程序", "Close setup");
        close.Click += delegate { Close(); };
        MouseDown += DragWindow;
        title.MouseDown += DragWindow;
        version.MouseDown += DragWindow;

        heading = AddLabel("", 35, 101, 654, 46, 23, TextColor, true);
        description = AddLabel("", 36, 155, 652, 43, 10, Muted);
        description.AutoEllipsis = true;
        pathLabel = AddLabel(T("安装位置", "Install location"), 36, 207, 652, 24, 10, TextColor, true);
        path = new TextBox {
            Location = new Point(36, 240), Width = 530, BackColor = Surface, ForeColor = TextColor,
            BorderStyle = BorderStyle.FixedSingle, AccessibleName = pathLabel.Text
        };
        Controls.Add(path);
        browse = AddButton(T("浏览", "Browse"), 580, 236, 108, 35, false);
        browse.Click += SelectFolder;
        status = AddLabel("", 36, 373, 652, 40, 9, Muted);
        if (backend != null)
        {
            deleteData = new CheckBox {
                Bounds = new Rectangle(36, 220, 652, 31), ForeColor = TextColor,
                Text = T("同时删除配置、工作台和采集记录", "Also delete settings, workbenches, and records"),
                Checked = deleteAppData,
            };
            Controls.Add(deleteData);
        }
        progress = new Panel {
            Location = new Point(36, 242), Size = new Size(652, 8), Visible = false, BackColor = Surface,
            AccessibleName = T("安装进度", "Installation progress"), AccessibleRole = AccessibleRole.ProgressBar
        };
        progress.Paint += PaintProgress;
        motion = new Timer { Interval = 32 };
        motion.Tick += delegate { progress.Invalidate(); };
        Controls.Add(progress);
        cancel = AddButton(T("取消", "Cancel"), 426, 432, 110, 36, false);
        cancel.Click += delegate { Close(); };
        action = AddButton(T("安装", "Install"), 548, 432, 140, 36, true);
        if (backend == null)
        {
            chineseLanguage = AddButton("简体中文", 458, 21, 91, 31, false);
            englishLanguage = AddButton("English", 551, 21, 91, 31, false);
            chineseLanguage.Click += delegate { ChangeLanguage(true); };
            englishLanguage.Click += delegate { ChangeLanguage(false); };
            agreementPanel = new Panel {
                Bounds = new Rectangle(36, 295, 652, 66), BackColor = Surface,
            };
            Controls.Add(agreementPanel);
            acceptAgreement = new CheckBox {
                Bounds = new Rectangle(15, 7, 439, 29), ForeColor = TextColor,
            };
            agreementPanel.Controls.Add(acceptAgreement);
            acceptAgreement.CheckedChanged += delegate { UpdateInstallAction(); };
            agreementNote = AddLabel("", 34, 37, 416, 22, 9, Muted, false, agreementPanel);
            viewAgreement = AddButton("", 476, 16, 158, 34, false, agreementPanel);
            viewAgreement.Click += delegate { ShowAgreement(); };
            action.Click += InstallOrLaunch;
            AcceptButton = action;
        }
        else action.Click += Uninstall;
        CancelButton = cancel;
        FormClosing += delegate(object sender, FormClosingEventArgs args) { args.Cancel = installing; };

        if (backend != null)
        {
            target = uninstallPath;
            heading.Text = T("卸载应用", "Uninstall");
            description.Text = target;
            pathLabel.Visible = path.Visible = browse.Visible = false;
            status.Top = 280;
            action.Text = T("卸载", "Uninstall");
            action.BackColor = RemoveColor;
            action.FlatAppearance.BorderColor = action.BackColor;
            action.FlatAppearance.MouseOverBackColor = RemoveHover;
            cancel.Select();
            status.Text = UninstallNotice();
            deleteData.CheckedChanged += delegate { status.Text = UninstallNotice(); };
            ResumeLayout(false);
            PerformLayout();
            return;
        }

        existingPath = SetupProgram.InstalledPath(out installedVersion);
        bool update = !string.IsNullOrEmpty(existingPath);
        path.Text = update ? existingPath : Path.Combine(SetupProgram.PackageDirectory, product);
        path.ReadOnly = update;
        if (update)
        {
            path.Width = 652;
            browse.Visible = false;
        }
        Version installed, offered;
        newerVersion = update && Version.TryParse(installedVersion, out installed)
            && Version.TryParse(SetupProgram.AppVersion, out offered) && installed > offered;
        ApplyInstallLanguage();
        ResumeLayout(false);
        PerformLayout();
    }

    private string T(string zh, string en) { return chinese ? zh : en; }

    private void ChangeLanguage(bool useChinese)
    {
        if (installing || complete || chinese == useChinese) return;
        chinese = useChinese;
        ApplyInstallLanguage();
    }

    private static void SetLanguageButton(Button button, bool selected, string name)
    {
        button.BackColor = selected ? ActiveSurface : BackgroundColor;
        button.ForeColor = selected ? (HighContrast ? OnAccent : Accent) : Muted;
        button.FlatAppearance.BorderColor = selected ? Accent : Border;
        button.AccessibleName = name;
    }

    private void UpdateInstallAction()
    {
        action.Enabled = !installing && (complete || !newerVersion && acceptAgreement.Checked);
        action.BackColor = action.Enabled ? Accent : DisabledSurface;
        action.FlatAppearance.BorderColor = action.Enabled ? Accent : Border;
    }

    private void ApplyInstallLanguage()
    {
        bool update = !string.IsNullOrEmpty(existingPath);
        Text = SetupProgram.ProductName + T(" 安装", " Setup");
        SetLanguageButton(chineseLanguage, chinese, chinese ? "简体中文，已选择" : "简体中文");
        SetLanguageButton(englishLanguage, !chinese, chinese ? "English" : "English, selected");
        pathLabel.Text = path.AccessibleName = T("安装位置", "Install location");
        close.AccessibleName = T("关闭安装程序", "Close setup");
        progress.AccessibleName = T("安装进度", "Installation progress");
        browse.Text = T("浏览", "Browse");
        cancel.Text = T("取消", "Cancel");
#if LABDECK_BUNDLED_IVI
        acceptAgreement.Text = T("我同意 MPL 2.0 和 IVI 驱动许可", "I accept MPL 2.0 and the IVI driver license");
#else
        acceptAgreement.Text = T("我同意 MPL 2.0 许可", "I accept MPL 2.0");
#endif
        agreementNote.Text = "载流子 Zeloc  ·  zeloc-studio.com";
        viewAgreement.Text = T("查看许可", "View licenses");
        heading.Text = update ? T("更新应用", "Update") : T("安装应用", "Install");
        action.Text = update ? T("更新", "Update") : T("安装", "Install");
        description.Text = update
            ? T("原位置更新，保留工作台、配置和记录。", "Update in place and keep your workbenches, settings, and records.")
            : T(SetupProgram.ProductNameChinese, "Instrumentation & Measurement");
        status.ForeColor = Muted;
        status.Text = update ? T("已安装版本 ", "Installed version ") + installedVersion : "";
        errorDetails.SetToolTip(status, null);
        if (newerVersion) ShowError(T("此电脑已安装更新版本。", "A newer version is already installed."));
        else if (installFailed)
        {
            heading.Text = T("安装未完成", "Installation did not complete");
            description.Text = path.ReadOnly ? target : T("可以更改目录后重试。", "You can change the location and try again.");
            action.Text = T("重试", "Retry");
            ShowError(T("请检查安装位置后重试。", "Check the installation location and try again."));
        }
        UpdateInstallAction();
    }

    private void ShowAgreement()
    {
        using (var dialog = AgreementDialog()) dialog.ShowDialog(this);
    }

    internal SetupSurface AgreementDialog()
    {
        var dialog = new SetupSurface(656, 448) {
            Text = T("软件许可", "Software licenses"),
            StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            ClientSize = new Size(656, 448),
            Font = Font, Icon = Icon, BackColor = BackgroundColor, ForeColor = TextColor,
            ShowInTaskbar = false, MaximizeBox = false, MinimizeBox = false
        };
        var notice = new TextBox {
            Bounds = new Rectangle(20, 20, 616, 356), Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical,
            BackColor = Surface, ForeColor = TextColor, AccessibleName = dialog.Text,
        };
        var project = "Zeloc I&M Studio  ·  载流子 Zeloc  ·  https://zeloc-studio.com\r\n\r\n" +
            T("本项目自有代码采用 Mozilla Public License 2.0（MPL 2.0）。第三方组件和字体适用各自许可，详见「设置 → 关于」。仪器驱动请在「设置 → 驱动管理」查看。",
              "Our code is licensed under the Mozilla Public License 2.0 (MPL 2.0). See Settings → About for third-party licenses and Settings → Driver management for instrument drivers.") +
            "\r\n" + T("同版源码随安装包单独提供", "Matching source archive supplied alongside setup") +
            "  ·  Zeloc-IM-Studio_" + SetupProgram.AppVersion + "_source.zip\r\n\r\n" + SetupProgram.MplLicense();
        notice.Text = project;
        dialog.Controls.Add(notice);
#if LABDECK_BUNDLED_IVI
        if (SetupProgram.HasUsbLicense)
        {
            var driver = T("随附的 USBTMC 驱动适用以下独立许可。安装应用不会自动安装驱动。",
                "The bundled USBTMC driver has a separate license. Installing the app does not install the driver.") +
                "\r\n\r\n" + SetupProgram.UsbLicense();
            var appLicense = AddButton("MPL 2.0", 20, 394, 114, 34, false, dialog);
            var usbLicense = AddButton(T("IVI 驱动许可", "IVI driver license"), 146, 394, 180, 34, false, dialog);
            appLicense.Click += delegate { notice.Text = project; };
            usbLicense.Click += delegate { notice.Text = driver; };
        }
#endif
        var done = AddButton(T("返回", "Back"), 515, 394, 121, 34, false, dialog);
        done.DialogResult = DialogResult.Cancel;
        dialog.CancelButton = dialog.AcceptButton = done;
        dialog.ActiveControl = done;
        return dialog;
    }

    private string UninstallNotice()
    {
        return deleteData.Checked
            ? T("卸载时会永久删除配置和采集记录。", "Uninstalling will permanently delete settings and records.")
            : T("默认保留配置和采集记录。", "Settings and records are kept by default.");
    }

    private Label AddLabel(string text, int x, int y, int w, int h, int size, Color color, bool bold = false, Control container = null)
    {
        var label = new Label { Text = text, UseMnemonic = false, Bounds = new Rectangle(x, y, w, h), ForeColor = color, BackColor = Color.Transparent,
            Font = new Font(Font.FontFamily, size, bold ? FontStyle.Bold : FontStyle.Regular) };
        (container ?? this).Controls.Add(label);
        return label;
    }

    private Button AddButton(string text, int x, int y, int w, int h, bool primary, Control container = null, Button button = null)
    {
        if (button == null) button = new Button();
        button.Text = text;
        button.Bounds = new Rectangle(x, y, w, h);
        button.FlatStyle = FlatStyle.Flat;
        button.BackColor = primary ? Accent : Surface;
        button.ForeColor = primary ? OnAccent : TextColor;
        button.UseVisualStyleBackColor = false;
        button.FlatAppearance.BorderColor = primary ? Accent : Border;
        button.FlatAppearance.MouseOverBackColor = primary ? AccentHover : ButtonHover;
        (container ?? this).Controls.Add(button);
        return button;
    }

    private void DragWindow(object sender, MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        ReleaseCapture();
        SendMessage(Handle, 0x00A1, new IntPtr(2), IntPtr.Zero); // WM_NCLBUTTONDOWN, HTCAPTION
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        g.TranslateTransform(AutoScrollPosition.X, AutoScrollPosition.Y);
        g.ScaleTransform(Zoom, Zoom);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var logoWidth = Math.Min(32f, 29f * productLogo.Width / productLogo.Height);
        var logoHeight = logoWidth * productLogo.Height / productLogo.Width;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(productLogo, 34, 37 - logoHeight / 2, logoWidth, logoHeight);
        using (var trim = new Pen(Border))
        {
            g.DrawRectangle(trim, .5f, .5f, WindowWidth - 1, WindowHeight - 1);
            g.DrawLine(trim, 1, 73, WindowWidth - 1, 73);
            g.DrawLine(trim, 36, 416, 688, 416);
        }
    }

    private void SelectFolder(object sender, EventArgs args)
    {
        using (var folders = new FolderBrowserDialog())
        {
            folders.Description = T("选择应用的上级文件夹。", "Select the parent folder for the installation.");
            string parent = null;
            try { parent = Path.GetDirectoryName(path.Text); }
            catch (ArgumentException) { }
            if (!string.IsNullOrEmpty(parent) && Directory.Exists(parent)) folders.SelectedPath = parent;
            if (folders.ShowDialog(this) == DialogResult.OK)
                path.Text = Path.Combine(folders.SelectedPath, SetupProgram.ProductName);
        }
    }

    private void PaintProgress(object sender, PaintEventArgs args)
    {
        // An animated indicator is used while NSIS has no byte-level progress to report.
        int width = progress.ClientSize.Width;
        int bar = complete ? width : width / 4;
        double phase = (Environment.TickCount & int.MaxValue) % 1500 / 1500.0;
        int left = complete ? 0 : (int)((width + bar) * phase) - bar;
        using (var brush = new SolidBrush(Accent))
            args.Graphics.FillRectangle(brush, left, 0, bar, progress.ClientSize.Height);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (motion != null) motion.Dispose();
            errorDetails.Dispose();
            if (productLogo != null) productLogo.Dispose();
        }
        base.Dispose(disposing);
    }

    private string Destination()
    {
        var value = path.Text.Trim();
        if (!Path.IsPathRooted(value) || value.StartsWith(@"\\", StringComparison.Ordinal))
            throw new ArgumentException(T("请输入本地磁盘上的完整安装路径。", "Enter a full path on a local drive."));
        var absolute = Path.GetFullPath(value);
        if (absolute.Length <= Path.GetPathRoot(absolute).Length || absolute.Length > 215)
            throw new ArgumentException(T("请选择盘符下的文件夹，并缩短路径。", "Choose a folder below the drive root and keep its path shorter."));
        if (string.IsNullOrEmpty(existingPath) && !string.Equals(absolute, attemptedPath, StringComparison.OrdinalIgnoreCase)
            && Directory.Exists(absolute) && Array.Exists(Directory.GetFileSystemEntries(absolute), entry =>
                !string.Equals(entry, Path.Combine(absolute, "Data"), StringComparison.OrdinalIgnoreCase)
                || !Directory.Exists(Path.Combine(entry, "WebView2"))))
            throw new ArgumentException(T("请选择一个空文件夹，以免覆盖现有文件。", "Choose an empty folder to avoid overwriting existing files."));
        return absolute.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
    }

    private void ShowError(string text, string details = null)
    {
        status.ForeColor = ErrorColor;
        status.Text = text;
        errorDetails.SetToolTip(status, details);
    }

    private void ShowInstallError(Exception error)
    {
        var code = error.HResult & 0xffff;
        var details = error.Message;
        if (error is UnauthorizedAccessException)
            ShowError(T("Windows 拒绝写入。请检查目录权限，或选择其他可写目录。", "Windows denied write access. Check folder permissions or choose a writable location."), details);
        else if (error is IOException && (code == 39 || code == 112))
            ShowError(T("写入所在磁盘时空间不足。请释放空间或另选安装目录。", "A disk ran out of space while writing. Free space or choose another location."), details);
        else if (error is IOException && (code == 32 || code == 33))
            ShowError(T("安装文件正在被占用。关闭应用或相关程序后重试。", "An installation file is in use. Close the app or the other program, then retry."), details);
        else if (error is PathTooLongException)
            ShowError(T("安装路径过长。请选择层级更少的目录。", "The installation path is too long. Choose a location with fewer folders."), details);
        else
            ShowError(T("安装未完成。将鼠标移到此处可查看错误详情。", "Installation did not complete. Hover here for the error details."), details);
    }

    private async void InstallOrLaunch(object sender, EventArgs args)
    {
        if (complete)
        {
            Close();
            return;
        }
        if (installing || newerVersion || !acceptAgreement.Checked) return;

        try
        {
            target = Destination();
            if (SetupProgram.IsAppRunning(target))
            {
                ShowError(T("请先关闭正在运行的应用，再继续更新。", "Close the app before updating."));
                return;
            }
        }
        catch (Exception error) { ShowError(error.Message); return; }

        installing = true;
        installFailed = false;
        attemptedPath = target;
        close.Enabled = cancel.Enabled = false;
        UpdateInstallAction();
        chineseLanguage.Enabled = englishLanguage.Enabled = false;
        pathLabel.Visible = path.Visible = browse.Visible = agreementPanel.Visible = false;
        progress.Visible = true;
        SetDesignTop(status, 270);
        motion.Start();
        heading.Text = T("正在安装", "Installing");
        description.Text = target;
        status.ForeColor = Muted;
        errorDetails.SetToolTip(status, null);
        status.Text = T("正在准备离线安装文件…", "Preparing offline installation files…");
        try
        {
            await Task.Run(() => SetupProgram.Install(target, stage => BeginInvoke((Action)(() => {
                status.Text = stage == "runtime"
                    ? T("正在检查并准备 WebView2…", "Checking and preparing WebView2…")
                    : T("正在部署应用、模拟引擎和快捷方式…", "Installing the app, simulator, and shortcuts…");
            }))));
            complete = true;
            heading.Text = T("应用已就绪", "Ready to use");
            status.Text = T("从桌面或开始菜单打开应用。需要驱动时，请前往「设置 → 驱动管理」。",
                "Open the app from the desktop or Start menu. For drivers, go to Settings → Driver management.");
            cancel.Visible = false;
            action.Text = T("完成", "Finish");
            progress.Invalidate();
        }
        catch (Exception error)
        {
            installFailed = true;
            heading.Text = T("安装未完成", "Installation did not complete");
            ShowInstallError(error);
            action.Text = T("重试", "Retry");
            progress.Visible = false;
            description.Text = path.ReadOnly ? target : T("可以更改目录后重试。", "You can change the location and try again.");
            pathLabel.Visible = path.Visible = agreementPanel.Visible = true;
            browse.Visible = !path.ReadOnly;
            SetDesignTop(status, 373);
        }
        finally
        {
            motion.Stop();
            installing = false;
            close.Enabled = cancel.Enabled = true;
            chineseLanguage.Enabled = englishLanguage.Enabled = !complete;
            UpdateInstallAction();
        }
    }

    private async void Uninstall(object sender, EventArgs args)
    {
        if (complete) { Close(); return; }
        if (SetupProgram.IsAppRunning(target))
        {
            ShowError(T("请先关闭正在运行的应用，再继续卸载。", "Close the app before uninstalling."));
            return;
        }

        bool removeData = deleteData.Checked;
        installing = true;
        close.Enabled = cancel.Enabled = action.Enabled = false;
        deleteData.Visible = false;
        progress.Visible = true;
        motion.Start();
        heading.Text = T("正在卸载", "Uninstalling");
        status.ForeColor = Muted;
        errorDetails.SetToolTip(status, null);
        status.Text = T("正在删除程序和快捷方式…", "Removing the app and shortcuts…");
        try
        {
            await Task.Run(() => SetupProgram.Uninstall(uninstallBackend, target, removeData));
            complete = true;
            heading.Text = T("卸载完成", "Uninstall complete");
            status.Text = removeData ? T("已删除应用和应用数据。", "The app and its data have been removed.")
                : T("配置和采集记录已保留。", "Your settings and records were kept.");
            action.Text = T("完成", "Finish");
            action.BackColor = Accent;
            action.FlatAppearance.BorderColor = Accent;
            action.FlatAppearance.MouseOverBackColor = AccentHover;
            cancel.Visible = false;
            progress.Invalidate();
        }
        catch (Exception error)
        {
            heading.Text = T("卸载未完成", "Uninstall did not complete");
            ShowError(T("请检查文件是否被占用，或将鼠标移到此处查看详情。", "Check for files in use or hover here for details."), error.Message);
            action.Text = T("重试", "Retry");
            progress.Visible = false;
            deleteData.Visible = true;
        }
        finally
        {
            motion.Stop();
            installing = false;
            close.Enabled = cancel.Enabled = action.Enabled = true;
        }
    }
}
