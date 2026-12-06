/**
 * [INPUT]: Windows 进程列表、注册表安装路径、IP Helper TCP 监听表与 WinVerifyTrust 数字签名校验接口。
 * [OUTPUT]: PlayerDiscovery 提供已签名官方网易云查找、活跃进程枚举、本机回环调试端口校验与安全进程属性读取。
 * [POS]: 从 Launcher.cs 拆分出的进程发现与端口校验层，供 Launcher、NativeBridge 与 PlayerCorners 共用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Microsoft.Win32;

static class PlayerDiscovery
{
    [StructLayout(LayoutKind.Sequential)]
    struct MibTcpRowOwnerPid
    {
        public uint State;
        public uint LocalAddr;
        public uint LocalPort;
        public uint RemoteAddr;
        public uint RemotePort;
        public uint OwningPid;
    }

    [DllImport("iphlpapi.dll", SetLastError = true)]
    static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool order, int ipVersion, int tableClass, uint reserved);

    static readonly Dictionary<string, Tuple<long, DateTime, bool>> Signatures =
        new Dictionary<string, Tuple<long, DateTime, bool>>(StringComparer.OrdinalIgnoreCase);

    static List<Tuple<int, int>> AllLoopbackListeners()
    {
        var result = new List<Tuple<int, int>>();
        int size = 0;
        const int AF_INET = 2;
        const int TCP_TABLE_OWNER_PID_LISTENER = 3;
        GetExtendedTcpTable(IntPtr.Zero, ref size, false, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0);
        if (size <= 4) return result;
        IntPtr buffer = Marshal.AllocHGlobal(size);
        try
        {
            if (GetExtendedTcpTable(buffer, ref size, false, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0) != 0) return result;
            int count = Marshal.ReadInt32(buffer);
            int rowSize = Marshal.SizeOf(typeof(MibTcpRowOwnerPid));
            IntPtr cursor = IntPtr.Add(buffer, 4);
            for (int i = 0; i < count; i++)
            {
                var row = (MibTcpRowOwnerPid)Marshal.PtrToStructure(cursor, typeof(MibTcpRowOwnerPid));
                cursor = IntPtr.Add(cursor, rowSize);
                if (row.LocalAddr != 0x0100007Fu) continue;
                int port = (int)(((row.LocalPort & 0xFFu) << 8) | ((row.LocalPort >> 8) & 0xFFu));
                if (port >= 1024 && port <= 65535) result.Add(Tuple.Create(port, (int)row.OwningPid));
            }
        }
        finally { Marshal.FreeHGlobal(buffer); }
        return result;
    }

    internal static int FindOwnerPidForLoopbackPort(int port, IEnumerable<int> expectedPids)
    {
        var expected = new HashSet<int>(expectedPids);
        var matches = AllLoopbackListeners().Where(entry => entry.Item1 == port).ToList();
        if (matches.Count != 1) return 0;
        return expected.Contains(matches[0].Item2) ? matches[0].Item2 : 0;
    }

    static bool IsDevToolsPort(int port)
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/json/version");
            req.Proxy = null;
            req.Timeout = 400;
            req.ReadWriteTimeout = 400;
            req.KeepAlive = false;
            req.AllowAutoRedirect = false;
            using (var res = (HttpWebResponse)req.GetResponse())
            {
                if (res.StatusCode != HttpStatusCode.OK) return false;
                using (var reader = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                {
                    string body = reader.ReadToEnd();
                    return body.Contains("Browser") || body.Contains("webSocketDebuggerUrl");
                }
            }
        }
        catch { return false; }
    }

    internal static int FindExistingDebugPort(List<Process> active, int preferredPort)
    {
        var pids = new HashSet<int>(active.Select(p => p.Id));
        var candidates = AllLoopbackListeners().Where(e => pids.Contains(e.Item2)).Select(e => e.Item1).Distinct().ToList();
        if (candidates.Count == 0) return 0;
        if (preferredPort > 0 && candidates.Contains(preferredPort) && IsDevToolsPort(preferredPort)) return preferredPort;
        if (candidates.Contains(Launcher.LegacyPort) && IsDevToolsPort(Launcher.LegacyPort)) return Launcher.LegacyPort;
        foreach (int port in candidates)
            if (port != preferredPort && port != Launcher.LegacyPort && IsDevToolsPort(port)) return port;
        return 0;
    }

    internal static bool TryGetMainModulePath(Process process, out string path)
    {
        path = null;
        if (process == null) return false;
        try { path = process.MainModule.FileName; return !String.IsNullOrEmpty(path); }
        catch (InvalidOperationException) { return false; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    internal static bool TryGetStartTimeUtc(Process process, out DateTime startTimeUtc)
    {
        startTimeUtc = DateTime.MaxValue;
        if (process == null) return false;
        try { startTimeUtc = process.StartTime.ToUniversalTime(); return true; }
        catch (InvalidOperationException) { return false; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    internal static bool TryGetHasExited(Process process)
    {
        if (process == null) return true;
        try { return process.HasExited; }
        catch (InvalidOperationException) { return true; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    internal static IntPtr TryGetMainWindowHandle(Process process)
    {
        if (process == null) return IntPtr.Zero;
        try { return process.HasExited ? IntPtr.Zero : process.MainWindowHandle; }
        catch (InvalidOperationException) { return IntPtr.Zero; }
        catch (System.ComponentModel.Win32Exception) { return IntPtr.Zero; }
    }

    static Version PlayerVersion(string file)
    {
        var version = FileVersionInfo.GetVersionInfo(file);
        return new Version(version.FileMajorPart, version.FileMinorPart, version.FileBuildPart, version.FilePrivatePart);
    }

    internal static string PlayerVersionText(string file)
    {
        try
        {
            var info = FileVersionInfo.GetVersionInfo(file);
            return !String.IsNullOrWhiteSpace(info.FileVersion) ? info.FileVersion.Trim() : PlayerVersion(file).ToString();
        }
        catch { return "未知"; }
    }

    internal static List<Process> ActivePlayers(out bool elevatedFound)
    {
        elevatedFound = false;
        var found = new List<Process>();
        int session;
        using (var self = Process.GetCurrentProcess()) session = self.SessionId;
        foreach (var process in Process.GetProcessesByName("cloudmusic"))
        {
            try
            {
                if (process.SessionId != session) { process.Dispose(); continue; }
                string path = process.MainModule.FileName;
                if (IsSignedNetEase(path))
                {
                    found.Add(process);
                    continue;
                }
            }
            catch (System.ComponentModel.Win32Exception) { elevatedFound = true; }
            catch (InvalidOperationException) { }
            process.Dispose();
        }
        return found;
    }

    internal static bool IsSignedNetEase(string path)
    {
        if (String.IsNullOrEmpty(path) || !Path.IsPathRooted(path) ||
            !String.Equals(Path.GetFileName(path), "cloudmusic.exe", StringComparison.OrdinalIgnoreCase)) return false;
        var file = new FileInfo(path);
        if (!file.Exists) return false;
        Tuple<long, DateTime, bool> previous;
        lock (Signatures)
        {
            if (Signatures.TryGetValue(file.FullName, out previous) &&
                previous.Item1 == file.Length && previous.Item2 == file.LastWriteTimeUtc) return previous.Item3;
        }
        bool result = HasNetEaseSignature(file.FullName);
        lock (Signatures)
            Signatures[file.FullName] = Tuple.Create(file.Length, file.LastWriteTimeUtc, result);
        return result;
    }

    internal static string FindPlayer()
    {
        bool elevated;
        var active = ActivePlayers(out elevated);
        try
        {
            Process earliest = null;
            DateTime earliestTime = DateTime.MaxValue;
            foreach (var p in active)
            {
                DateTime started;
                if (TryGetStartTimeUtc(p, out started) && started < earliestTime)
                {
                    earliestTime = started;
                    earliest = p;
                }
            }
            string activePath;
            if (earliest != null && TryGetMainModulePath(earliest, out activePath)) return activePath;
        }
        finally { active.ForEach(process => process.Dispose()); }

        var candidates = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var hive in new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
        foreach (var view in new[] { RegistryView.Registry32, RegistryView.Registry64 })
        {
            using (var baseKey = RegistryKey.OpenBaseKey(hive, view))
            {
                foreach (var key in new[] { @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall" })
                using (var uninstall = baseKey.OpenSubKey(key))
                {
                    if (uninstall == null) continue;
                    foreach (var name in uninstall.GetSubKeyNames())
                    using (var entry = uninstall.OpenSubKey(name))
                    {
                        if (entry == null) continue;
                        var label = entry.GetValue("DisplayName") as string ?? "";
                        if (!label.Contains("网易云音乐") && !label.StartsWith("NetEase Cloud Music", StringComparison.OrdinalIgnoreCase)) continue;
                        var icon = (entry.GetValue("DisplayIcon") as string ?? "").Trim();
                        var exeEnd = icon.LastIndexOf(".exe", StringComparison.OrdinalIgnoreCase);
                        if (exeEnd >= 0) AddPlayer(candidates, icon.Substring(0, exeEnd + 4).Trim('"'));
                        var location = entry.GetValue("InstallLocation") as string;
                        if (!String.IsNullOrWhiteSpace(location)) AddPlayer(candidates, Path.Combine(location.Trim('"'), "cloudmusic.exe"));
                    }
                }
                using (var appPath = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\cloudmusic.exe"))
                {
                    var val = appPath == null ? null : appPath.GetValue("") as string;
                    if (!String.IsNullOrWhiteSpace(val)) AddPlayer(candidates, val.Trim('"'));
                }
                using (var netease = baseKey.OpenSubKey(@"SOFTWARE\NetEase\CloudMusic"))
                {
                    var dir = netease == null ? null : (netease.GetValue("install_dir") as string ?? netease.GetValue("InstallPath") as string);
                    if (!String.IsNullOrWhiteSpace(dir)) AddPlayer(candidates, Path.Combine(dir.Trim('"'), "cloudmusic.exe"));
                }
            }
        }
        foreach (var folder in new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86,
                                       Environment.SpecialFolder.LocalApplicationData })
            AddPlayer(candidates, Path.Combine(Environment.GetFolderPath(folder), "NetEase", "CloudMusic", "cloudmusic.exe"));
        foreach (var drive in DriveInfo.GetDrives().Where(drive => drive.DriveType == DriveType.Fixed && drive.IsReady))
        foreach (var folder in new[] { "Program Files", "Program Files (x86)" })
            AddPlayer(candidates, Path.Combine(drive.RootDirectory.FullName, folder, "NetEase", "CloudMusic", "cloudmusic.exe"));
        string selected = SelectInstalledPlayer(candidates);
        if (selected != null) return selected;
        throw new InvalidOperationException("找不到具有有效网易签名的 Windows 网易云音乐。请安装官方桌面版。");
    }

    internal static string SelectInstalledPlayer(IEnumerable<string> candidates)
    {
        return candidates.Where(IsSignedNetEase).OrderByDescending(PlayerVersion)
            .ThenBy(candidate => candidate, StringComparer.OrdinalIgnoreCase).FirstOrDefault();
    }

    static void AddPlayer(HashSet<string> candidates, string path)
    {
        if (String.IsNullOrWhiteSpace(path)) return;
        path = Environment.ExpandEnvironmentVariables(path);
        if (Path.IsPathRooted(path) && Path.GetFileName(path).Equals("cloudmusic.exe", StringComparison.OrdinalIgnoreCase) &&
            File.Exists(path)) candidates.Add(Path.GetFullPath(path));
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WinTrustFile
    {
        public uint Size;
        [MarshalAs(UnmanagedType.LPWStr)] public string Path;
        public IntPtr Handle, KnownSubject;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct WinTrustData
    {
        public uint Size;
        public IntPtr PolicyCallback, SipClient;
        public uint UiChoice, RevocationChecks, UnionChoice;
        public IntPtr File;
        public uint StateAction;
        public IntPtr StateData, UrlReference;
        public uint ProviderFlags, UiContext;
        public IntPtr SignatureSettings;
    }

    [DllImport("wintrust.dll", ExactSpelling = true)]
    static extern int WinVerifyTrust(IntPtr window, ref Guid action, ref WinTrustData data);

    static bool HasNetEaseSignature(string path)
    {
        var action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
        var file = new WinTrustFile { Size = (uint)Marshal.SizeOf(typeof(WinTrustFile)), Path = path };
        IntPtr filePointer = Marshal.AllocHGlobal((int)file.Size);
        Marshal.StructureToPtr(file, filePointer, false);
        var data = new WinTrustData {
            Size = (uint)Marshal.SizeOf(typeof(WinTrustData)),
            UiChoice = 2,
            UnionChoice = 1,
            File = filePointer,
            StateAction = 1,
            ProviderFlags = 0x1000
        };
        try
        {
            if (WinVerifyTrust(new IntPtr(-1), ref action, ref data) != 0) return false;
            using (var cert = new X509Certificate2(X509Certificate.CreateFromSignedFile(path)))
            {
                string simple = cert.GetNameInfo(X509NameType.SimpleName, false) ?? "";
                return simple.IndexOf("NetEase", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    simple.Contains("网易");
            }
        }
        catch (CryptographicException) { return false; }
        finally
        {
            data.StateAction = 2;
            WinVerifyTrust(new IntPtr(-1), ref action, ref data);
            Marshal.DestroyStructure(filePointer, typeof(WinTrustFile));
            Marshal.FreeHGlobal(filePointer);
        }
    }
}
