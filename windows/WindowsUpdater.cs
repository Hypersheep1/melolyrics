/**
 * [INPUT]: ReleaseTransport 的发布源数据、本地安装注册表与 .portable 标记、ResourceArchive.Version。
 * [OUTPUT]: WindowsUpdater 提供每次网易云启动与后台每 6 小时自动检测、SHA-256 与结构校验暂存、空闲自动升级（Setup.exe /upgrade 或便携版 --apply-portable）及状态同步。
 * [POS]: Windows 端自动更新调度与暂存层，由 Launcher.PlayerTray 调度，传输与解析见 ReleaseTransport.cs。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32;

sealed class WindowsUpdater
{
    public static readonly Uri DefaultFeed = new Uri("https://api.github.com/repos/Hypersheep1/melolyrics/releases/latest");
    public const int MetadataLimit = 1 << 20;
    public const int ArchiveLimit = 64 << 20;
    public static readonly TimeSpan SuccessInterval = TimeSpan.FromHours(6);
    public static readonly TimeSpan FailureInterval = TimeSpan.FromMinutes(30);
    public static readonly TimeSpan StartupDelay = TimeSpan.FromSeconds(20);
    public static readonly TimeSpan LaunchCheckCooldown = TimeSpan.FromSeconds(15);
    public const string SettingsRegistryPath = @"SOFTWARE\MeloLyricsWindows";
    const string UninstallRegistryPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\MeloLyricsWindows";
    const string AutomaticValueName = "AutomaticUpdates";
    const string BundlePlaceholder = "__HL_BUNDLED_FONTS_PLACEHOLDER__";

    readonly string installRoot;
    readonly string updateRoot;
    readonly string currentVersion;
    readonly UpdateMode mode;
    readonly IReleaseTransport transport;
    readonly Uri feedUri;
    readonly Action<string> log;
    readonly Func<bool> readAutoSetting;
    readonly Action<bool> writeAutoSetting;
    readonly object stateGate = new object();

    UpdateStatusSnapshot currentStatus;
    volatile bool checking;
    volatile bool applying;
    DateTime applyStartedUtc = DateTime.MinValue;
    DateTime nextCheckUtc = DateTime.MaxValue;
    DateTime lastLaunchTriggerUtc = DateTime.MinValue;

    public event Action<UpdateStatusSnapshot> StatusChanged;

    public UpdateMode Mode { get { return mode; } }
    public bool CanCheck { get { return mode != UpdateMode.Disabled; } }
    public bool IsChecking { get { return checking; } }
    public bool IsApplying { get { return applying && (DateTime.UtcNow - applyStartedUtc).TotalSeconds < 20; } }
    public DateTime NextCheckUtc { get { return nextCheckUtc; } }
    public string StatusFilePath { get { return Path.Combine(updateRoot, "status.json"); } }
    public string StagedSetupPath { get { return Path.Combine(updateRoot, "staged-setup.exe"); } }
    public string StagedSetupMetaPath { get { return Path.Combine(updateRoot, "staged-setup.json"); } }
    public string StagedPortableDir { get { return Path.Combine(updateRoot, "staged-portable"); } }
    public string StagedPortableMetaPath { get { return Path.Combine(updateRoot, "staged-portable.json"); } }

    public WindowsUpdater(
        string installRoot,
        string currentVersion,
        Action<string> log,
        UpdateMode? forcedMode = null,
        string updateRootOverride = null,
        IReleaseTransport transportOverride = null,
        Uri feedOverride = null,
        Func<bool> readAutoOverride = null,
        Action<bool> writeAutoOverride = null)
    {
        this.installRoot = NormalizeDir(installRoot);
        this.currentVersion = currentVersion ?? "0.0.0";
        this.log = log ?? (s => { });
        this.mode = forcedMode.HasValue ? forcedMode.Value : DetectMode(this.installRoot);
        this.updateRoot = String.IsNullOrEmpty(updateRootOverride)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MeloLyrics-Windows", "update")
            : NormalizeDir(updateRootOverride);
        this.transport = transportOverride ?? new GitHubReleaseTransport(this.currentVersion);
        this.feedUri = feedOverride ?? DefaultFeed;
        this.readAutoSetting = readAutoOverride ?? ReadAutomaticFromRegistry;
        this.writeAutoSetting = writeAutoOverride ?? WriteAutomaticToRegistry;
        this.currentStatus = new UpdateStatusSnapshot {
            Version = this.currentVersion,
            State = "idle",
            CanCheck = CanCheck
        };
    }

    public bool AutomaticUpdates
    {
        get { return readAutoSetting(); }
        set
        {
            writeAutoSetting(value);
            if (!CanCheck) return;
            string ready = ReadyVersion();
            if (!String.IsNullOrEmpty(ready))
            {
                WriteStatus("ready", ready, null);
                return;
            }
            if (!checking)
                WriteStatus(value ? "idle" : "off", null, null);
            if (value)
                nextCheckUtc = DateTime.UtcNow.AddSeconds(5);
        }
    }

    public UpdateStatusSnapshot Status
    {
        get { lock (stateGate) { return currentStatus; } }
    }

    public static UpdateMode DetectMode(string root)
    {
        string normalized = NormalizeDir(root);
        if (String.IsNullOrEmpty(normalized)) return UpdateMode.Disabled;
        if (!File.Exists(Path.Combine(normalized, ".melolyrics-windows"))) return UpdateMode.Disabled;
        if (File.Exists(Path.Combine(normalized, ".portable"))) return UpdateMode.Portable;
        try
        {
            using (var key = Registry.CurrentUser.OpenSubKey(UninstallRegistryPath))
            {
                string registered = key == null ? null : key.GetValue("InstallLocation") as string;
                if (!String.IsNullOrEmpty(registered) &&
                    String.Equals(NormalizeDir(registered), normalized, StringComparison.OrdinalIgnoreCase))
                    return UpdateMode.Installed;
            }
        }
        catch { }
        return UpdateMode.Disabled;
    }

    static bool ReadAutomaticFromRegistry()
    {
        try
        {
            using (var key = Registry.CurrentUser.OpenSubKey(SettingsRegistryPath))
            {
                if (key == null) return true;
                object raw = key.GetValue(AutomaticValueName);
                return raw == null || Convert.ToInt32(raw) != 0;
            }
        }
        catch { return true; }
    }

    static void WriteAutomaticToRegistry(bool enabled)
    {
        try
        {
            using (var key = Registry.CurrentUser.CreateSubKey(SettingsRegistryPath))
            {
                if (key != null) key.SetValue(AutomaticValueName, enabled ? 1 : 0, RegistryValueKind.DWord);
            }
        }
        catch { }
    }

    static string NormalizeDir(string path)
    {
        if (String.IsNullOrWhiteSpace(path)) return "";
        try { return Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar); }
        catch { return path.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar); }
    }

    public void Prepare()
    {
        if (!CanCheck)
        {
            WriteStatus("idle", null, null);
            return;
        }
        CleanupTempDownloads();
        string ready = ReadyVersion();
        if (!String.IsNullOrEmpty(ready))
        {
            WriteStatus("ready", ready, null);
            log("发现已校验暂存的新版 MeloLyrics " + ready + "，将在网易云退出后自动安装。");
        }
        else
        {
            DiscardStaged();
            WriteStatus(AutomaticUpdates ? "idle" : "off", null, null);
        }
        nextCheckUtc = DateTime.UtcNow.Add(StartupDelay);
    }

    public void OnPlayerLaunched()
    {
        if (!CanCheck || !AutomaticUpdates) return;
        DateTime now = DateTime.UtcNow;
        if ((now - lastLaunchTriggerUtc) < LaunchCheckCooldown) return;
        lastLaunchTriggerUtc = now;
        RequestCheckAsync(false, "网易云启动自动检查");
    }

    public void Tick(bool isIdle)
    {
        if (!CanCheck || IsApplying) return;

        if (!checking && DateTime.UtcNow >= nextCheckUtc)
        {
            if (AutomaticUpdates)
            {
                RequestCheckAsync(false, "后台每 6 小时定时检查");
                return;
            }
            nextCheckUtc = DateTime.UtcNow.Add(FailureInterval);
        }

        if (isIdle && !checking)
            TryApplyIfReady();
    }

    public void RequestCheckAsync(bool manual, string reason)
    {
        if (!CanCheck) return;
        lock (stateGate)
        {
            if (checking) return;
            checking = true;
        }
        DateTime started = DateTime.UtcNow;
        log(manual ? "开始手动检查更新。" : "开始" + reason + "更新。");

        Task.Run(() => {
            bool failed = false;
            try
            {
                string stagedVer = Check();
                if (!String.IsNullOrEmpty(stagedVer))
                    log("已下载并校验 MeloLyrics " + stagedVer + "，将在网易云退出后自动安装。");
                else
                    log("更新检查完成：当前 " + currentVersion + " 已是最新版本。");
            }
            catch (Exception ex)
            {
                failed = true;
                Fail(ex);
                log("检查更新失败：" + ex.Message);
            }
            finally
            {
                TimeSpan interval = failed ? FailureInterval : SuccessInterval;
                DateTime deadline = started.Add(interval);
                DateTime now = DateTime.UtcNow;
                nextCheckUtc = deadline > now ? deadline : now.Add(interval);
                checking = false;
            }
        });
    }

    public string Check()
    {
        if (!CanCheck) return null;
        WriteStatus("checking", null, null);
        byte[] feedData = transport.Fetch(feedUri, MetadataLimit);
        ReleaseInfo release = ReleaseParser.ParseRelease(feedData, mode, MetadataLimit);
        if (!ReleaseParser.IsNewer(release.Version, currentVersion))
        {
            DiscardStaged();
            WriteStatus("current", release.Version, null);
            return null;
        }
        if (!String.Equals(ReadyVersion(), release.Version, StringComparison.Ordinal))
        {
            WriteStatus("downloading", release.Version, null);
            Stage(release);
        }
        WriteStatus("ready", release.Version, null);
        return release.Version;
    }

    public void Fail(Exception error)
    {
        string ready = ReadyVersion();
        if (!String.IsNullOrEmpty(ready))
            WriteStatus("ready", ready, null);
        else
            WriteStatus("failed", null, error == null ? "未知错误" : error.Message);
    }

    public void Stage(ReleaseInfo release)
    {
        byte[] archive = transport.Fetch(release.ArchiveUrl, ArchiveLimit);
        if (archive.Length == 0 || archive.Length > ArchiveLimit)
            throw new IOException("更新包体积无效，已丢弃。");

        byte[] sumsData = transport.Fetch(release.ChecksumUrl, MetadataLimit);
        string expectedHash = ReleaseParser.ParseSha256Sum(Encoding.UTF8.GetString(sumsData), release.AssetName);
        if (String.IsNullOrEmpty(expectedHash))
            throw new IOException("SHA256SUMS.txt 中缺少 " + release.AssetName + " 的校验项。");

        string actualHash = ReleaseParser.Sha256Hex(archive);
        if (!String.Equals(actualHash, expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new IOException("更新包 SHA-256 与 SHA256SUMS.txt 不一致，已丢弃。");
        if (!String.IsNullOrEmpty(release.Digest) &&
            !String.Equals(actualHash, release.Digest, StringComparison.OrdinalIgnoreCase))
            throw new IOException("更新包 SHA-256 与 GitHub 摘要不一致，已丢弃。");

        Directory.CreateDirectory(updateRoot);
        string work = Path.Combine(updateRoot, ".download-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        try
        {
            if (mode == UpdateMode.Installed) StageInstalled(release, archive, actualHash, work);
            else if (mode == UpdateMode.Portable) StagePortable(release, archive, work);
        }
        finally { TryDeleteDirectory(work); }
    }

    void StageInstalled(ReleaseInfo release, byte[] archive, string sha256, string work)
    {
        string tempSetup = Path.Combine(work, release.AssetName);
        File.WriteAllBytes(tempSetup, archive);
        ValidateExecutableIdentity(tempSetup, release.Version, "安装包");

        string verifyDir = Path.Combine(work, "verify");
        var psi = new ProcessStartInfo(tempSetup, "/verify " + Launcher.Quote(verifyDir)) {
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
            WorkingDirectory = work
        };
        using (var proc = Process.Start(psi))
        {
            if (proc == null) throw new IOException("无法启动安装包校验进程。");
            if (!proc.WaitForExit(30000))
            {
                try { proc.Kill(); } catch { }
                throw new IOException("安装包 /verify 校验超时，已丢弃。");
            }
            if (proc.ExitCode != 0)
                throw new IOException("安装包 /verify 校验失败（退出码 " + proc.ExitCode + "），已丢弃。");
        }
        ValidateExtractedPayload(verifyDir, release.Version, false);

        DiscardStaged();
        File.Move(tempSetup, StagedSetupPath);
        string meta = new JavaScriptSerializer().Serialize(new Dictionary<string, object> {
            { "version", release.Version },
            { "sha256", sha256 }
        });
        WriteAtomicText(StagedSetupMetaPath, meta);
    }

    void StagePortable(ReleaseInfo release, byte[] archive, string work)
    {
        string tempZip = Path.Combine(work, release.AssetName);
        File.WriteAllBytes(tempZip, archive);
        string unpacked = Path.Combine(work, "unpacked");
        Directory.CreateDirectory(unpacked);
        ExtractZipSafely(tempZip, unpacked);
        ValidateExtractedPayload(unpacked, release.Version, true);

        DiscardStaged();
        Directory.Move(unpacked, StagedPortableDir);
        string meta = new JavaScriptSerializer().Serialize(new Dictionary<string, object> {
            { "version", release.Version }
        });
        WriteAtomicText(StagedPortableMetaPath, meta);
    }

    static void ExtractZipSafely(string zipPath, string destination)
    {
        string prefix = NormalizeDir(destination) + Path.DirectorySeparatorChar;
        using (var zip = ZipFile.OpenRead(zipPath))
        {
            foreach (var entry in zip.Entries)
            {
                if (String.IsNullOrEmpty(entry.Name)) continue;
                string target = Path.GetFullPath(Path.Combine(destination, entry.FullName));
                if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("更新压缩包含无效路径：" + entry.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                entry.ExtractToFile(target, true);
            }
        }
    }

    static void ValidateExecutableIdentity(string exePath, string expectedVersion, string label)
    {
        if (!File.Exists(exePath)) throw new IOException(label + "缺失：" + Path.GetFileName(exePath));
        var info = FileVersionInfo.GetVersionInfo(exePath);
        if (!String.Equals(info.ProductName, "MeloLyrics Windows", StringComparison.Ordinal))
            throw new IOException(label + "产品标识无效。");
        string ver = (info.ProductVersion ?? "").Trim();
        string fileVer = (info.FileVersion ?? "").Trim();
        if (!String.Equals(ver, expectedVersion, StringComparison.Ordinal) &&
            !String.Equals(fileVer, expectedVersion + ".0", StringComparison.Ordinal))
            throw new IOException(label + "版本号不符：" + ver);
    }

    static void ValidateExtractedPayload(string dir, string expectedVersion, bool requirePortableMarker)
    {
        string markerPath = Path.Combine(dir, ".melolyrics-windows");
        if (!File.Exists(markerPath) ||
            !String.Equals(File.ReadAllText(markerPath, Encoding.UTF8).Trim(), expectedVersion, StringComparison.Ordinal))
            throw new IOException("更新包版本标记与发布版本不一致。");
        if (requirePortableMarker && !File.Exists(Path.Combine(dir, ".portable")))
            throw new IOException("便携版更新包缺少 .portable 标记。");

        string launcher = Path.Combine(dir, "MeloLyrics.exe");
        string uninstaller = Path.Combine(dir, "Uninstall.exe");
        string bundle = Path.Combine(dir, "windows", "page-bundle.js");
        if (!File.Exists(uninstaller)) throw new IOException("更新包缺少 Uninstall.exe。");
        ValidateExecutableIdentity(launcher, expectedVersion, "更新包主程序");

        if (!File.Exists(bundle)) throw new IOException("更新包缺少 windows/page-bundle.js。");
        string script = File.ReadAllText(bundle, Encoding.UTF8);
        int first = script.IndexOf(BundlePlaceholder, StringComparison.Ordinal);
        int last = script.LastIndexOf(BundlePlaceholder, StringComparison.Ordinal);
        if (first < 0 || first != last)
            throw new IOException("更新包中的 page-bundle.js 缺少唯一字体占位符。");

        string fontsZip = Path.Combine(dir, "fonts.zip");
        if (File.Exists(fontsZip))
        {
            using (var zip = ZipFile.OpenRead(fontsZip))
            {
                if (zip.Entries.Count == 0) throw new IOException("更新包中的 fonts.zip 为空。");
            }
        }
    }

    public string ReadyVersion()
    {
        try
        {
            if (mode == UpdateMode.Installed)
            {
                if (!File.Exists(StagedSetupPath) || !File.Exists(StagedSetupMetaPath)) return null;
                var meta = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(StagedSetupMetaPath, Encoding.UTF8)) as Dictionary<string, object>;
                if (meta == null) return null;
                object verObj, shaObj;
                string ver = meta.TryGetValue("version", out verObj) ? verObj as string : null;
                string sha = meta.TryGetValue("sha256", out shaObj) ? shaObj as string : null;
                if (String.IsNullOrEmpty(ver) || String.IsNullOrEmpty(sha) || !ReleaseParser.IsNewer(ver, currentVersion)) return null;
                if (!String.Equals(ReleaseParser.Sha256FileHex(StagedSetupPath), sha, StringComparison.OrdinalIgnoreCase)) return null;
                ValidateExecutableIdentity(StagedSetupPath, ver, "暂存安装包");
                return ver;
            }
            if (mode == UpdateMode.Portable)
            {
                if (!Directory.Exists(StagedPortableDir) || !File.Exists(StagedPortableMetaPath)) return null;
                var meta = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(StagedPortableMetaPath, Encoding.UTF8)) as Dictionary<string, object>;
                if (meta == null) return null;
                object verObj;
                string ver = meta.TryGetValue("version", out verObj) ? verObj as string : null;
                if (String.IsNullOrEmpty(ver) || !ReleaseParser.IsNewer(ver, currentVersion)) return null;
                ValidateExtractedPayload(StagedPortableDir, ver, true);
                return ver;
            }
        }
        catch { }
        return null;
    }

    public bool TryApplyIfReady()
    {
        if (!CanCheck || checking || IsApplying) return false;
        string next = ReadyVersion();
        if (String.IsNullOrEmpty(next)) return false;

        try
        {
            applying = true;
            applyStartedUtc = DateTime.UtcNow;
            if (mode == UpdateMode.Installed)
            {
                log("网易云已空闲，开始自动升级到 MeloLyrics " + next + "（安装版）。");
                Process.Start(new ProcessStartInfo(StagedSetupPath, "/upgrade") {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = updateRoot
                });
                return true;
            }
            if (mode == UpdateMode.Portable)
            {
                log("网易云已空闲，开始自动升级到 MeloLyrics " + next + "（便携版）。");
                string stagedExe = Path.Combine(StagedPortableDir, "MeloLyrics.exe");
                Process.Start(new ProcessStartInfo(stagedExe, "--apply-portable " + Launcher.Quote(installRoot)) {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = StagedPortableDir
                });
                return true;
            }
        }
        catch (Exception ex)
        {
            applying = false;
            log("启动自动升级进程失败：" + ex.Message);
        }
        return false;
    }

    public static int ApplyPortableUpdate(string targetPath, bool relaunch = true)
    {
        return ApplyPortableFromTo(AppDomain.CurrentDomain.BaseDirectory, targetPath, relaunch, ResourceArchive.Version);
    }

    internal static int ApplyPortableFromTo(string stagedPath, string targetPath, bool relaunch, string expectedVersion)
    {
        string target = NormalizeDir(targetPath);
        string staged = NormalizeDir(stagedPath);
        if (String.IsNullOrEmpty(target) || !Path.IsPathRooted(target) || target.StartsWith(@"\\", StringComparison.Ordinal))
            throw new IOException("便携升级目标路径无效。");
        string drive = NormalizeDir(Path.GetPathRoot(target));
        if (String.Equals(target, drive, StringComparison.OrdinalIgnoreCase))
            throw new IOException("不能将便携更新写入磁盘根目录。");
        if (String.Equals(target, staged, StringComparison.OrdinalIgnoreCase))
            throw new IOException("便携升级源目录与目标目录不能相同。");
        if (!Directory.Exists(target) || (File.GetAttributes(target) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("便携升级目标目录无效。");
        if (!File.Exists(Path.Combine(target, ".melolyrics-windows")) ||
            !File.Exists(Path.Combine(target, ".portable")) ||
            !File.Exists(Path.Combine(target, "MeloLyrics.exe")))
            throw new IOException("目标目录不是有效的 MeloLyrics 便携版目录。");

        ValidateExtractedPayload(staged, expectedVersion, true);

        using (var mutex = new Mutex(false, Launcher.MutexName))
        {
            try
            {
                if (!mutex.WaitOne(0))
                {
                    Launcher.StopTray();
                    if (!mutex.WaitOne(10000))
                        throw new IOException("等待旧版 MeloLyrics 退出超时。");
                }
            }
            catch (AbandonedMutexException) { }

            try
            {
                SharedAssets.Ensure(staged);
                CopyDirectoryReplacingFiles(staged, target);
                string staleFontsZip = Path.Combine(target, ResourceArchive.FontsArchive);
                if (File.Exists(staleFontsZip) && !File.Exists(Path.Combine(staged, ResourceArchive.FontsArchive)))
                {
                    try { File.Delete(staleFontsZip); } catch { }
                }
            }
            finally
            {
                try { mutex.ReleaseMutex(); } catch { }
            }
        }

        if (relaunch)
        {
            Process.Start(new ProcessStartInfo(Path.Combine(target, "MeloLyrics.exe"), "--watch-current") {
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = target
            });
        }
        return 0;
    }

    static void CopyDirectoryReplacingFiles(string sourceRoot, string targetRoot)
    {
        string sourcePrefix = NormalizeDir(sourceRoot) + Path.DirectorySeparatorChar;
        foreach (string srcFile in Directory.GetFiles(sourceRoot, "*", SearchOption.AllDirectories))
        {
            string rel = srcFile.Substring(sourcePrefix.Length);
            string fileName = Path.GetFileName(rel);
            if (String.Equals(fileName, "MeloLyrics.log", StringComparison.OrdinalIgnoreCase) ||
                String.Equals(fileName, "MeloLyrics.prev.log", StringComparison.OrdinalIgnoreCase))
                continue;
            string destFile = Path.Combine(targetRoot, rel);
            Directory.CreateDirectory(Path.GetDirectoryName(destFile));
            CopyWithRetry(srcFile, destFile);
        }
    }

    static void CopyWithRetry(string source, string dest)
    {
        for (int attempt = 0; attempt < 20; attempt++)
        {
            try { File.Copy(source, dest, true); return; }
            catch (IOException) { if (attempt == 19) throw; Thread.Sleep(150); }
            catch (UnauthorizedAccessException) { if (attempt == 19) throw; Thread.Sleep(150); }
        }
    }

    public void DiscardStaged()
    {
        TryDeleteFile(StagedSetupPath);
        TryDeleteFile(StagedSetupMetaPath);
        TryDeleteDirectory(StagedPortableDir);
        TryDeleteFile(StagedPortableMetaPath);
    }

    void CleanupTempDownloads()
    {
        if (!Directory.Exists(updateRoot)) return;
        try
        {
            foreach (string dir in Directory.GetDirectories(updateRoot, ".download-*"))
                TryDeleteDirectory(dir);
        }
        catch { }
    }

    void WriteStatus(string state, string latest, string message)
    {
        var snapshot = new UpdateStatusSnapshot {
            Version = currentVersion,
            State = state,
            Latest = latest,
            Message = message,
            CanCheck = CanCheck
        };
        lock (stateGate) { currentStatus = snapshot; }

        try
        {
            Directory.CreateDirectory(updateRoot);
            var disk = new Dictionary<string, object> {
                { "version", currentVersion },
                { "state", state },
                { "checked", DateTime.UtcNow.ToString("o") }
            };
            if (!String.IsNullOrEmpty(latest)) disk["latest"] = latest;
            if (!String.IsNullOrEmpty(message)) disk["message"] = message;
            WriteAtomicText(StatusFilePath, new JavaScriptSerializer().Serialize(disk));
        }
        catch { }

        var handler = StatusChanged;
        if (handler != null)
        {
            try { handler(snapshot); }
            catch { }
        }
    }

    static void WriteAtomicText(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string temp = path + ".tmp-" + Guid.NewGuid().ToString("N");
        File.WriteAllText(temp, content, new UTF8Encoding(false));
        if (File.Exists(path)) File.Replace(temp, path, null);
        else File.Move(temp, path);
    }

    static void TryDeleteFile(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    static void TryDeleteDirectory(string path)
    {
        try { if (Directory.Exists(path)) Directory.Delete(path, true); } catch { }
    }
}
