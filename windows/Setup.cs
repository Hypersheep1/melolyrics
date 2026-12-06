/**
 * [INPUT]: 内嵌资源 payload.zip、当前用户卸载注册表与命令行模式（交互安装、/upgrade 静默升级、/verify 隔离校验）。
 * [OUTPUT]: Setup 执行按目录安全校验的离线安装与静默升级，升级时保留开机自启设置与用户自备字体，并写入卸载项与开始菜单入口。
 * [POS]: Windows x64 安装程序入口（MeloLyrics-x64-Setup.exe），亦由 WindowsUpdater 静默调用完成自动更新。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Setup
{
    const string Name = "MeloLyrics Windows";
    const string Folder = "MeloLyrics-Windows";
    const string Marker = ".melolyrics-windows";
    const string RegistryPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\MeloLyricsWindows";
    const string MutexName = @"Local\MeloLyrics.Windows";

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 2 && args[0] == "/verify")
            {
                string target = Path.GetFullPath(args[1]);
                if (Directory.Exists(target)) return 2;
                Install(target);
                return 0;
            }
            bool upgrade = args.Length == 1 && args[0] == "/upgrade";
            if (args.Length != 0 && !upgrade) return 2;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string previous = RegisteredLocation();
            if (upgrade)
            {
                if (String.IsNullOrEmpty(previous) || !File.Exists(Path.Combine(previous, Marker))) return 2;
                string root = ValidateDestination(previous);
                var locations = ShortcutIntegration.Locations.Current();
                bool keepStartup = ShortcutIntegration.IsStartupEnabled(locations, Path.Combine(root, "MeloLyrics.exe"));
                string status;
                bool startWatcher;
                RunInstallation(root, previous, keepStartup, false, out status, out startWatcher);
                if (startWatcher) StartWatcherProcess(root, false);
                return 0;
            }
            return RunInteractiveInstaller(previous);
        }
        catch (Exception error)
        {
            if (args.Length == 0) MessageBox.Show(error.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static int RunInteractiveInstaller(string previous)
    {
        using (var form = new Form {
            Text = "安装 " + Name + " (" + ResourceArchive.Version + ")",
            ClientSize = new Size(566, 260),
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            StartPosition = FormStartPosition.CenterScreen,
            AutoScaleMode = AutoScaleMode.Dpi,
            Icon = Launcher.LoadAppIcon()
        })
        {
            var label = new Label { Text = "安装目录", Location = new Point(18, 16), AutoSize = true };
            var folder = new TextBox { Text = DefaultLocation(previous), Location = new Point(18, 40), Width = 434 };
            var browse = new Button { Text = "浏览…", Location = new Point(462, 37), Size = new Size(84, 28) };
            var hint = new Label {
                Text = "请选择专用安装文件夹（已有文件时将自动创建 MeloLyrics-Windows 子目录）。",
                Location = new Point(18, 74),
                AutoSize = true
            };
            var original = new CheckBox {
                Text = "登录 Windows 后在后台监听网易云启动",
                Checked = true,
                Location = new Point(18, 108),
                AutoSize = true
            };
            var reopen = new CheckBox {
                Text = "安装完成后立即打开或接入网易云（可能中断当前播放）",
                Checked = false,
                Location = new Point(18, 138),
                AutoSize = true
            };
            var progressLabel = new Label {
                Text = "",
                Location = new Point(18, 174),
                AutoSize = true,
                Visible = false
            };
            var progress = new ProgressBar {
                Style = ProgressBarStyle.Marquee,
                MarqueeAnimationSpeed = 28,
                Location = new Point(18, 196),
                Size = new Size(330, 18),
                Visible = false
            };
            var install = new Button { Text = "安装", Location = new Point(370, 212), Size = new Size(84, 30) };
            var cancel = new Button { Text = "取消", DialogResult = DialogResult.Cancel, Location = new Point(462, 212), Size = new Size(84, 30) };

            bool busy = false;
            browse.Click += (sender, args) => {
                using (var dialog = new FolderBrowserDialog {
                    Description = "选择安装目录",
                    ShowNewFolderButton = true
                })
                {
                    if (Directory.Exists(folder.Text)) dialog.SelectedPath = folder.Text;
                    else if (Path.IsPathRooted(folder.Text)) dialog.SelectedPath = Path.GetPathRoot(folder.Text);
                    if (dialog.ShowDialog(form) == DialogResult.OK)
                    {
                        string picked = dialog.SelectedPath.TrimEnd(Path.DirectorySeparatorChar);
                        if (Directory.Exists(picked) &&
                            !File.Exists(Path.Combine(picked, Marker)) &&
                            Directory.EnumerateFileSystemEntries(picked).Any())
                        {
                            picked = Path.Combine(picked, Folder);
                        }
                        folder.Text = picked;
                    }
                }
            };

            form.FormClosing += (sender, args) => {
                if (busy) args.Cancel = true;
            };

            install.Click += (sender, args) => {
                string root;
                try
                {
                    root = ValidateDestination(folder.Text.Trim());
                    ValidateDirectorySafety(root);
                }
                catch (Exception error)
                {
                    MessageBox.Show(form, error.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }
                bool integrate = original.Checked;
                bool restart = reopen.Checked;
                busy = true;
                folder.Enabled = browse.Enabled = original.Enabled = reopen.Enabled = install.Enabled = cancel.Enabled = false;
                progressLabel.Text = "正在解压并校验运行环境，请稍候…";
                progressLabel.Visible = true;
                progress.Visible = true;

                var thread = new Thread(() => {
                    string status = "";
                    bool startWatcher = false;
                    Exception failure = null;
                    try
                    {
                        RunInstallation(root, previous, integrate, restart, out status, out startWatcher);
                    }
                    catch (Exception ex) { failure = ex; }

                    try
                    {
                        form.BeginInvoke(new Action(() => {
                            busy = false;
                            if (failure != null)
                            {
                                folder.Enabled = browse.Enabled = original.Enabled = reopen.Enabled = install.Enabled = cancel.Enabled = true;
                                progressLabel.Visible = false;
                                progress.Visible = false;
                                MessageBox.Show(form, failure.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
                                return;
                            }
                            if (startWatcher) StartWatcherProcess(root, restart);
                            form.Hide();
                            MessageBox.Show("安装完成。\n" + root + (status.Length == 0 ? "" : "\n\n" + status) +
                                (startWatcher ? "\nMeloLyrics 已启动监听（可在开始菜单或系统托盘找到）。" :
                                    "\n可从开始菜单或安装目录打开 MeloLyrics.exe。"),
                                Name, MessageBoxButtons.OK, MessageBoxIcon.Information);
                            form.DialogResult = DialogResult.OK;
                            form.Close();
                        }));
                    }
                    catch (InvalidOperationException) { }
                }) { IsBackground = true };
                thread.Start();
            };

            form.Controls.AddRange(new Control[] { label, folder, browse, hint, original, reopen, progressLabel, progress, install, cancel });
            form.AcceptButton = install;
            form.CancelButton = cancel;
            form.ShowDialog();
            return 0;
        }
    }

    static void StartWatcherProcess(string root, bool restart)
    {
        Process.Start(new ProcessStartInfo(Path.Combine(root, "MeloLyrics.exe"), restart ? "--restart-connect" : "--watch-current") {
            UseShellExecute = false,
            WorkingDirectory = root,
            CreateNoWindow = true
        });
    }

    static void RunInstallation(string root, string previous, bool integrate, bool restart, out string status, out bool startWatcher)
    {
        status = "";
        startWatcher = false;
        using (var mutex = new Mutex(false, MutexName))
        {
            try
            {
                if (!mutex.WaitOne(0))
                {
                    Launcher.StopTray();
                    if (!mutex.WaitOne(8000)) throw new IOException("请先从系统托盘退出旧版 MeloLyrics，再运行安装程序。");
                }
            }
            catch (AbandonedMutexException) { }
            try
            {
                Install(root);
                Register(root, previous);
                string exe = Path.Combine(root, "MeloLyrics.exe");
                var locations = ShortcutIntegration.Locations.Current();
                try
                {
                    ShortcutIntegration.MigrateLegacy(locations);
                    if (previous != null && !String.Equals(previous, root, StringComparison.OrdinalIgnoreCase))
                        ShortcutIntegration.Startup(false, locations, Path.Combine(previous, "MeloLyrics.exe"));
                    status = ShortcutIntegration.Startup(integrate, locations, exe);
                    startWatcher = true;
                }
                catch (Exception error) { status = "登录启动设置需要处理：" + error.Message; }
            }
            finally { mutex.ReleaseMutex(); }
        }
    }

    static string RegisteredLocation()
    {
        using (var entry = Registry.CurrentUser.OpenSubKey(RegistryPath))
            return entry == null ? null : entry.GetValue("InstallLocation") as string;
    }

    static string DefaultLocation(string previous)
    {
        if (!String.IsNullOrEmpty(previous) && Directory.Exists(previous)) return previous;
        string system = Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.Windows));
        var drive = DriveInfo.GetDrives().FirstOrDefault(d => d.DriveType == DriveType.Fixed && d.IsReady &&
            !String.Equals(d.RootDirectory.FullName, system, StringComparison.OrdinalIgnoreCase) &&
            d.AvailableFreeSpace > 60L * 1024 * 1024);
        if (drive != null) return Path.Combine(drive.RootDirectory.FullName, Folder);
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Folder);
    }

    static string ValidateDestination(string path)
    {
        if (String.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path) || path.StartsWith(@"\\"))
            throw new IOException("请选择本机磁盘上的完整安装路径。");
        string full = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
        string drive = Path.GetPathRoot(Path.GetFullPath(path)).TrimEnd(Path.DirectorySeparatorChar);
        if (String.Equals(full, drive, StringComparison.OrdinalIgnoreCase))
            throw new IOException("请在磁盘下选择一个专用文件夹。");
        return full;
    }

    static void ValidateDirectorySafety(string root)
    {
        if (!Directory.Exists(root)) return;
        if ((File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0 ||
            (!File.Exists(Path.Combine(root, Marker)) && Directory.EnumerateFileSystemEntries(root).Any()))
            throw new IOException("安装目录中已有其他文件。请选择空文件夹或在路径末尾加上 \\MeloLyrics-Windows。");
    }

    static void Install(string root)
    {
        ValidateDirectorySafety(root);
        string parent = Path.GetDirectoryName(root);
        if (!String.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
        string staging = root + ".install-" + Guid.NewGuid().ToString("N");
        string backup = staging + ".previous";
        bool hadExisting = Directory.Exists(root);

        try
        {
            Directory.CreateDirectory(staging);
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            using (var zip = new ZipArchive(payload, ZipArchiveMode.Read))
                zip.ExtractToDirectory(staging);
            SharedAssets.Ensure(staging);
            foreach (var file in new[] { Marker, "MeloLyrics.exe", @"windows\page-bundle.js", "Uninstall.exe" })
                if (!File.Exists(Path.Combine(staging, file))) throw new IOException("安装包不完整：" + file);
            if (!String.IsNullOrEmpty(ResourceArchive.FontsArchiveSha256))
            {
                foreach (var font in ResourceArchive.FontNames)
                    if (!File.Exists(Path.Combine(staging, font))) throw new IOException("外部字体包不完整：" + font);
            }
            if (hadExisting)
            {
                CopyUserFonts(root, staging);
                MoveDirectoryWithRetry(root, backup);
            }
            try { Directory.Move(staging, root); }
            catch
            {
                if (hadExisting)
                {
                    try { Directory.Move(backup, root); } catch { }
                }
                throw;
            }
            if (hadExisting)
            {
                try { Directory.Delete(backup, true); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
        finally
        {
            try { if (Directory.Exists(staging)) Directory.Delete(staging, true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    static void CopyUserFonts(string previousRoot, string stagingRoot)
    {
        try
        {
            string prevFonts = Path.Combine(previousRoot, "windows", "fonts");
            if (!Directory.Exists(prevFonts)) return;
            string destFonts = Path.Combine(stagingRoot, "windows", "fonts");
            Directory.CreateDirectory(destFonts);
            foreach (string file in Directory.GetFiles(prevFonts))
            {
                string ext = Path.GetExtension(file);
                if (!String.Equals(ext, ".ttf", StringComparison.OrdinalIgnoreCase) &&
                    !String.Equals(ext, ".otf", StringComparison.OrdinalIgnoreCase) &&
                    !String.Equals(ext, ".ttc", StringComparison.OrdinalIgnoreCase)) continue;
                string dest = Path.Combine(destFonts, Path.GetFileName(file));
                if (!File.Exists(dest)) File.Copy(file, dest, false);
            }
        }
        catch { }
    }

    static void MoveDirectoryWithRetry(string source, string dest)
    {
        for (int attempt = 0; attempt < 20; attempt++)
        {
            try { Directory.Move(source, dest); return; }
            catch (IOException) { if (attempt == 19) throw; Thread.Sleep(150); }
            catch (UnauthorizedAccessException) { if (attempt == 19) throw; Thread.Sleep(150); }
        }
    }

    static int DirectorySizeKb(string root)
    {
        try
        {
            long bytes = new DirectoryInfo(root).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length);
            return (int)Math.Max(1, Math.Min(Int32.MaxValue, bytes / 1024));
        }
        catch { return 0; }
    }

    static void Register(string root, string previous)
    {
        string exe = Path.Combine(root, "MeloLyrics.exe");
        var locations = ShortcutIntegration.Locations.Current();
        try
        {
            if (!String.IsNullOrEmpty(previous)) ShortcutIntegration.RemoveLegacyStartMenuLinks(locations, previous);
            ShortcutIntegration.StartMenuShortcut(true, locations, exe);
        }
        catch { }

        string uninstaller = Launcher.Quote(Path.Combine(root, "Uninstall.exe"));
        using (var entry = Registry.CurrentUser.CreateSubKey(RegistryPath))
        {
            entry.SetValue("DisplayName", Name);
            entry.SetValue("DisplayVersion", ResourceArchive.Version);
            entry.SetValue("Publisher", "MeloLyrics");
            entry.SetValue("InstallLocation", root);
            entry.SetValue("DisplayIcon", exe + ",0");
            entry.SetValue("UninstallString", uninstaller);
            entry.SetValue("QuietUninstallString", uninstaller + " /S");
            int sizeKb = DirectorySizeKb(root);
            if (sizeKb > 0) entry.SetValue("EstimatedSize", sizeKb, RegistryValueKind.DWord);
            entry.SetValue("NoModify", 1, RegistryValueKind.DWord);
            entry.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
    }
}
