/**
 * [INPUT]: 构建期生成的 OwnedFiles.cs 清单、用户安装目录与卸载注册表项。
 * [OUTPUT]: Uninstall 只清理本构建拥有的文件、快捷方式、登录项、更新暂存目录与卸载注册表，支持 /S 静默卸载。
 * [POS]: Windows x64 图形与静默卸载程序入口（Uninstall.exe）。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

static class Uninstall
{
    const string Key = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\MeloLyricsWindows";

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool MoveFileEx(string existingFileName, string newFileName, uint flags);

    static string Validate(string path)
    {
        string root = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
        string marker = Path.Combine(root, ".melolyrics-windows");
        if (!Path.IsPathRooted(path) || root.Length <= Path.GetPathRoot(path).Length ||
            (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0 ||
            !File.Exists(Path.Combine(root, "MeloLyrics.exe")) ||
            !File.Exists(marker) ||
            !String.Equals(File.ReadAllText(marker).Trim(), ResourceArchive.Version, StringComparison.OrdinalIgnoreCase))
            throw new IOException("请选择此版本的 MeloLyrics 目录。");
        return root;
    }

    static void DeleteWithRetry(string path)
    {
        for (int attempt = 0; attempt < 15; attempt++)
        {
            try { File.Delete(path); return; }
            catch (IOException) { if (attempt == 14) throw; System.Threading.Thread.Sleep(150); }
            catch (UnauthorizedAccessException) { if (attempt == 14) throw; System.Threading.Thread.Sleep(150); }
        }
    }

    internal static void RemoveFiles(string path)
    {
        string root = Validate(path);
        var ordered = OwnedFiles.Names
            .OrderBy(rel => rel == ".melolyrics-windows" ? 3 :
                            rel == "MeloLyrics.exe" ? 2 :
                            rel == "Uninstall.exe" ? 1 : 0);
        foreach (string rel in ordered)
        {
            string full = Path.GetFullPath(Path.Combine(root, rel));
            if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new IOException("文件清单无效。");
            if (!File.Exists(full)) continue;
            for (var dir = new DirectoryInfo(Path.GetDirectoryName(full));
                !String.Equals(dir.FullName, root, StringComparison.OrdinalIgnoreCase);
                dir = dir.Parent)
                if ((dir.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("安装目录中有链接目录，已停止清理。");
            DeleteWithRetry(full);
        }
        foreach (string rel in new[] { @"windows\fonts", @"windows\kit", "windows", "runtime", "src", "" })
        {
            string dir = Path.Combine(root, rel);
            if (Directory.Exists(dir) && (File.GetAttributes(dir) & FileAttributes.ReparsePoint) == 0 &&
                !Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
        }
    }

    static void Remove(string root)
    {
        string launcher = Path.Combine(root, "MeloLyrics.exe");
        using (var self = Process.GetCurrentProcess())
        foreach (var proc in Process.GetProcessesByName("MeloLyrics"))
        using (proc)
        {
            try
            {
                if (proc.SessionId != self.SessionId ||
                    !String.Equals(proc.MainModule.FileName, launcher, StringComparison.OrdinalIgnoreCase)) continue;
                Launcher.StopAndRestorePage();
                if (!proc.WaitForExit(14000)) throw new IOException("托盘程序还在退出，请稍后重试。");
            }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }
        var locations = ShortcutIntegration.Locations.Current();
        ShortcutIntegration.Restore(locations, launcher);
        ShortcutIntegration.Startup(false, locations, launcher);
        ShortcutIntegration.StartMenuShortcut(false, locations, launcher);
        RemoveFiles(root);
        using (var key = Registry.CurrentUser.OpenSubKey(Key))
        {
            if (key == null || !String.Equals(key.GetValue("InstallLocation") as string, root, StringComparison.OrdinalIgnoreCase)) return;
        }
        Registry.CurrentUser.DeleteSubKey(Key, false);
        try { Registry.CurrentUser.DeleteSubKeyTree(WindowsUpdater.SettingsRegistryPath, false); } catch { }
        try
        {
            string updateDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MeloLyrics-Windows", "update");
            if (Directory.Exists(updateDir)) Directory.Delete(updateDir, true);
        }
        catch { }
    }

    static void ScheduleSelfDelete(string helperPath)
    {
        try { MoveFileEx(helperPath, null, 0x4); } // MOVEFILE_DELAY_UNTIL_REBOOT fallback
        catch { }
        try
        {
            string cmd = Path.Combine(Environment.SystemDirectory, "cmd.exe");
            Process.Start(new ProcessStartInfo(cmd, "/c ping 127.0.0.1 -n 3 >nul & del /f /q " + Launcher.Quote(helperPath)) {
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                WorkingDirectory = Path.GetTempPath()
            });
        }
        catch { }
    }

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool silent = args.Any(a => a == "/S" || a == "--silent");
        try
        {
            if ((args.Length == 3 || args.Length == 4) && args[0] == "--finish")
            {
                string root = Validate(args[1]);
                using (var parent = TryProcess(Int32.Parse(args[2])))
                    if (parent != null && !parent.WaitForExit(6000)) return 2;
                try { Remove(root); }
                finally { ScheduleSelfDelete(Application.ExecutablePath); }
                if (!silent) MessageBox.Show("MeloLyrics 已卸载。", "MeloLyrics", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            if (args.Length > 1 || (args.Length == 1 && !silent)) return 2;
            string here = Validate(AppDomain.CurrentDomain.BaseDirectory);
            if (!silent && MessageBox.Show("卸载 MeloLyrics，移除它的登录项并恢复网易云播放页？", "卸载 MeloLyrics",
                MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return 0;
            string helper = Path.Combine(Path.GetTempPath(), "MeloLyrics-Uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(Application.ExecutablePath, helper);
            using (var self = Process.GetCurrentProcess())
            {
                string finishArgs = "--finish " + Launcher.Quote(here) + " " + self.Id + (silent ? " /S" : "");
                Process.Start(new ProcessStartInfo(helper, finishArgs) {
                    UseShellExecute = false,
                    WorkingDirectory = Path.GetTempPath()
                });
            }
            return 0;
        }
        catch (Exception error)
        {
            if (!silent) MessageBox.Show(error.Message, "卸载 MeloLyrics", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static Process TryProcess(int id)
    {
        try { return Process.GetProcessById(id); }
        catch (ArgumentException) { return null; }
    }
}
