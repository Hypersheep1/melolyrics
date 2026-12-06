/**
 * [INPUT]: 依赖 Windows Shell 链接 COM 接口、当前用户的启动与开始菜单目录。
 * [OUTPUT]: 提供 ShortcutIntegration：登录自启开关、开始菜单入口、旧快捷方式的备份、迁移与还原。
 * [POS]: windows/ 的快捷方式层。Launcher、Setup 与 Uninstall 共用，只改当前用户的快捷方式。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class ShortcutIntegration
{
    const string StartupName = "MeloLyrics Watch.lnk";
    const string StartMenuName = "MeloLyrics.lnk";
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };

    public sealed class Locations
    {
        public string Desktop, CommonDesktop, Programs, CommonPrograms, Taskbar, Startup, StateFolder;

        public static Locations Current()
        {
            return new Locations {
                Desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                CommonDesktop = Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
                Programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                CommonPrograms = Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms),
                Taskbar = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
                Startup = Environment.GetFolderPath(Environment.SpecialFolder.Startup),
                StateFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "MeloLyrics-Windows")
            };
        }
    }

#pragma warning disable 649
    public sealed class Backup
    {
        public string Path, Target, Original, BeforeArgs, AfterArgs, AppliedHash, Source;
    }

    public sealed class State
    {
        public string Launcher;
        public List<Backup> Links = new List<Backup>();
    }
#pragma warning restore 649

    sealed class Shortcut : IDisposable
    {
        dynamic value;
        public Shortcut(object shell, string path) { value = ((dynamic)shell).CreateShortcut(path); }
        public string Target { get { return value.TargetPath ?? ""; } set { this.value.TargetPath = value; } }
        public string Arguments { get { return value.Arguments ?? ""; } set { this.value.Arguments = value; } }
        public string WorkingDirectory { set { this.value.WorkingDirectory = value; } }
        public string Description { set { this.value.Description = value; } }
        public string IconLocation { set { this.value.IconLocation = value; } }
        public void Save() { value.Save(); }
        public void Dispose() { if (value != null) Marshal.FinalReleaseComObject((object)value); value = null; }
    }

    static bool StartupArgs(string args) { return args == "--watch" || args == "--login-open"; }

    public static void MigrateLegacy(Locations locations)
    {
        if (!File.Exists(StatePath(locations))) return;
        var state = Read(locations);
        if (!String.IsNullOrEmpty(state.Launcher)) Restore(locations, state.Launcher);
    }

    public static bool IsStartupEnabled(Locations locations, string launcher)
    {
        string path = Path.Combine(locations.Startup, StartupName);
        if (!RegularLink(path)) return false;
        try
        {
            object shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            try
            {
                using (var link = new Shortcut(shell, path))
                    return Same(link.Target, launcher) && StartupArgs(link.Arguments);
            }
            finally { Marshal.FinalReleaseComObject(shell); }
        }
        catch { return false; }
    }

    public static string Startup(bool enable, Locations locations, string launcher)
    {
        return UseShell(shell => {
            string path = Path.Combine(locations.Startup, StartupName);
            if (!enable && !File.Exists(path)) return "登录启动已关闭。";
            Directory.CreateDirectory(locations.Startup);
            using (var link = new Shortcut(shell, path))
            {
                bool ours = Same(link.Target, launcher) && StartupArgs(link.Arguments);
                bool otherMelo = String.Equals(Path.GetFileName(link.Target), "MeloLyrics.exe", StringComparison.OrdinalIgnoreCase) &&
                    StartupArgs(link.Arguments);
                if (File.Exists(path) && !ours)
                {
                    if (!enable) return "当前目录没有登录启动项。";
                    if (!otherMelo)
                        throw new IOException("登录文件夹中已有同名但指向其他程序的入口：" + path);
                }
                if (enable)
                {
                    link.Target = launcher;
                    link.Arguments = "--watch";
                    link.WorkingDirectory = Path.GetDirectoryName(launcher);
                    link.Description = "登录 Windows 后等待网易云启动";
                    link.IconLocation = launcher + ",0";
                    link.Save();
                }
                else if (ours) File.Delete(path);
            }
            Notify(path);
            return enable ? "已启用登录启动。" : "登录启动已关闭。";
        });
    }

    public static void StartMenuShortcut(bool enable, Locations locations, string launcher)
    {
        UseShell(shell => {
            if (String.IsNullOrEmpty(locations.Programs)) return "";
            string path = Path.Combine(locations.Programs, StartMenuName);
            if (!enable)
            {
                if (RegularLink(path))
                {
                    using (var link = new Shortcut(shell, path))
                    {
                        if (Same(link.Target, launcher))
                        {
                            File.Delete(path);
                            Notify(path);
                        }
                    }
                }
                return "";
            }
            Directory.CreateDirectory(locations.Programs);
            using (var link = new Shortcut(shell, path))
            {
                link.Target = launcher;
                link.Arguments = "";
                link.WorkingDirectory = Path.GetDirectoryName(launcher);
                link.Description = "MeloLyrics Windows";
                link.IconLocation = launcher + ",0";
                link.Save();
            }
            Notify(path);
            return "";
        });
    }

    public static void RemoveLegacyStartMenuLinks(Locations locations, string previousRoot)
    {
        if (String.IsNullOrEmpty(previousRoot) || String.IsNullOrEmpty(locations.Programs)) return;
        UseShell(shell => {
            string previousExe = Path.Combine(previousRoot, "MeloLyrics.exe");
            foreach (string label in new[] { "MeloLyrics Windows", "网易云音乐（MeloLyrics）", "MeloLyrics" })
            {
                string path = Path.Combine(locations.Programs, label + ".lnk");
                if (!RegularLink(path)) continue;
                using (var link = new Shortcut(shell, path))
                {
                    if (Same(link.Target, previousExe))
                    {
                        File.Delete(path);
                        Notify(path);
                    }
                }
            }
            return "";
        });
    }

    public static string Restore(Locations locations, string launcher)
    {
        return UseShell(shell => {
            var state = Read(locations);
            if (!Same(state.Launcher, launcher)) return "当前目录没有启用原版图标接入。";
            int failed = 0, restored = 0;
            foreach (var record in state.Links.ToArray())
            {
                try
                {
                    if (Allowed(record.Path, locations) && RegularLink(record.Path))
                    {
                        bool unchanged = record.AppliedHash != null && Hash(record.Path) == record.AppliedHash;
                        using (var link = new Shortcut(shell, record.Path))
                        {
                            if (Same(link.Target, record.Target) && link.Arguments == record.AfterArgs)
                            {
                                if (unchanged && record.Original != null)
                                    AtomicWrite(record.Path, Convert.FromBase64String(record.Original));
                                else if (unchanged && record.Source != null && OfficialSource(record.Source, locations))
                                {
                                    // Windows Start pins retain the per-user link path after uninstall.
                                    using (var original = new Shortcut(shell, record.Source))
                                    {
                                        if (Same(original.Target, record.Target)) AtomicWrite(record.Path, File.ReadAllBytes(record.Source));
                                        else { link.Arguments = record.BeforeArgs; link.Save(); }
                                    }
                                }
                                else
                                {
                                    link.Arguments = record.BeforeArgs;
                                    link.Save();
                                }
                                Notify(record.Path);
                                restored++;
                            }
                        }
                    }
                    if (Allowed(record.Path, locations) && !File.Exists(record.Path))
                    {
                        byte[] original = record.Original == null ? null : Convert.FromBase64String(record.Original);
                        if (original == null && OfficialSource(record.Source, locations))
                        {
                            using (var source = new Shortcut(shell, record.Source))
                                if (Same(source.Target, record.Target)) original = File.ReadAllBytes(record.Source);
                        }
                        if (original != null)
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(record.Path));
                            AtomicWrite(record.Path, original); Notify(record.Path); restored++;
                        }
                    }
                    state.Links.Remove(record);
                }
                catch (IOException) { failed++; }
                catch (UnauthorizedAccessException) { failed++; }
                catch (COMException) { failed++; }
            }
            string startup = Path.Combine(locations.Startup, StartupName);
            if (RegularLink(startup))
            using (var link = new Shortcut(shell, startup))
            {
                if (Same(link.Target, state.Launcher) && StartupArgs(link.Arguments))
                {
                    File.Delete(startup);
                    Notify(startup);
                }
            }
            if (failed == 0)
            {
                File.Delete(StatePath(locations));
                return "已恢复 " + restored + " 个原版快捷方式。";
            }
            Save(locations, state);
            throw new IOException("还有 " + failed + " 个快捷方式未能恢复，请重试。");
        });
    }

    static bool OfficialSource(string path, Locations locations)
    {
        return RegularLink(path) && new[] { locations.CommonPrograms, locations.CommonDesktop }
            .Any(root => !String.IsNullOrEmpty(root) && Path.GetFullPath(path).StartsWith(Prefix(root), StringComparison.OrdinalIgnoreCase));
    }

    static string UseShell(Func<object, string> run)
    {
        using (var mutex = new Mutex(false, @"Local\MeloLyrics.Windows.Shortcuts"))
        {
            try
            {
                if (!mutex.WaitOne(2000)) throw new IOException("快捷方式状态正在更新，请稍后重试。");
            }
            catch (AbandonedMutexException) { }
            try
            {
                object shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                try { return run(shell); }
                finally { Marshal.FinalReleaseComObject(shell); }
            }
            finally { mutex.ReleaseMutex(); }
        }
    }

    static bool Allowed(string path, Locations locations)
    {
        return !String.IsNullOrEmpty(path) && Path.IsPathRooted(path) &&
            new[] { locations.Desktop, locations.Programs, locations.Taskbar }.Any(root => !String.IsNullOrEmpty(root) &&
                Path.GetFullPath(path).StartsWith(Prefix(root), StringComparison.OrdinalIgnoreCase)) &&
            String.Equals(Path.GetExtension(path), ".lnk", StringComparison.OrdinalIgnoreCase);
    }

    static bool RegularLink(string path)
    {
        return File.Exists(path) && String.Equals(Path.GetExtension(path), ".lnk", StringComparison.OrdinalIgnoreCase) &&
            (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0;
    }

    static string Prefix(string root)
    {
        return Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
    }

    static bool Same(string a, string b)
    {
        return !String.IsNullOrEmpty(a) && !String.IsNullOrEmpty(b) && String.Equals(
            a.TrimEnd(Path.DirectorySeparatorChar), b.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase);
    }

    static string StatePath(Locations locations) { return Path.Combine(locations.StateFolder, "shortcuts.json"); }

    static State Read(Locations locations)
    {
        string file = StatePath(locations);
        return File.Exists(file) ? Json.Deserialize<State>(File.ReadAllText(file, Encoding.UTF8)) : new State();
    }

    static void Save(Locations locations, State state)
    {
        Directory.CreateDirectory(locations.StateFolder);
        AtomicWrite(StatePath(locations), Encoding.UTF8.GetBytes(Json.Serialize(state)));
    }

    static void AtomicWrite(string file, byte[] bytes)
    {
        string temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temp, bytes);
            if (File.Exists(file)) File.Replace(temp, file, null);
            else File.Move(temp, file);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    static string Hash(string file)
    {
        using (var hash = SHA256.Create())
        using (var stream = File.OpenRead(file))
            return Convert.ToBase64String(hash.ComputeHash(stream));
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern void SHChangeNotify(uint evt, uint flags, string item, IntPtr unused);

    static void Notify(string path) { SHChangeNotify(0x00002000, 0x0005, path, IntPtr.Zero); }
}
