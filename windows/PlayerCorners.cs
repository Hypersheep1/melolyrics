/**
 * [INPUT]: 网易云主窗句柄（OrpheusBrowserHost）、WinEvent 窗口事件钩子与页面回传的四角颜色。
 * [OUTPUT]: PlayerCorners 维护主窗的 18px 连续曲率圆角区域与四个 8-bit 抗锯齿分层角帽，全部 UI/GDI+ 操作强制切回 UI 线程并捕获异常。
 * [POS]: 由 Launcher 创建与销毁；几何与位图渲染委托给 SquircleGeometry.cs，进程签名校验委托给 PlayerDiscovery.cs。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

sealed class PlayerCorners : IDisposable
{
    const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
    const uint EVENT_SYSTEM_MOVESIZESTART = 0x000A;
    const uint EVENT_SYSTEM_MOVESIZEEND = 0x000B;
    const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
    const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
    const uint EVENT_OBJECT_SHOW = 0x8002;
    const uint EVENT_OBJECT_HIDE = 0x8003;
    const uint EVENT_OBJECT_REORDER = 0x8004;
    const uint EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
    const uint WINEVENT_OUTOFCONTEXT = 0x0000;

    const double CornerRadiusDip = 18.0;
    const double CornerSmooth = 0.6;
    const double InnerRgnExtraRadius = 2.6;
    const double HoleExtraRadius = 4.2;

    const int GW_HWNDPREV = 3;
    const int GWL_EXSTYLE = -20;
    const int WS_EX_TOPMOST = 0x00000008;
    const int WS_EX_TRANSPARENT = 0x00000020;
    const int WS_EX_TOOLWINDOW = 0x00000080;
    const int WS_EX_LAYERED = 0x00080000;
    const int WS_EX_NOACTIVATE = 0x08000000;
    const int WS_POPUP = unchecked((int)0x80000000);
    const int SW_HIDE = 0;
    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_NOACTIVATE = 0x0010;
    const uint SWP_SHOWWINDOW = 0x0040;
    const uint SWP_NOOWNERZORDER = 0x0200;
    const int WM_NCHITTEST = 0x0084;
    const int HTTRANSPARENT = -1;

    static readonly IntPtr HWND_TOP = new IntPtr(0);
    static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

    readonly SynchronizationContext uiContext;
    readonly int uiThreadId;
    readonly WinEventDelegate hookCallback;
    public event Action PlayerWindowAppeared;
    Action<string> logger;
    DateTime lastErrorLogUtc = DateTime.MinValue;
    readonly CornerCapWindow[] caps = new CornerCapWindow[4];
    readonly Color[] cornerColors = {
        Color.FromArgb(29, 30, 35),
        Color.FromArgb(29, 30, 35),
        Color.FromArgb(29, 30, 35),
        Color.FromArgb(29, 30, 35)
    };
    readonly System.Windows.Forms.Timer settleTimer;
    int settleStage;

    IntPtr fgHook, moveHook, minHook, objHook, locHook;
    IntPtr window, applied;
    uint owner;
    Region original;
    Size originalSize, appliedSize;
    Rect lastBounds;
    int lastDpi, capDpi, capSize;
    int? oldBorder, oldCorner;
    bool dpiApiAvailable = true;
    bool inMoveSize;
    bool capsVisible;
    bool colorsDirty = true;
    volatile bool disposed;

    delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct WindowPlacement
    {
        public int length, flags, showCmd;
        public SquircleGeometry.PointInt ptMinPosition, ptMaxPosition;
        public Rect rcNormalPosition;
    }

    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr w, int attr, out int value, int bytes);
    [DllImport("dwmapi")] static extern int DwmSetWindowAttribute(IntPtr w, int attr, ref int value, int bytes);
    [DllImport("user32")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, WinEventDelegate proc, uint pid, uint tid, uint flags);
    [DllImport("user32")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
    [DllImport("user32")] static extern bool IsWindow(IntPtr w);
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr w, out Rect rect);
    [DllImport("user32")] static extern bool GetWindowPlacement(IntPtr w, ref WindowPlacement lpwndpl);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32")] static extern bool IsZoomed(IntPtr w);
    [DllImport("user32")] static extern bool IsIconic(IntPtr w);
    [DllImport("user32")] static extern uint GetDpiForWindow(IntPtr w);
    [DllImport("user32")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern int GetWindowRgn(IntPtr w, IntPtr region);
    [DllImport("user32")] static extern int SetWindowRgn(IntPtr w, IntPtr region, bool redraw);
    [DllImport("user32")] static extern IntPtr GetWindow(IntPtr hWnd, int uCmd);
    [DllImport("user32")] static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32")] static extern IntPtr BeginDeferWindowPos(int nNumWindows);
    [DllImport("user32")] static extern IntPtr DeferWindowPos(IntPtr hWinPosInfo, IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint uFlags);
    [DllImport("user32")] static extern bool EndDeferWindowPos(IntPtr hWinPosInfo);
    [DllImport("gdi32")] static extern IntPtr CreateRectRgn(int x, int y, int right, int bottom);
    [DllImport("gdi32")] static extern int CombineRgn(IntPtr dest, IntPtr a, IntPtr b, int mode);
    [DllImport("gdi32")] static extern bool EqualRgn(IntPtr a, IntPtr b);
    [DllImport("gdi32")] static extern int GetRgnBox(IntPtr hrgn, out Rect lprc);
    [DllImport("gdi32")] static extern bool DeleteObject(IntPtr obj);

    sealed class CornerCapWindow : NativeWindow, IDisposable
    {
        public CornerCapWindow()
        {
            var cp = new CreateParams {
                Style = WS_POPUP,
                ExStyle = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                X = -32000, Y = -32000, Width = 1, Height = 1
            };
            CreateHandle(cp);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCHITTEST)
            {
                m.Result = (IntPtr)HTTRANSPARENT;
                return;
            }
            base.WndProc(ref m);
        }

        public void Dispose()
        {
            if (Handle != IntPtr.Zero) DestroyHandle();
        }
    }

    public PlayerCorners()
    {
        uiThreadId = Thread.CurrentThread.ManagedThreadId;
        if (SynchronizationContext.Current == null)
            SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
        uiContext = SynchronizationContext.Current;
        for (int i = 0; i < 4; i++) caps[i] = new CornerCapWindow();
        settleTimer = new System.Windows.Forms.Timer { Interval = 80 };
        settleTimer.Tick += (s, e) => {
            try
            {
                settleTimer.Stop();
                if (disposed || inMoveSize) return;
                SafeUpdate(true);
                if (settleStage == 1)
                {
                    settleStage = 2;
                    settleTimer.Interval = 220;
                    settleTimer.Start();
                }
                else settleStage = 0;
            }
            catch (Exception ex) { LogThrottled("圆角停稳更新异常", ex); }
        };
        hookCallback = OnWinEvent;
        fgHook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, hookCallback, 0, 0, WINEVENT_OUTOFCONTEXT);
        moveHook = SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND, IntPtr.Zero, hookCallback, 0, 0, WINEVENT_OUTOFCONTEXT);
        minHook = SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, IntPtr.Zero, hookCallback, 0, 0, WINEVENT_OUTOFCONTEXT);
        objHook = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_REORDER, IntPtr.Zero, hookCallback, 0, 0, WINEVENT_OUTOFCONTEXT);
        locHook = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, hookCallback, 0, 0, WINEVENT_OUTOFCONTEXT);
        Refresh();
    }

    public void AttachLogger(Action<string> log)
    {
        logger = log;
    }

    void LogThrottled(string context, Exception ex)
    {
        var log = logger;
        if (log == null || ex == null) return;
        DateTime now = DateTime.UtcNow;
        if ((now - lastErrorLogUtc).TotalSeconds < 10) return;
        lastErrorLogUtc = now;
        try { log(context + "：" + ex.GetType().Name + ": " + ex.Message); }
        catch { }
    }

    public void SetCornerColors(Color tl, Color tr, Color bl, Color br)
    {
        if (disposed) return;
        Action apply = () => {
            if (disposed) return;
            try
            {
                Color[] incoming = { tl, tr, bl, br };
                bool changed = false;
                for (int i = 0; i < 4; i++)
                {
                    if (cornerColors[i].ToArgb() != incoming[i].ToArgb())
                    {
                        cornerColors[i] = incoming[i];
                        changed = true;
                    }
                }
                if (!changed) return;
                colorsDirty = true;
                if (window != IntPtr.Zero && capsVisible && !inMoveSize)
                {
                    IntPtr prior = EnterPerMonitorDpi();
                    try { RenderCaps(lastDpi > 0 ? lastDpi : 96, lastBounds); }
                    finally { LeavePerMonitorDpi(prior); }
                }
            }
            catch (Exception ex) { LogThrottled("更新角帽颜色异常", ex); }
        };
        if (Thread.CurrentThread.ManagedThreadId == uiThreadId) apply();
        else if (uiContext != null) uiContext.Post(_ => apply(), null);
    }

    bool IsOwnCap(IntPtr hwnd)
    {
        for (int i = 0; i < 4; i++) if (caps[i] != null && caps[i].Handle == hwnd) return true;
        return false;
    }

    void ScheduleSettle()
    {
        if (disposed) return;
        settleTimer.Stop();
        settleStage = 1;
        settleTimer.Interval = 80;
        settleTimer.Start();
    }

    static bool IsMinimizedOrTransient(IntPtr w, Rect rect)
    {
        if (IsIconic(w) || !IsWindowVisible(w)) return true;
        int width = rect.Right - rect.Left;
        int height = rect.Bottom - rect.Top;
        if (width < 260 || height < 180 || rect.Left <= -16000 || rect.Top <= -16000) return true;
        var wp = new WindowPlacement { length = Marshal.SizeOf(typeof(WindowPlacement)) };
        if (GetWindowPlacement(w, ref wp) && (wp.showCmd == 2 || wp.showCmd == 0))
            return true;
        return false;
    }

    static bool IsFullScreenBounds(IntPtr w, Rectangle bounds)
    {
        try { return bounds == Screen.FromHandle(w).Bounds; }
        catch { return false; }
    }

    bool TargetStillAlive()
    {
        if (window == IntPtr.Zero || !IsWindow(window)) return false;
        uint pid;
        return GetWindowThreadProcessId(window, out pid) != 0 && pid == owner;
    }

    static bool IsOrpheusHost(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero) return false;
        var sb = new StringBuilder(32);
        return GetClassName(hwnd, sb, sb.Capacity) > 0 && String.Equals(sb.ToString(), "OrpheusBrowserHost", StringComparison.Ordinal);
    }

    public void SyncIfNeeded()
    {
        if (disposed || inMoveSize) return;
        IntPtr prior = EnterPerMonitorDpi();
        try
        {
            if (!TargetStillAlive()) { SafeUpdate(true); return; }
            Rect rect;
            if (!GetWindowRect(window, out rect) || IsMinimizedOrTransient(window, rect)) { HideCaps(); return; }
            var bounds = Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
            if (IsZoomed(window) || IsFullScreenBounds(window, bounds)) { Restore(); return; }
            if (applied == IntPtr.Zero || appliedSize != bounds.Size || !capsVisible ||
                rect.Left != lastBounds.Left || rect.Top != lastBounds.Top)
            {
                SafeUpdate(true);
            }
        }
        catch (Exception ex) { LogThrottled("同步圆角状态异常", ex); }
        finally { LeavePerMonitorDpi(prior); }
    }

    void OnWinEvent(IntPtr hook, uint evt, IntPtr hwnd, int idObject, int idChild, uint tid, uint time)
    {
        if (disposed || idObject != 0 || IsOwnCap(hwnd)) return;
        try { HandleWinEvent(evt, hwnd); }
        catch (Exception ex) { LogThrottled("窗口事件回调异常", ex); }
    }

    void HandleWinEvent(uint evt, IntPtr hwnd)
    {
        if (evt == EVENT_SYSTEM_MOVESIZESTART)
        {
            if (hwnd == window) { inMoveSize = true; HideCaps(); }
            return;
        }
        if (evt == EVENT_SYSTEM_MOVESIZEEND)
        {
            if (hwnd == window) { inMoveSize = false; SafeUpdate(true); ScheduleSettle(); }
            return;
        }
        if (evt == EVENT_SYSTEM_MINIMIZESTART || evt == EVENT_OBJECT_HIDE)
        {
            if (hwnd == window) HideCaps();
            return;
        }
        if (evt == EVENT_SYSTEM_MINIMIZEEND || evt == EVENT_OBJECT_SHOW)
        {
            bool isHost = hwnd == window || IsOrpheusHost(hwnd);
            if (isHost && evt == EVENT_OBJECT_SHOW && PlayerWindowAppeared != null)
                PlayerWindowAppeared();
            if (isHost || !TargetStillAlive()) { SafeUpdate(true); ScheduleSettle(); }
            return;
        }
        if (evt == EVENT_OBJECT_LOCATIONCHANGE)
        {
            if (hwnd != window || inMoveSize) return;
            if (!TargetStillAlive()) { SafeUpdate(true); return; }
            IntPtr prior = EnterPerMonitorDpi();
            try
            {
                Rect rect;
                if (!GetWindowRect(window, out rect) || IsMinimizedOrTransient(window, rect)) { HideCaps(); return; }
                var sz = new Size(rect.Right - rect.Left, rect.Bottom - rect.Top);
                bool moved = rect.Left != lastBounds.Left || rect.Top != lastBounds.Top;
                bool resized = sz != appliedSize;
                if (!resized && capsVisible)
                {
                    if (moved) { lastBounds = rect; PositionCaps(rect); }
                    return;
                }
                if (resized) HideCaps();
                SafeUpdate(true);
                ScheduleSettle();
            }
            finally { LeavePerMonitorDpi(prior); }
            return;
        }
        if (evt == EVENT_SYSTEM_FOREGROUND || evt == EVENT_OBJECT_REORDER)
        {
            if (evt == EVENT_SYSTEM_FOREGROUND && IsOrpheusHost(hwnd) && PlayerWindowAppeared != null)
                PlayerWindowAppeared();
            if (!TargetStillAlive())
            {
                if (evt == EVENT_SYSTEM_FOREGROUND) { SafeUpdate(true); ScheduleSettle(); }
                else HideCaps();
                return;
            }
            if (!inMoveSize)
            {
                IntPtr prior = EnterPerMonitorDpi();
                try
                {
                    Rect rect;
                    if (!GetWindowRect(window, out rect) || IsMinimizedOrTransient(window, rect)) HideCaps();
                    else if (capsVisible) PositionCaps(rect);
                    else if (evt == EVENT_SYSTEM_FOREGROUND) { SafeUpdate(true); ScheduleSettle(); }
                }
                finally { LeavePerMonitorDpi(prior); }
            }
            return;
        }
        SafeUpdate(true);
    }

    public void Refresh()
    {
        if (!disposed) SafeUpdate(true);
    }

    void SetFrameAttribute(int attr, int value, ref int? saved)
    {
        int current;
        if (saved.HasValue) return;
        if (DwmGetWindowAttribute(window, attr, out current, 4) != 0)
        {
            if (attr != 34) return;
            current = -1;
        }
        if (current != value && DwmSetWindowAttribute(window, attr, ref value, 4) == 0) saved = current;
    }

    void RestoreAttribute(int attr, int ours, ref int? saved)
    {
        int current;
        if (saved.HasValue && (DwmGetWindowAttribute(window, attr, out current, 4) == 0 ? current == ours : attr == 34))
        {
            int value = saved.Value;
            DwmSetWindowAttribute(window, attr, ref value, 4);
        }
        saved = null;
    }

    static bool Official(uint pid)
    {
        try
        {
            using (var p = Process.GetProcessById((int)pid))
            {
                string path;
                return PlayerDiscovery.TryGetMainModulePath(p, out path) && PlayerDiscovery.IsSignedNetEase(path);
            }
        }
        catch { return false; }
    }

    IntPtr EnterPerMonitorDpi()
    {
        if (!dpiApiAvailable) return IntPtr.Zero;
        try { return SetThreadDpiAwarenessContext(new IntPtr(-4)); }
        catch (EntryPointNotFoundException) { dpiApiAvailable = false; return IntPtr.Zero; }
    }

    void LeavePerMonitorDpi(IntPtr prior)
    {
        if (!dpiApiAvailable || prior == IntPtr.Zero) return;
        try { SetThreadDpiAwarenessContext(prior); }
        catch (EntryPointNotFoundException) { dpiApiAvailable = false; }
    }

    int WindowDpi(IntPtr w)
    {
        if (!dpiApiAvailable) return 96;
        try
        {
            int dpi = (int)GetDpiForWindow(w);
            return dpi > 0 ? dpi : 96;
        }
        catch (EntryPointNotFoundException) { dpiApiAvailable = false; return 96; }
    }

    IntPtr FindMainPlayerWindow(out uint foundPid)
    {
        IntPtr best = IntPtr.Zero;
        uint bestPid = 0;
        long bestArea = -1;
        IntPtr cursor = IntPtr.Zero;
        while ((cursor = FindWindowEx(IntPtr.Zero, cursor, "OrpheusBrowserHost", null)) != IntPtr.Zero)
        {
            uint pid;
            GetWindowThreadProcessId(cursor, out pid);
            if (pid == 0 || !Official(pid) || !IsWindowVisible(cursor)) continue;
            Rect r;
            if (!GetWindowRect(cursor, out r) || IsMinimizedOrTransient(cursor, r)) continue;
            long area = Math.Max(0L, r.Right - r.Left) * Math.Max(0L, r.Bottom - r.Top);
            if (best == IntPtr.Zero || area > bestArea) { best = cursor; bestPid = pid; bestArea = area; }
        }
        foundPid = bestPid;
        return best;
    }

    void RenderCaps(int dpi, Rect bounds)
    {
        double radiusPx = CornerRadiusDip * dpi / 96.0;
        int sz = Math.Max(32, (int)Math.Ceiling((radiusPx + HoleExtraRadius + 2.0) * (1.0 + CornerSmooth)) + 4);
        capDpi = dpi;
        capSize = sz;
        colorsDirty = false;
        for (int idx = 0; idx < 4; idx++)
        {
            if (caps[idx] == null || caps[idx].Handle == IntPtr.Zero) continue;
            int dstX = (idx == 0 || idx == 2) ? bounds.Left : bounds.Right - sz;
            int dstY = (idx == 0 || idx == 1) ? bounds.Top : bounds.Bottom - sz;
            SquircleGeometry.RenderCornerCap(caps[idx].Handle, idx, sz, radiusPx, HoleExtraRadius, CornerSmooth, cornerColors[idx], dstX, dstY);
        }
    }

    IntPtr ComputeInsertAfter(IntPtr target)
    {
        bool targetTopMost = (GetWindowLong(target, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
        IntPtr cursor = GetWindow(target, GW_HWNDPREV);
        while (cursor != IntPtr.Zero && IsOwnCap(cursor)) cursor = GetWindow(cursor, GW_HWNDPREV);
        if (cursor == IntPtr.Zero) return targetTopMost ? HWND_TOP : HWND_NOTOPMOST;
        if (!targetTopMost && (GetWindowLong(cursor, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0) return HWND_NOTOPMOST;
        return cursor;
    }

    void PositionCaps(Rect bounds)
    {
        if (window == IntPtr.Zero || capSize <= 0 || inMoveSize) return;
        IntPtr insertAfter = ComputeInsertAfter(window);
        IntPtr hdwp = BeginDeferWindowPos(4);
        if (hdwp == IntPtr.Zero) return;
        uint flags = SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER;
        int[,] coords = {
            { bounds.Left, bounds.Top },
            { bounds.Right - capSize, bounds.Top },
            { bounds.Left, bounds.Bottom - capSize },
            { bounds.Right - capSize, bounds.Bottom - capSize }
        };
        for (int i = 0; i < 4; i++)
        {
            if (caps[i] == null || caps[i].Handle == IntPtr.Zero) continue;
            hdwp = DeferWindowPos(hdwp, caps[i].Handle, insertAfter, coords[i, 0], coords[i, 1], 0, 0, flags);
            if (hdwp == IntPtr.Zero) break;
        }
        if (hdwp != IntPtr.Zero) EndDeferWindowPos(hdwp);
        capsVisible = true;
    }

    void HideCaps()
    {
        if (!capsVisible) return;
        capsVisible = false;
        for (int i = 0; i < 4; i++)
            if (caps[i] != null && caps[i].Handle != IntPtr.Zero) ShowWindow(caps[i].Handle, SW_HIDE);
    }

    void SafeUpdate(bool redraw)
    {
        try { Update(redraw); }
        catch (Exception ex) { LogThrottled("更新主窗圆角异常", ex); }
    }

    void Update(bool redraw)
    {
        IntPtr prior = EnterPerMonitorDpi();
        try
        {
            uint pid;
            IntPtr w = FindMainPlayerWindow(out pid);
            if (w == IntPtr.Zero)
            {
                HideCaps();
                if (window != IntPtr.Zero)
                {
                    uint currentPid;
                    if (GetWindowThreadProcessId(window, out currentPid) == 0 || currentPid != owner)
                    {
                        Restore();
                        window = IntPtr.Zero;
                        owner = 0;
                    }
                }
                return;
            }
            if (w != window || pid != owner) { Restore(); window = w; owner = pid; }
            Rect rect;
            if (!GetWindowRect(w, out rect) || IsMinimizedOrTransient(w, rect)) { HideCaps(); return; }
            var bounds = Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
            if (IsZoomed(w) || IsFullScreenBounds(w, bounds)) { Restore(); return; }

            lastBounds = rect;
            int dpi = WindowDpi(w);
            bool needRegion = true;
            if (applied != IntPtr.Zero && appliedSize == bounds.Size && dpi == lastDpi)
            {
                if (inMoveSize) return;
                IntPtr probe = CreateRectRgn(0, 0, 0, 0);
                try
                {
                    if (GetWindowRgn(w, probe) != 0 && EqualRgn(applied, probe)) needRegion = false;
                }
                finally { DeleteObject(probe); }
            }

            if (needRegion)
            {
                IntPtr current = CreateRectRgn(0, 0, 0, 0);
                try
                {
                    bool has = GetWindowRgn(w, current) != 0;
                    bool ours = has && applied != IntPtr.Zero && EqualRgn(applied, current);
                    if (!ours)
                    {
                        bool validOriginal = false;
                        if (has)
                        {
                            Rect rbox;
                            if (GetRgnBox(current, out rbox) != 0)
                                validOriginal = (rbox.Right - rbox.Left) >= bounds.Width - 24 && (rbox.Bottom - rbox.Top) >= bounds.Height - 24;
                        }
                        if (validOriginal)
                        {
                            if (original != null) original.Dispose();
                            original = Region.FromHrgn(current);
                            originalSize = bounds.Size;
                        }
                        else if (!has && original != null) { original.Dispose(); original = null; }
                    }
                    double radiusPx = CornerRadiusDip * dpi / 96.0;
                    IntPtr squircle = SquircleGeometry.CreateSquircleRgn(bounds.Width, bounds.Height, radiusPx + InnerRgnExtraRadius, CornerSmooth);
                    if (squircle == IntPtr.Zero) return;
                    IntPtr baseRegion = OriginalAt(bounds.Size);
                    if (baseRegion != IntPtr.Zero)
                    {
                        Rect bbox;
                        if (GetRgnBox(baseRegion, out bbox) != 0 &&
                            (bbox.Right - bbox.Left) >= bounds.Width - 24 &&
                            (bbox.Bottom - bbox.Top) >= bounds.Height - 24)
                            CombineRgn(squircle, squircle, baseRegion, 1);
                        DeleteObject(baseRegion);
                    }
                    CombineRgn(current, squircle, IntPtr.Zero, 5);
                    if (SetWindowRgn(w, squircle, redraw) == 0) { DeleteObject(squircle); return; }
                    if (applied != IntPtr.Zero) DeleteObject(applied);
                    SetFrameAttribute(34, unchecked((int)0xfffffffe), ref oldBorder);
                    SetFrameAttribute(33, 1, ref oldCorner);
                    applied = current; current = IntPtr.Zero; appliedSize = bounds.Size; lastDpi = dpi;
                }
                finally { if (current != IntPtr.Zero) DeleteObject(current); }
            }

            if (!inMoveSize)
            {
                if (capDpi != dpi || colorsDirty) RenderCaps(dpi, rect);
                PositionCaps(rect);
            }
        }
        finally { LeavePerMonitorDpi(prior); }
    }

    IntPtr OriginalAt(Size size)
    {
        if (original == null || originalSize.Width <= 0 || originalSize.Height <= 0 || size.Width <= 0 || size.Height <= 0)
            return IntPtr.Zero;
        using (var r = original.Clone())
        using (var g = Graphics.FromHwnd(IntPtr.Zero))
        using (var scale = new Matrix())
        {
            scale.Scale((float)size.Width / originalSize.Width, (float)size.Height / originalSize.Height);
            r.Transform(scale);
            return r.GetHrgn(g);
        }
    }

    void Restore()
    {
        HideCaps();
        uint pid;
        if (applied != IntPtr.Zero && GetWindowThreadProcessId(window, out pid) != 0 && pid == owner)
        {
            RestoreAttribute(34, unchecked((int)0xfffffffe), ref oldBorder);
            RestoreAttribute(33, 1, ref oldCorner);
            IntPtr current = CreateRectRgn(0, 0, 0, 0);
            bool hasCurrent = GetWindowRgn(window, current) != 0;
            bool shouldRestore = hasCurrent && (EqualRgn(current, applied) || IsZoomed(window));
            if (!shouldRestore && hasCurrent)
            {
                Rect cbox;
                if (GetRgnBox(current, out cbox) != 0 &&
                    (cbox.Right - cbox.Left) == appliedSize.Width &&
                    (cbox.Bottom - cbox.Top) == appliedSize.Height)
                    shouldRestore = true;
            }
            if (shouldRestore)
            {
                Size size = appliedSize;
                if (!IsIconic(window))
                {
                    Rect rect;
                    if (GetWindowRect(window, out rect) && rect.Right > rect.Left && rect.Bottom > rect.Top)
                        size = new Size(rect.Right - rect.Left, rect.Bottom - rect.Top);
                }
                IntPtr saved = IsZoomed(window) ? IntPtr.Zero : OriginalAt(size);
                if (SetWindowRgn(window, saved, true) == 0 && saved != IntPtr.Zero) DeleteObject(saved);
            }
            DeleteObject(current);
        }
        oldCorner = null; oldBorder = null;
        if (applied != IntPtr.Zero) { DeleteObject(applied); applied = IntPtr.Zero; }
        if (original != null) { original.Dispose(); original = null; }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        try { settleTimer.Dispose(); } catch { }
        if (fgHook != IntPtr.Zero) { UnhookWinEvent(fgHook); fgHook = IntPtr.Zero; }
        if (moveHook != IntPtr.Zero) { UnhookWinEvent(moveHook); moveHook = IntPtr.Zero; }
        if (minHook != IntPtr.Zero) { UnhookWinEvent(minHook); minHook = IntPtr.Zero; }
        if (objHook != IntPtr.Zero) { UnhookWinEvent(objHook); objHook = IntPtr.Zero; }
        if (locHook != IntPtr.Zero) { UnhookWinEvent(locHook); locHook = IntPtr.Zero; }
        IntPtr prior = EnterPerMonitorDpi();
        try { Restore(); }
        catch { }
        finally { LeavePerMonitorDpi(prior); }
        for (int i = 0; i < 4; i++)
        {
            if (caps[i] != null) { try { caps[i].Dispose(); } catch { } caps[i] = null; }
        }
    }
}
