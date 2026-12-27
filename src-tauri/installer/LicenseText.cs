using System;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

internal static partial class SetupProgram
{
    // 外层安装器只展示许可，驱动文件和安装代码仅随客户端内的专用助手交付。
    internal static bool HasUsbLicense
    {
        get { return Assembly.GetExecutingAssembly().GetManifestResourceInfo("Zeloc.Usb.EULA.rtf") != null; }
    }

    internal static string MplLicense()
    {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Zeloc.MPL.txt"))
        using (var reader = new StreamReader(stream))
            return reader.ReadToEnd().Replace("\r\n", "\n").Replace("\n", "\r\n");
    }

    // 始终使用嵌入资源。既不搜索用户可写目录，也不接收外部 INF 路径。
    internal static byte[] UsbFile(string file, string digest)
    {
        using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("Zeloc.Usb." + file))
        using (var buffer = new MemoryStream())
        using (var hash = SHA256.Create())
        {
            if (source == null) throw new FileNotFoundException(file);
            source.CopyTo(buffer);
            byte[] data = buffer.ToArray();
            string actual = BitConverter.ToString(hash.ComputeHash(data)).Replace("-", "");
            if (!String.Equals(actual, digest, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("SHA-256: " + file);
            return data;
        }
    }

    internal static string UsbLicense()
    {
        using (var text = new RichTextBox())
        using (var stream = new MemoryStream(UsbFile("EULA.rtf",
            "23c3d86b4339cb467a7b6634eefa4d190d0458774e04471b0424d0e73bc86de8")))
        {
            text.LoadFile(stream, RichTextBoxStreamType.RichText);
            return "IVI Foundation USBTMC · Copyright (c) IVI Foundation, Inc, 2010\r\n" +
                text.Text.Replace("\n", "\r\n");
        }
    }
}
