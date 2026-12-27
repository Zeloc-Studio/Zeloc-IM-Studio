using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

internal sealed class UsbInterface
{
    internal string Name, Service;
    internal int Problem;
    internal bool MissingDriver { get { return Problem == 28; } } // CM_PROB_FAILED_INSTALL
}

internal static class UsbDevices
{
    private const uint PresentAllClasses = 0x02 | 0x04; // DIGCF_PRESENT | DIGCF_ALLCLASSES
    private const uint HasProblem = 0x400; // DN_HAS_PROBLEM
    private const uint StringType = 0x12, StringListType = 0x2012;
    private const int InsufficientBuffer = 122, NoMoreItems = 259, NotFound = 1168;

    [StructLayout(LayoutKind.Sequential)]
    private struct DeviceInfo
    {
        internal uint Size;
        internal Guid ClassGuid;
        internal uint DevInst;
        internal IntPtr Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey
    {
        internal Guid Format;
        internal uint Id;

        internal PropertyKey(Guid format, uint id)
        {
            Format = format;
            Id = id;
        }
    }

    // Windows SDK devpkey.h 中的 DEVPKEY_Device_*。
    private static readonly Guid Device = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0");
    private static readonly PropertyKey CompatibleIds = new PropertyKey(Device, 4);
    private static readonly PropertyKey Service = new PropertyKey(Device, 6);
    private static readonly PropertyKey FriendlyName = new PropertyKey(Device, 14);
    private static readonly PropertyKey Description = new PropertyKey(Device, 2);
    private static readonly PropertyKey BusDescription = new PropertyKey(
        new Guid("540b947e-8b40-45bc-a8a2-6a0b894cbda2"), 4);

    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern IntPtr SetupDiGetClassDevsW(
        IntPtr classGuid, string enumerator, IntPtr window, uint flags);

    [DllImport("setupapi.dll", ExactSpelling = true, SetLastError = true)]
    private static extern bool SetupDiEnumDeviceInfo(IntPtr set, uint index, ref DeviceInfo info);

    [DllImport("setupapi.dll", ExactSpelling = true, SetLastError = true)]
    private static extern bool SetupDiGetDevicePropertyW(IntPtr set, ref DeviceInfo info,
        ref PropertyKey key, out uint type, [Out] byte[] buffer, uint length, out uint size, uint flags);

    [DllImport("setupapi.dll", ExactSpelling = true)]
    private static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);

    [DllImport("cfgmgr32.dll", ExactSpelling = true)]
    private static extern uint CM_Get_DevNode_Status(
        out uint status, out uint problem, uint devInst, uint flags);

    [DllImport("newdev.dll", ExactSpelling = true, SetLastError = true)]
    private static extern bool DiInstallDevice(IntPtr window, IntPtr set, ref DeviceInfo info,
        IntPtr driverInfo, uint flags, out bool needReboot);

    private static string Read(IntPtr set, ref DeviceInfo info, PropertyKey key, uint expected = StringType)
    {
        byte[] buffer = new byte[512];
        uint type, size;
        while (!SetupDiGetDevicePropertyW(set, ref info, ref key, out type, buffer,
                                         (uint)buffer.Length, out size, 0))
        {
            int error = Marshal.GetLastWin32Error();
            if (error == NotFound) return null; // 未绑定时可能没有服务名或友好名。
            if (error != InsufficientBuffer || size <= buffer.Length || size > 1024 * 1024)
                throw new Win32Exception(error);
            buffer = new byte[size];
        }
        if (type != expected || size % 2 != 0 || size > buffer.Length)
            throw new InvalidOperationException("Unexpected USB device property format.");
        string value = Encoding.Unicode.GetString(buffer, 0, (int)size).TrimEnd('\0');
        if (expected == StringType) value = value.Replace('\r', ' ').Replace('\n', ' ').Trim();
        return value.Length == 0 ? null : value;
    }

    internal static string Protocol(string compatibleIds)
    {
        if (compatibleIds == null) return null;
        foreach (string id in compatibleIds.Split('\0'))
        {
            if (id.Equals(@"USB\Class_FE&SubClass_03&Prot_00", StringComparison.OrdinalIgnoreCase))
                return "USBTMC";
            if (id.Equals(@"USB\Class_FE&SubClass_03&Prot_01", StringComparison.OrdinalIgnoreCase))
                return "USB488";
        }
        return null;
    }

    internal static UsbInterface Describe(string name, string service, uint status, uint problem)
    {
        return new UsbInterface {
            Name = name,
            Service = service ?? String.Empty,
            // CM 仅在 DN_HAS_PROBLEM 置位时保证问题代码有效。
            Problem = (status & HasProblem) == 0 ? 0 : checked((int)problem)
        };
    }

    internal static List<UsbInterface> Present()
    {
        var result = new List<UsbInterface>();
        VisitPresent((set, info, device) => result.Add(device));
        return result;
    }

    // 仅由安装入口在驱动包已预存后调用。重新枚举，以免沿用过时的诊断结果。
    internal static bool InstallMissing()
    {
        bool needReboot = false;
        VisitPresent((set, info, device) =>
        {
            if (!device.MissingDriver) return;
            // 不指定驱动，交给 Windows 在驱动存储中选择最佳匹配。
            bool restart;
            if (!DiInstallDevice(IntPtr.Zero, set, ref info, IntPtr.Zero, 0, out restart))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            needReboot |= restart;
        });
        return needReboot;
    }

    private static void VisitPresent(Action<IntPtr, DeviceInfo, UsbInterface> visit)
    {
        // 按 USB 总线枚举设备节点，保留未装驱动的节点和复合设备的各个子接口。
        IntPtr set = SetupDiGetClassDevsW(IntPtr.Zero, "USB", IntPtr.Zero, PresentAllClasses);
        if (set == new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            var info = new DeviceInfo { Size = (uint)Marshal.SizeOf(typeof(DeviceInfo)) };
            for (uint index = 0; ; index++)
            {
                if (!SetupDiEnumDeviceInfo(set, index, ref info))
                {
                    int error = Marshal.GetLastWin32Error();
                    if (error == NoMoreItems) return;
                    throw new Win32Exception(error);
                }
                string protocol = Protocol(Read(set, ref info, CompatibleIds, StringListType));
                if (protocol == null) continue;
                string name = Read(set, ref info, FriendlyName) ?? Read(set, ref info, BusDescription)
                    ?? Read(set, ref info, Description) ?? protocol;
                string service = Read(set, ref info, Service);
                uint status, problem;
                uint code = CM_Get_DevNode_Status(out status, out problem, info.DevInst, 0);
                if (code != 0)
                    throw new InvalidOperationException("CM_Get_DevNode_Status: " + code);
                visit(set, info, Describe(name, service, status, problem));
            }
        }
        finally { SetupDiDestroyDeviceInfoList(set); }
    }
}
