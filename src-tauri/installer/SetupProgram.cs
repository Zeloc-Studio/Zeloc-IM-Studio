using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static partial class SetupProgram
{
    internal const string ProductName = "Zeloc I&M Studio";
    internal const string ProductNameChinese = "载流子 仪器与测量 工作台";
    private const string UninstallRoot = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\";
    internal static readonly string AppVersion = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    internal static readonly string PackageDirectory = AppDomain.CurrentDomain.BaseDirectory;

#if LABDECK_UNINSTALL
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();
#endif

    [STAThread]
    private static void Main(string[] args)
    {
#if LABDECK_USBTMC
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var owner = new SetupWindow())
        using (var dialog = owner.UsbTmcDialog())
        {
            dialog.StartPosition = FormStartPosition.CenterScreen;
            dialog.ShowInTaskbar = true;
            Application.Run(dialog);
        }
#else
        bool acquired;
        using (var mutex = new Mutex(true, @"Local\LabDeck.BrandSetup", out acquired))
        {
            if (!acquired) return;
#if LABDECK_UNINSTALL
            // 卸载 UI 独立编译，不复用带提权声明的安装清单。
            try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); }
            catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
#endif
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
#if LABDECK_UNINSTALL
            if (args.Length != 3) return;
            Application.Run(new SetupWindow(args[0], args[1], args[2] == "1"));
#else
            Application.Run(new SetupWindow());
#endif
        }
#endif
    }

    internal static string InstalledPath(out string version)
    {
        var path = RegisteredPath(ProductName, out version);
        return path.Length > 0 ? path : RegisteredPath("LabDeck", out version);
    }

    private static string RegisteredPath(string product, out string version)
    {
        using (var key = Registry.CurrentUser.OpenSubKey(UninstallRoot + product))
        {
            version = key == null ? "" : Convert.ToString(key.GetValue("DisplayVersion", ""));
            return key == null ? "" : Convert.ToString(key.GetValue("InstallLocation", "")).Trim('"');
        }
    }

    internal static bool IsAppRunning(string destination)
    {
        foreach (var process in Process.GetProcessesByName("labdeck"))
        {
            using (process)
            {
                try
                {
                    if (string.Equals(process.MainModule.FileName, Path.Combine(destination, "labdeck.exe"),
                        StringComparison.OrdinalIgnoreCase)) return true;
                }
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { return true; }
            }
        }
        return false;
    }

    private static string CreatePrivateStagingDirectory(string root)
    {
        var temporary = Path.Combine(root, ".labdeck-setup-" + Guid.NewGuid().ToString("N"));
        // The elevated installer stages executable code under a user-selected folder.
        var administrators = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
        var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(true, false);
        security.SetOwner(administrators);
        foreach (var account in new[] { administrators, system })
            security.AddAccessRule(new FileSystemAccessRule(account, FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
        Directory.CreateDirectory(temporary, security);
        return temporary;
    }

    private static string ExtractPayload(string root)
    {
        var temporary = CreatePrivateStagingDirectory(root);
        try
        {
            using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("LabDeck.Payload"))
            using (var file = new FileStream(Path.Combine(temporary, "LabDeckPayload.exe"), FileMode.CreateNew, FileAccess.Write, FileShare.None))
                source.CopyTo(file);
            return temporary;
        }
        catch
        {
            CleanTemporaryDirectory(temporary);
            throw;
        }
    }

    private static void CleanTemporaryDirectory(string temporary)
    {
        try { Directory.Delete(temporary, true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static string StageInstaller(string destination)
    {
        var package = PackageDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        if (string.Equals(package, destination, StringComparison.OrdinalIgnoreCase))
            return ExtractPayload(destination);

        try { return ExtractPayload(PackageDirectory); }
        catch (UnauthorizedAccessException) { }
        catch (IOException) { }
        // A read-only download folder or a full source drive must not block a writable target.
        return ExtractPayload(destination);
    }

    internal static void Install(string destination, Action<string> onStage)
    {
        Directory.CreateDirectory(destination);
        var probe = Path.Combine(destination, ".labdeck-write-" + Guid.NewGuid().ToString("N"));
        using (var file = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose))
            file.WriteByte(0);

        var temporary = StageInstaller(destination);
        try
        {
            var payload = Path.Combine(temporary, "LabDeckPayload.exe");
            onStage("runtime");
            var start = new ProcessStartInfo(payload, "/S /D=" + destination);
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.WorkingDirectory = temporary;
            // Keep runtime extraction and the status marker in this install's private directory.
            start.EnvironmentVariables["TMP"] = temporary;
            start.EnvironmentVariables["TEMP"] = temporary;
            start.EnvironmentVariables["LABDECK_SETUP_STAGE"] = Path.Combine(temporary, "stage");
            using (File.Open(payload, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (var process = Process.Start(start))
            {
                bool deploying = false;
                while (!process.WaitForExit(200))
                {
                    if (!deploying && File.Exists(start.EnvironmentVariables["LABDECK_SETUP_STAGE"]))
                    {
                        deploying = true;
                        onStage("files");
                    }
                }
                if (process.ExitCode != 0)
                    throw new InvalidOperationException("NSIS · " + process.ExitCode);
            }

            string version;
            var registered = RegisteredPath(ProductName, out version);
            if (version != AppVersion || !string.Equals(registered, destination, StringComparison.OrdinalIgnoreCase)
                || !File.Exists(Path.Combine(destination, "labdeck.exe"))
                || !File.Exists(Path.Combine(destination, "labdeck-engine.exe"))
                || !File.Exists(Path.Combine(destination, "uninstall.exe")))
                throw new InvalidOperationException("NSIS · registration");
        }
        finally
        {
            CleanTemporaryDirectory(temporary);
        }
    }

    internal static void Uninstall(string backend, string destination, bool deleteData)
    {
        // Running the staged copy in place lets NSIS remove the installed uninstaller.
        var start = new ProcessStartInfo(backend, "/S " + (deleteData ? "/DELETEAPPDATA " : "") + "_?=" + destination)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(backend),
        };
        using (var process = Process.Start(start))
        {
            process.WaitForExit();
            if (process.ExitCode != 0)
                throw new InvalidOperationException("NSIS · " + process.ExitCode);
        }
        string version;
        if (File.Exists(Path.Combine(destination, "labdeck.exe"))
            || File.Exists(Path.Combine(destination, "labdeck-engine.exe"))
            || string.Equals(RegisteredPath(ProductName, out version), destination, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("NSIS · cleanup");
        if (deleteData && Directory.Exists(Path.Combine(destination, "Data", "WebView2")))
            throw new InvalidOperationException("NSIS · Data\\WebView2");
    }
}
