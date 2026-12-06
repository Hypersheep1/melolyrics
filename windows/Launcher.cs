/**
 * [INPUT]: 命令行启动模式、SharedAssets 字体解包结果、PlayerDiscovery 网易云探测与 PlayerCorners 圆角钩子。
 * [OUTPUT]: Launcher 托盘程序常驻监听网易云，按需以本机调试端口重开并经 NativeWorker 接入；全局捕获 UI/域/任务未处理异常写入日志避免托盘闪退。
 * [POS]: Windows x64 主入口（MeloLyrics.exe）；进程与端口探测已拆至 PlayerDiscovery.cs。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

static class Launcher
{
    internal const string MutexName = @"Local\MeloLyrics.Windows";
    internal const int LegacyPort = 59437;
    const string ExitEvent = @"Local\MeloLyrics.Windows.Exit";
    const string RestorePageEvent = @"Local\MeloLyrics.Windows.RestorePage";
    const string ActivateEvent = @"Local\MeloLyrics.Windows.Activate";

    static volatile Action<string> activeCrashLog;

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (s, e) => LogUnhandledException("UI线程未捕获异常", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (s, e) => LogUnhandledException("应用域未捕获异常", e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (s, e) => {
            LogUnhandledException("后台任务未观察异常", e.Exception);
            e.SetObserved();
        };
        if (SynchronizationContext.Current == null)
            SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());

        if (args.Length > 1) return 2;
        string mode = args.FirstOrDefault() ?? "";
        if (mode == "--exit") { Signal(ExitEvent); return 0; }
        if (mode == "--restore")
        {
            try { ShortcutIntegration.Restore(ShortcutIntegration.Locations.Current(), SelfPath()); return 0; }
            catch (Exception error) { return Fail(error.Message); }
        }
        if (mode != "" && mode != "--watch" && mode != "--login-open" && mode != "--restart-connect" && mode != "--watch-current") return 2;

        using (var exitRequest = new EventWaitHandle(false, EventResetMode.AutoReset, ExitEvent))
        using (var activateRequest = new EventWaitHandle(false, EventResetMode.AutoReset, ActivateEvent))
        using (var mutex = new Mutex(false, MutexName))
        {
            try
            {
                if (!mutex.WaitOne(0))
                {
                    if (mode == "" || mode == "--restart-connect") Signal(ActivateEvent);
                    return 0;
                }
            }
            catch (AbandonedMutexException) { }
            try
            {
                string root = AppDomain.CurrentDomain.BaseDirectory;
                EnsureAssetsWithProgress(root);
                var locations = ShortcutIntegration.Locations.Current();
                ShortcutIntegration.MigrateLegacy(locations);
                TrimWorkingSet();
                using (var corners = new PlayerCorners())
                using (var tray = new PlayerTray(exitRequest, activateRequest, corners, mode))
                    Application.Run(tray);
                return 0;
            }
            catch (Exception error) { return Fail(error.Message); }
            finally
            {
                activeCrashLog = null;
                try { mutex.ReleaseMutex(); } catch { }
            }
        }
    }

    static void LogUnhandledException(string source, Exception ex)
    {
        if (ex == null) return;
        string stack = (ex.StackTrace ?? "").Replace('\r', ' ').Replace('\n', ' ');
        if (stack.Length > 400) stack = stack.Substring(0, 400);
        string line = source + "：" + ex.GetType().Name + ": " + ex.Message + (stack.Length > 0 ? " | " + stack : "");
        var log = activeCrashLog;
        if (log != null)
        {
            try { log(line); return; }
            catch { }
        }
        try
        {
            File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "MeloLyrics.log"),
                DateTime.Now.ToString("s") + " " + line + Environment.NewLine, new UTF8Encoding(false));
        }
        catch { }
    }

    static void EnsureAssetsWithProgress(string root)
    {
        if (!SharedAssets.NeedsUnpack(root))
        {
            SharedAssets.Ensure(root);
            return;
        }
        Exception failure = null;
        using (var form = new Form {
            Text = "MeloLyrics Windows",
            ClientSize = new Size(360, 108),
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            ControlBox = false,
            StartPosition = FormStartPosition.CenterScreen,
            AutoScaleMode = AutoScaleMode.Dpi,
            Icon = LoadAppIcon()
        })
        {
            var label = new Label {
                Text = "正在首次展开并校验外部字体，请稍候…",
                Location = new Point(20, 22),
                AutoSize = true
            };
            var bar = new ProgressBar {
                Style = ProgressBarStyle.Marquee,
                MarqueeAnimationSpeed = 28,
                Location = new Point(20, 56),
                Size = new Size(320, 20)
            };
            form.Controls.AddRange(new Control[] { label, bar });
            form.Shown += (s, e) => {
                var thread = new Thread(() => {
                    try { SharedAssets.Ensure(root); }
                    catch (Exception ex) { failure = ex; }
                    finally
                    {
                        try { form.BeginInvoke(new Action(() => form.Close())); }
                        catch (InvalidOperationException) { }
                    }
                }) { IsBackground = true };
                thread.Start();
            };
            form.ShowDialog();
        }
        if (failure != null) throw failure;
    }

    internal static Icon LoadAppIcon()
    {
        try
        {
            var extracted = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (extracted != null) return extracted;
        }
        catch { }
        return SystemIcons.Application;
    }

    static string SelfPath() { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "MeloLyrics.exe"); }
    internal static void StopAndRestorePage() { Signal(RestorePageEvent); }
    internal static void StopTray() { Signal(ExitEvent); }
    internal static int FindOwnerPidForLoopbackPort(int port, IEnumerable<int> expectedPids) { return PlayerDiscovery.FindOwnerPidForLoopbackPort(port, expectedPids); }
    internal static bool IsSignedNetEase(string path) { return PlayerDiscovery.IsSignedNetEase(path); }

    static void Signal(string name)
    {
        EventWaitHandle handle;
        if (EventWaitHandle.TryOpenExisting(name, out handle))
            using (handle) handle.Set();
    }

    internal static int AllocateFreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try { return ((IPEndPoint)listener.LocalEndpoint).Port; }
        finally { listener.Stop(); }
    }

    [DllImport("kernel32.dll")] static extern bool SetProcessWorkingSetSize(IntPtr proc, IntPtr min, IntPtr max);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);

    internal static void TrimWorkingSet()
    {
        try
        {
            GC.Collect(GC.MaxGeneration, GCCollectionMode.Optimized, false);
            using (var self = Process.GetCurrentProcess())
                SetProcessWorkingSetSize(self.Handle, new IntPtr(-1), new IntPtr(-1));
        }
        catch { }
    }

    sealed class PlayerTray : ApplicationContext
    {
        readonly string root = AppDomain.CurrentDomain.BaseDirectory;
        readonly string logPath;
        readonly PlayerCorners corners;
        string player;
        readonly EventWaitHandle restorePage = new EventWaitHandle(false, EventResetMode.AutoReset, RestorePageEvent);
        bool restoreOnExit;
        readonly EventWaitHandle exitRequest;
        readonly EventWaitHandle activateRequest;
        readonly System.Windows.Forms.Timer timer;
        readonly NotifyIcon tray;
        readonly Icon ownedIcon;
        readonly ContextMenuStrip menu;
        readonly ToolStripMenuItem statusItem;
        readonly ToolStripMenuItem reconnectItem;
        readonly ToolStripMenuItem startupItem;
        readonly StreamWriter log;
        readonly object logGate = new object();
        readonly DateTime watchStarted = DateTime.UtcNow;
        DateTime ownLaunch = DateTime.MinValue;
        int ownPid;
        int activePort;
        DateTime restartAt, restartDeadline, deferredUntil;
        List<Process> restarting;
        string restartPath;
        bool restartForced;
        bool restartRequested;
        int attemptedPid;
        DateTime attemptedStart;
        int consecutiveFailures;
        NativeWorker worker;
        bool userRequested;
        bool disposed;
        string lastCandidates;

        public PlayerTray(EventWaitHandle exitRequest, EventWaitHandle activateRequest, PlayerCorners corners, string mode)
        {
            this.exitRequest = exitRequest;
            this.activateRequest = activateRequest;
            this.corners = corners;
            logPath = OpenLogPath(root);
            log = new StreamWriter(logPath, false, new UTF8Encoding(false)) { AutoFlush = true };
            activeCrashLog = WriteLog;
            this.corners.AttachLogger(WriteLog);
            WriteLog("MeloLyrics " + ResourceArchive.Version + " 原生监听已启动，等待网易云。");

            statusItem = new ToolStripMenuItem(FormatStatus("等待网易云启动")) { Enabled = false };
            reconnectItem = new ToolStripMenuItem("重开网易云以接入", null, (s, e) => SafeReconnect()) { Visible = false };
            startupItem = new ToolStripMenuItem("登录 Windows 后自动启动监听", null, (s, e) => ToggleStartup());

            menu = new ContextMenuStrip();
            menu.Items.Add(statusItem);
            menu.Items.Add("打开网易云音乐", null, (s, e) => SafeOpen());
            menu.Items.Add(reconnectItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(startupItem);
            menu.Items.Add("查看日志", null, (s, e) => OpenPath(logPath));
            menu.Items.Add("打开程序目录", null, (s, e) => OpenPath(root));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出 MeloLyrics", null, (s, e) => { restoreOnExit = true; ExitThread(); });
            menu.Opening += (s, e) => {
                try { startupItem.Checked = ShortcutIntegration.IsStartupEnabled(ShortcutIntegration.Locations.Current(), SelfPath()); }
                catch (Exception ex) { WriteLog("读取开机自启状态失败：" + ex.Message); }
            };

            ownedIcon = LoadAppIcon();
            tray = new NotifyIcon {
                Icon = ownedIcon,
                Text = "MeloLyrics Windows",
                ContextMenuStrip = menu,
                Visible = true
            };
            tray.DoubleClick += (s, e) => SafeOpen();

            SystemEvents.SessionEnding += OnSessionEnding;

            timer = new System.Windows.Forms.Timer { Interval = 1500 };
            timer.Tick += (s, e) => Check();
            this.corners.PlayerWindowAppeared += () => {
                try
                {
                    if (disposed || worker != null || restarting != null) return;
                    SetInterval(80);
                }
                catch { }
            };
            timer.Start();

            if (mode == "--restart-connect")
            {
                bool elevated;
                var active = PlayerDiscovery.ActivePlayers(out elevated);
                try { if (active.Count > 0) Restart(active, true); else SafeOpen(); }
                finally { active.ForEach(process => process.Dispose()); }
            }
        }

        static string FormatStatus(string detail) { return "MeloLyrics " + ResourceArchive.Version + " · " + detail; }

        static string OpenLogPath(string root)
        {
            string primary = Path.Combine(root, "MeloLyrics.log");
            if (TryRotateLog(primary)) return primary;
            string fallbackDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MeloLyrics-Windows");
            Directory.CreateDirectory(fallbackDir);
            string fallback = Path.Combine(fallbackDir, "MeloLyrics.log");
            TryRotateLog(fallback);
            return fallback;
        }

        static bool TryRotateLog(string path)
        {
            try
            {
                if (File.Exists(path) && new FileInfo(path).Length > 0)
                {
                    string prev = Path.Combine(Path.GetDirectoryName(path), "MeloLyrics.prev.log");
                    if (File.Exists(prev)) File.Delete(prev);
                    File.Move(path, prev);
                }
                using (File.Open(path, FileMode.Create, FileAccess.Write, FileShare.Read)) { }
                return true;
            }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        void WriteLog(string message)
        {
            lock (logGate)
            {
                if (disposed) return;
                try { log.WriteLine(DateTime.Now.ToString("s") + " " + message); }
                catch { }
            }
        }

        void OnSessionEnding(object sender, SessionEndingEventArgs e)
        {
            restoreOnExit = false;
            ExitThread();
        }

        void OpenPath(string target)
        {
            try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
            catch (Exception error) { Notify(error.Message); }
        }

        void ToggleStartup()
        {
            try
            {
                var locations = ShortcutIntegration.Locations.Current();
                bool currentlyEnabled = ShortcutIntegration.IsStartupEnabled(locations, SelfPath());
                Notify(ShortcutIntegration.Startup(!currentlyEnabled, locations, SelfPath()));
            }
            catch (Exception error) { Notify(error.Message); }
        }

        void SafeOpen()
        {
            try { OpenPlayer(); }
            catch (Exception error) { Notify(error.Message); }
        }

        void SafeReconnect()
        {
            try
            {
                bool elevated;
                var active = PlayerDiscovery.ActivePlayers(out elevated);
                try
                {
                    if (active.Count == 0)
                    {
                        if (elevated) Notify("网易云正以管理员权限运行，请以普通权限重开网易云。");
                        else OpenPlayer();
                        return;
                    }
                    Restart(active, true);
                }
                finally { active.ForEach(p => p.Dispose()); }
            }
            catch (Exception error) { Notify(error.Message); }
        }

        void HandleActivate()
        {
            bool elevated;
            var active = PlayerDiscovery.ActivePlayers(out elevated);
            try
            {
                if (active.Count > 0)
                {
                    FocusPlayer(active);
                    Notify("MeloLyrics 已在后台托盘运行。");
                }
                else if (elevated)
                    Notify("网易云正以管理员权限运行，请以普通权限重开网易云。");
                else
                    SafeOpen();
            }
            finally { active.ForEach(p => p.Dispose()); }
        }

        void OpenPlayer()
        {
            bool elevated;
            var active = PlayerDiscovery.ActivePlayers(out elevated);
            try
            {
                if (restarting != null) return;
                if (worker != null && worker.IsRunning) { FocusPlayer(active); return; }
                if (worker != null) FinishWorker();
                if (active.Count == 0)
                {
                    if (elevated) { Notify("网易云正以管理员权限运行，请以普通权限重开网易云。"); return; }
                    StartWorker(null, AllocateFreePort(), true);
                    return;
                }
                FocusPlayer(active);
                int existingPort = PlayerDiscovery.FindExistingDebugPort(active, activePort);
                if (existingPort > 0) StartWorker(active.Select(p => p.Id).OrderBy(id => id).ToArray(), existingPort, true);
                else Restart(active, true);
            }
            finally { active.ForEach(p => p.Dispose()); }
        }

        void SetInterval(int ms)
        {
            if (!disposed && timer.Interval != ms) timer.Interval = ms;
        }

        void Check()
        {
            if (restorePage.WaitOne(0)) { restoreOnExit = true; ExitThread(); return; }
            if (exitRequest.WaitOne(0)) { ExitThread(); return; }
            try
            {
                if (activateRequest.WaitOne(0)) HandleActivate();
                if (restarting != null)
                {
                    SetInterval(100);
                    ContinueRestart();
                    return;
                }
                if (worker != null)
                {
                    if (worker.IsRunning)
                    {
                        if (worker.PlayerPid > 0 && ownPid == 0) ownPid = worker.PlayerPid;
                        reconnectItem.Visible = false;
                        if (worker.Attached)
                        {
                            consecutiveFailures = 0;
                            statusItem.Text = FormatStatus("已连接 · 127.0.0.1:" + activePort);
                            corners.SyncIfNeeded();
                            SetInterval(3000);
                        }
                        else
                        {
                            statusItem.Text = FormatStatus("正在接入网易云");
                            SetInterval(500);
                        }
                        return;
                    }
                    FinishWorker();
                }

                SetInterval(1500);
                bool elevated;
                var active = PlayerDiscovery.ActivePlayers(out elevated);
                try
                {
                    if (active.Count == 0)
                    {
                        lastCandidates = null;
                        consecutiveFailures = 0;
                        reconnectItem.Visible = false;
                        statusItem.Text = FormatStatus(elevated ? "网易云以管理员运行，请普通权限重开" : "等待网易云启动");
                        return;
                    }
                    int existingPort = PlayerDiscovery.FindExistingDebugPort(active, activePort);
                    if (existingPort > 0)
                    {
                        reconnectItem.Visible = false;
                        statusItem.Text = FormatStatus("发现网易云本机端口");
                        var pids = active.Select(p => p.Id).OrderBy(id => id).ToArray();
                        var ids = String.Join(",", pids);
                        if (ids != lastCandidates || DateTime.UtcNow >= deferredUntil)
                            StartWorker(pids, existingPort, false);
                        return;
                    }

                    Process oldest = null;
                    DateTime launched = DateTime.MaxValue;
                    foreach (var p in active)
                    {
                        DateTime t;
                        if (PlayerDiscovery.TryGetStartTimeUtc(p, out t) && t < launched) { launched = t; oldest = p; }
                    }
                    if (oldest == null) return;

                    if (launched < watchStarted)
                    {
                        reconnectItem.Visible = true;
                        statusItem.Text = FormatStatus("网易云已在运行（点击重开接入）");
                        return;
                    }

                    reconnectItem.Visible = true;
                    statusItem.Text = FormatStatus("等待网易云本机端口");
                    var age = DateTime.UtcNow - launched;
                    if (age.TotalSeconds < 0.35) { SetInterval(120); return; }
                    if (DateTime.UtcNow >= deferredUntil &&
                        !(oldest.Id == ownPid && Math.Abs((launched - ownLaunch).TotalSeconds) < 10) &&
                        (attemptedPid != oldest.Id || attemptedStart != launched))
                    {
                        Restart(active, false, age.TotalSeconds < 3.0);
                    }
                }
                finally { active.ForEach(p => p.Dispose()); }
            }
            catch (Exception error) { WriteLog("巡检异常：" + error.GetType().Name + ": " + error.Message); }
        }

        void Restart(List<Process> active, bool requested, bool fastColdStart = false)
        {
            if (restarting != null) return;
            int existingPort = PlayerDiscovery.FindExistingDebugPort(active, activePort);
            if (existingPort > 0)
            {
                StartWorker(active.Select(p => p.Id).OrderBy(id => id).ToArray(), existingPort, requested);
                return;
            }
            Process first = null;
            DateTime firstStart = DateTime.MaxValue;
            foreach (var p in active)
            {
                DateTime t;
                if (PlayerDiscovery.TryGetStartTimeUtc(p, out t) && t < firstStart) { firstStart = t; first = p; }
            }
            string path;
            if (first == null || !PlayerDiscovery.TryGetMainModulePath(first, out path)) return;
            restartPath = path;
            attemptedPid = first.Id;
            attemptedStart = firstStart;
            restartRequested = requested;
            var candidates = new List<Process>();
            foreach (var candidate in active)
            {
                Process owned = null;
                try
                {
                    string candidatePath;
                    DateTime candidateStart;
                    if (!PlayerDiscovery.TryGetMainModulePath(candidate, out candidatePath) ||
                        !String.Equals(candidatePath, restartPath, StringComparison.OrdinalIgnoreCase) ||
                        !PlayerDiscovery.TryGetStartTimeUtc(candidate, out candidateStart)) continue;
                    owned = Process.GetProcessById(candidate.Id);
                    DateTime ownedStart;
                    if (PlayerDiscovery.TryGetStartTimeUtc(owned, out ownedStart) && ownedStart == candidateStart)
                    {
                        candidates.Add(owned);
                        owned = null;
                    }
                }
                catch (ArgumentException) { }
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
                finally { if (owned != null) owned.Dispose(); }
            }
            if (candidates.Count == 0) return;
            restarting = candidates;
            restartForced = false;
            restartAt = DateTime.UtcNow.AddMilliseconds(fastColdStart ? 550 : 2000);
            restartDeadline = restartAt.AddSeconds(4);
            SetInterval(100);
            reconnectItem.Visible = false;
            statusItem.Text = FormatStatus("正在重开网易云以接入");
            WriteLog("正在重开已验证的网易云客户端（" + PlayerDiscovery.PlayerVersionText(restartPath) + "）。");
            foreach (var candidate in restarting) CloseWindow(candidate);
        }

        static void CloseWindow(Process process)
        {
            try { if (!PlayerDiscovery.TryGetHasExited(process)) process.CloseMainWindow(); }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }

        void ContinueRestart()
        {
            if (restarting.All(PlayerDiscovery.TryGetHasExited))
            {
                bool elevated;
                var active = PlayerDiscovery.ActivePlayers(out elevated);
                try
                {
                    if (active.Count == 0)
                    {
                        bool req = restartRequested;
                        EndRestart();
                        player = restartPath;
                        StartWorker(null, AllocateFreePort(), req);
                        return;
                    }
                    int existingPort = PlayerDiscovery.FindExistingDebugPort(active, activePort);
                    if (existingPort > 0)
                    {
                        bool req = restartRequested;
                        EndRestart();
                        StartWorker(active.Select(p => p.Id).OrderBy(id => id).ToArray(), existingPort, req);
                        return;
                    }
                }
                finally { active.ForEach(process => process.Dispose()); }
            }
            if (!restartForced && DateTime.UtcNow >= restartAt)
            {
                restartForced = true;
                foreach (var process in restarting)
                {
                    try { if (!PlayerDiscovery.TryGetHasExited(process)) process.Kill(); }
                    catch (InvalidOperationException) { }
                    catch (System.ComponentModel.Win32Exception error) { WriteLog(error.Message); }
                }
            }
            if (DateTime.UtcNow >= restartDeadline)
            {
                bool req = restartRequested;
                EndRestart();
                deferredUntil = DateTime.UtcNow.AddSeconds(30);
                if (req) Notify("网易云仍在运行。请从托盘退出后再打开。");
                else WriteLog("网易云未能退出，已延后重试。");
            }
        }

        void EndRestart()
        {
            if (restarting == null) return;
            restarting.ForEach(process => process.Dispose());
            restarting = null;
        }

        static void FocusPlayer(List<Process> players)
        {
            var window = players.Select(PlayerDiscovery.TryGetMainWindowHandle).FirstOrDefault(handle => handle != IntPtr.Zero);
            if (window == IntPtr.Zero) return;
            ShowWindowAsync(window, IsIconic(window) ? 9 : 5);
            SetForegroundWindow(window);
        }

        void StartWorker(int[] existingPids, int port, bool requested)
        {
            bool fresh = existingPids == null || existingPids.Length == 0;
            if (fresh)
            {
                ownLaunch = DateTime.UtcNow;
                ownPid = 0;
                if (!PlayerDiscovery.IsSignedNetEase(player)) player = PlayerDiscovery.FindPlayer();
                WriteLog("启动网易云：" + player + "（版本 " + PlayerDiscovery.PlayerVersionText(player) + "），动态端口 127.0.0.1:" + port + "。");
            }
            else
            {
                WriteLog("接入已运行的网易云（PID " + String.Join(",", existingPids) + "），端口 127.0.0.1:" + port + "。");
            }
            activePort = port;
            userRequested = requested;
            lastCandidates = fresh ? "" : String.Join(",", existingPids);
            worker = new NativeWorker(root, player, port, existingPids, WriteLog, (tl, tr, bl, br) => corners.SetCornerColors(tl, tr, bl, br));
            reconnectItem.Visible = false;
            statusItem.Text = FormatStatus("正在接入网易云");
            SetInterval(500);
        }

        void FinishWorker()
        {
            bool failed = worker.Failed;
            string msg = worker.ErrorMessage;
            worker.Dispose();
            worker = null;
            if (failed)
            {
                consecutiveFailures = Math.Min(consecutiveFailures + 1, 6);
                int backoff = new[] { 2, 5, 15, 30, 60, 60, 60 }[consecutiveFailures];
                deferredUntil = DateTime.UtcNow.AddSeconds(backoff);
                if (userRequested) Notify(msg ?? "未能接入网易云，请查看 MeloLyrics.log。");
            }
            else
            {
                consecutiveFailures = 0;
                deferredUntil = DateTime.UtcNow.AddSeconds(2);
                WriteLog("网易云已退出，托盘继续监听。");
            }
            TrimWorkingSet();
        }

        void Notify(string message)
        {
            WriteLog(message);
            try { tray.ShowBalloonTip(4500, "MeloLyrics Windows", message, ToolTipIcon.Info); }
            catch { }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && !disposed)
            {
                activeCrashLog = null;
                this.corners.AttachLogger(null);
                SystemEvents.SessionEnding -= OnSessionEnding;
                timer.Dispose();
                EndRestart();
                tray.Visible = false;
                tray.Dispose();
                if (ownedIcon != null && ownedIcon != SystemIcons.Application) ownedIcon.Dispose();
                restorePage.Dispose();
                menu.Dispose();
                if (worker != null)
                {
                    worker.Stop(restoreOnExit);
                    worker.Dispose();
                    worker = null;
                }
                lock (logGate)
                {
                    disposed = true;
                    log.Dispose();
                }
            }
            base.Dispose(disposing);
        }
    }

    static int Fail(string message)
    {
        try
        {
            File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "MeloLyrics.log"),
                DateTime.Now.ToString("s") + " " + message + Environment.NewLine, new UTF8Encoding(false));
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        MessageBox.Show(message, "MeloLyrics Windows", MessageBoxButtons.OK, MessageBoxIcon.Information);
        return 1;
    }

    internal static string Quote(string value)
    {
        if (value == null) return "\"\"";
        var sb = new StringBuilder("\"");
        int backslashes = 0;
        foreach (char c in value)
        {
            if (c == '\\') { backslashes++; continue; }
            if (c == '"') { sb.Append('\\', backslashes * 2 + 1); sb.Append('"'); }
            else { if (backslashes > 0) sb.Append('\\', backslashes); sb.Append(c); }
            backslashes = 0;
        }
        if (backslashes > 0) sb.Append('\\', backslashes * 2);
        sb.Append('"');
        return sb.ToString();
    }
}
