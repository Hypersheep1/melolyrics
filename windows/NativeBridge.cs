/**
 * [INPUT]: 网易云本机调试端口（127.0.0.1）、windows/page-bundle.js 注入模板、LoopbackFontServer 字体列表与 WindowsUpdater 状态回调。
 * [OUTPUT]: CdpPageSession 经 ClientWebSocket 注入页面、桥接 hlUpdateRequest 与 window.__hlUpdate 版本状态，并记录模块失败与渲染进程崩溃（Inspector.targetCrashed）；NativeWorker 管理会话生命周期与网易云异常退出码诊断。
 * [POS]: 进程内零 Node CDP 桥接层，由 Launcher.PlayerTray 调度；字体与圆角色彩服务已拆至 LoopbackFontServer.cs。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

sealed class RetryableCdpException : Exception
{
    public RetryableCdpException(string message) : base(message) { }
}

sealed class CdpPageSession : IDisposable
{
    readonly ClientWebSocket socket = new ClientWebSocket();
    readonly SemaphoreSlim sendLock = new SemaphoreSlim(1, 1);
    readonly ConcurrentDictionary<int, TaskCompletionSource<Dictionary<string, object>>> pending =
        new ConcurrentDictionary<int, TaskCompletionSource<Dictionary<string, object>>>();
    readonly CancellationTokenSource cts = new CancellationTokenSource();
    readonly Action<string> log;
    readonly Action<CdpPageSession, string> onUpdateRequest;
    int serial;
    string registrationId;
    volatile bool disposed;

    public bool IsOpen { get { return !disposed && socket.State == WebSocketState.Open; } }

    CdpPageSession(Action<string> log, Action<CdpPageSession, string> onUpdateRequest)
    {
        this.log = log;
        this.onUpdateRequest = onUpdateRequest;
        socket.Options.Proxy = null;
        socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(30);
    }

    public static async Task<CdpPageSession> AttachAsync(Uri wsUri, string pageSource, Action<string> log, CancellationToken ct, Action<CdpPageSession, string> onUpdateRequest = null, string initialUpdateJson = null)
    {
        var session = new CdpPageSession(log, onUpdateRequest);
        bool canRetry = true;
        try
        {
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct))
            {
                timeout.CancelAfter(3000);
                try { await session.socket.ConnectAsync(wsUri, timeout.Token).ConfigureAwait(false); }
                catch (OperationCanceledException) { throw new RetryableCdpException("连接 DevTools 超时"); }
                catch (WebSocketException ex) { throw new RetryableCdpException("无法连接 DevTools：" + ex.Message); }
            }
            var unused = Task.Run(() => session.ReceiveLoopAsync(session.cts.Token));

            await session.SendAsync("Page.enable", new Dictionary<string, object>(), canRetry, ct).ConfigureAwait(false);
            await session.SendAsync("Runtime.enable", new Dictionary<string, object>(), canRetry, ct).ConfigureAwait(false);
            try { await session.SendAsync("Inspector.enable", new Dictionary<string, object>(), false, ct).ConfigureAwait(false); }
            catch { }
            await session.SendAsync("Runtime.addBinding", new Dictionary<string, object> { { "name", "hlModuleFailed" } }, canRetry, ct).ConfigureAwait(false);
            await session.SendAsync("Runtime.addBinding", new Dictionary<string, object> { { "name", "hlUpdateRequest" } }, canRetry, ct).ConfigureAwait(false);

            canRetry = false;
            var reg = await session.SendAsync("Page.addScriptToEvaluateOnNewDocument",
                new Dictionary<string, object> { { "source", pageSource } }, false, ct).ConfigureAwait(false);
            object idObj;
            if (reg != null && reg.TryGetValue("identifier", out idObj))
                session.registrationId = idObj as string;

            var eval = await session.SendAsync("Runtime.evaluate",
                new Dictionary<string, object> { { "expression", pageSource }, { "returnByValue", true } }, false, ct).ConfigureAwait(false);
            object exDetails;
            if (eval != null && eval.TryGetValue("exceptionDetails", out exDetails) && exDetails != null)
                throw new Exception("页面脚本无法解析：" + FormatExceptionDetails(exDetails));
            if (!String.IsNullOrEmpty(initialUpdateJson))
                session.PushUpdateStatus(initialUpdateJson);
            return session;
        }
        catch
        {
            session.Dispose();
            throw;
        }
    }

    public void PushUpdateStatus(string statusJson)
    {
        if (!IsOpen || String.IsNullOrEmpty(statusJson)) return;
        string expr = "window.__hlUpdate&&window.__hlUpdate(" + statusJson + ")";
        Task.Run(async () => {
            try
            {
                if (!IsOpen) return;
                await SendAsync("Runtime.evaluate",
                    new Dictionary<string, object> { { "expression", expr } }, false, cts.Token).ConfigureAwait(false);
            }
            catch { }
        });
    }

    static string FormatExceptionDetails(object detailsObj)
    {
        var dict = detailsObj as Dictionary<string, object>;
        if (dict == null) return detailsObj.ToString();
        object exObj;
        if (dict.TryGetValue("exception", out exObj))
        {
            var exDict = exObj as Dictionary<string, object>;
            object desc;
            if (exDict != null && exDict.TryGetValue("description", out desc) && desc != null) return desc.ToString();
        }
        object text;
        return dict.TryGetValue("text", out text) && text != null ? text.ToString() : "未知脚本错误";
    }

    public async Task RestorePageAsync()
    {
        if (!IsOpen) return;
        try
        {
            using (var timeout = new CancellationTokenSource(2500))
            {
                if (!String.IsNullOrEmpty(registrationId))
                {
                    await SendAsync("Page.removeScriptToEvaluateOnNewDocument",
                        new Dictionary<string, object> { { "identifier", registrationId } }, false, timeout.Token).ConfigureAwait(false);
                }
                await SendAsync("Page.reload", new Dictionary<string, object>(), false, timeout.Token).ConfigureAwait(false);
            }
        }
        catch { }
    }

    async Task<Dictionary<string, object>> SendAsync(string method, Dictionary<string, object> parameters, bool retryable, CancellationToken ct)
    {
        int id = Interlocked.Increment(ref serial);
        var tcs = new TaskCompletionSource<Dictionary<string, object>>(TaskCreationOptions.RunContinuationsAsynchronously);
        pending[id] = tcs;
        var serializer = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        string payload = serializer.Serialize(new Dictionary<string, object> {
            { "id", id },
            { "method", method },
            { "params", parameters }
        });
        byte[] bytes = Encoding.UTF8.GetBytes(payload);
        try
        {
            bool locked = false;
            try
            {
                await sendLock.WaitAsync(ct).ConfigureAwait(false);
                locked = true;
                await socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
            }
            catch (ObjectDisposedException) { throw new RetryableCdpException("DevTools 连接已关闭"); }
            finally
            {
                if (locked)
                {
                    try { sendLock.Release(); }
                    catch (ObjectDisposedException) { }
                }
            }

            var delayTask = Task.Delay(3000, ct);
            var completed = await Task.WhenAny(tcs.Task, delayTask).ConfigureAwait(false);
            if (completed != tcs.Task)
            {
                string msg = method + " 超时";
                throw retryable ? (Exception)new RetryableCdpException(msg) : new Exception(msg);
            }
            return await tcs.Task.ConfigureAwait(false);
        }
        finally
        {
            TaskCompletionSource<Dictionary<string, object>> removed;
            pending.TryRemove(id, out removed);
        }
    }

    async Task ReceiveLoopAsync(CancellationToken ct)
    {
        var buffer = new byte[16384];
        var serializer = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        try
        {
            while (!ct.IsCancellationRequested && socket.State == WebSocketState.Open)
            {
                using (var ms = new MemoryStream())
                {
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), ct).ConfigureAwait(false);
                        if (result.MessageType == WebSocketMessageType.Close) return;
                        if (result.Count > 0) ms.Write(buffer, 0, result.Count);
                    } while (!result.EndOfMessage);

                    if (result.MessageType != WebSocketMessageType.Text) continue;
                    string json = Encoding.UTF8.GetString(ms.ToArray());
                    var msg = serializer.DeserializeObject(json) as Dictionary<string, object>;
                    if (msg == null) continue;

                    object methodObj;
                    string methodName = msg.TryGetValue("method", out methodObj) ? methodObj as string : null;
                    if (String.Equals(methodName, "Inspector.targetCrashed", StringComparison.Ordinal))
                    {
                        log("检测到网易云渲染进程崩溃（Inspector.targetCrashed）。");
                        continue;
                    }
                    if (String.Equals(methodName, "Runtime.bindingCalled", StringComparison.Ordinal))
                    {
                        object paramsObj;
                        var p = msg.TryGetValue("params", out paramsObj) ? paramsObj as Dictionary<string, object> : null;
                        object nameObj, payloadObj;
                        if (p != null && p.TryGetValue("name", out nameObj) &&
                            p.TryGetValue("payload", out payloadObj) && payloadObj != null)
                        {
                            string bindingName = nameObj as string;
                            if (String.Equals(bindingName, "hlModuleFailed", StringComparison.Ordinal))
                            {
                                string text = payloadObj.ToString().Replace('\r', ' ').Replace('\n', ' ');
                                if (text.Length > 540) text = text.Substring(0, 540);
                                log(text);
                            }
                            else if (String.Equals(bindingName, "hlUpdateRequest", StringComparison.Ordinal) && onUpdateRequest != null)
                            {
                                string payloadText = payloadObj.ToString();
                                var unused = Task.Run(() => {
                                    try { onUpdateRequest(this, payloadText); }
                                    catch { }
                                });
                            }
                        }
                        continue;
                    }

                    object idObj;
                    if (msg.TryGetValue("id", out idObj) && idObj != null)
                    {
                        int id = Convert.ToInt32(idObj);
                        TaskCompletionSource<Dictionary<string, object>> tcs;
                        if (pending.TryRemove(id, out tcs))
                        {
                            object errObj;
                            if (msg.TryGetValue("error", out errObj) && errObj != null)
                            {
                                var errDict = errObj as Dictionary<string, object>;
                                object errMsg;
                                string text = errDict != null && errDict.TryGetValue("message", out errMsg) && errMsg != null
                                    ? errMsg.ToString() : "CDP 错误";
                                tcs.TrySetException(new Exception(text));
                            }
                            else
                            {
                                object resObj;
                                msg.TryGetValue("result", out resObj);
                                tcs.TrySetResult(resObj as Dictionary<string, object>);
                            }
                        }
                    }
                }
            }
        }
        catch (OperationCanceledException) { }
        catch (ObjectDisposedException) { }
        catch (WebSocketException ex)
        {
            if (!disposed && !ct.IsCancellationRequested) log("DevTools 连接中断：" + ex.Message);
        }
        catch (Exception ex)
        {
            if (!disposed && !ct.IsCancellationRequested) log("DevTools 接收异常：" + ex.GetType().Name + ": " + ex.Message);
        }
        finally
        {
            foreach (var kv in pending)
                kv.Value.TrySetException(new RetryableCdpException("DevTools 连接已关闭"));
            pending.Clear();
        }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        try { cts.Cancel(); } catch { }
        try { socket.Abort(); } catch { }
        try { socket.Dispose(); } catch { }
        try { cts.Dispose(); } catch { }
    }
}

sealed class NativeWorker : IDisposable
{
    static readonly Regex PageSocketPath = new Regex(@"^/devtools/page/[a-z0-9-]+$", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    static string cachedTemplate;

    readonly string root;
    readonly string exePath;
    readonly int port;
    readonly int[] existingPids;
    readonly Action<string> log;
    readonly Action<Color, Color, Color, Color> onCorners;
    readonly Func<string> getUpdateStatusJson;
    readonly Action onUpdateCheckRequested;
    readonly CancellationTokenSource cts = new CancellationTokenSource();
    readonly object sessionGate = new object();
    readonly Dictionary<string, CdpPageSession> sessions = new Dictionary<string, CdpPageSession>(StringComparer.Ordinal);
    readonly HashSet<string> failedTargets = new HashSet<string>(StringComparer.Ordinal);
    readonly Task runTask;

    LoopbackFontServer fontServer;
    Process spawnedPlayer;
    volatile int targetPid;
    volatile bool attached;
    volatile bool running = true;
    volatile bool failed;
    volatile string errorMessage;
    volatile bool restoreRequested;

    public bool IsRunning { get { return running; } }
    public bool Attached { get { return attached; } }
    public bool Failed { get { return failed; } }
    public string ErrorMessage { get { return errorMessage; } }
    public int PlayerPid { get { return targetPid; } }
    public int Port { get { return port; } }

    public NativeWorker(string root, string exePath, int port, int[] existingPids, Action<string> log, Action<Color, Color, Color, Color> onCorners = null, Func<string> getUpdateStatusJson = null, Action onUpdateCheckRequested = null)
    {
        this.root = root;
        this.exePath = exePath;
        this.port = port;
        this.existingPids = existingPids ?? new int[0];
        this.log = log;
        this.onCorners = onCorners;
        this.getUpdateStatusJson = getUpdateStatusJson;
        this.onUpdateCheckRequested = onUpdateCheckRequested;
        runTask = Task.Run(() => RunAsync(cts.Token));
    }

    public void BroadcastUpdateStatus(string statusJson)
    {
        if (String.IsNullOrEmpty(statusJson)) return;
        CdpPageSession[] openSessions;
        lock (sessionGate) { openSessions = sessions.Values.ToArray(); }
        foreach (var s in openSessions)
        {
            if (s.IsOpen) s.PushUpdateStatus(statusJson);
        }
    }

    void HandleUpdateRequest(CdpPageSession session, string payload)
    {
        if (String.Equals(payload, "check", StringComparison.Ordinal))
        {
            if (onUpdateCheckRequested != null) onUpdateCheckRequested();
        }
        else if (String.Equals(payload, "hello", StringComparison.Ordinal))
        {
            if (getUpdateStatusJson != null) session.PushUpdateStatus(getUpdateStatusJson());
        }
    }

    static string LoadTemplate(string root)
    {
        if (cachedTemplate != null) return cachedTemplate;
        string path = Path.Combine(root, "windows", "page-bundle.js");
        if (!File.Exists(path)) throw new IOException("缺少页面注入脚本 windows/page-bundle.js，请重新安装完整包。");
        cachedTemplate = File.ReadAllText(path, Encoding.UTF8);
        return cachedTemplate;
    }

    static Uri ParsePageSocket(Dictionary<string, object> target, string authority)
    {
        try
        {
            object typeObj, urlObj, wsObj;
            if (!target.TryGetValue("type", out typeObj) || !String.Equals(typeObj as string, "page", StringComparison.Ordinal)) return null;
            if (!target.TryGetValue("url", out urlObj) || !(urlObj is string)) return null;
            var page = new Uri((string)urlObj);
            if (!String.Equals(page.Scheme, "orpheus", StringComparison.OrdinalIgnoreCase) ||
                !String.Equals(page.Host, "orpheus", StringComparison.OrdinalIgnoreCase) ||
                !String.Equals(page.AbsolutePath, "/pub/app.html", StringComparison.OrdinalIgnoreCase)) return null;
            if (!target.TryGetValue("webSocketDebuggerUrl", out wsObj) || !(wsObj is string)) return null;
            var ws = new Uri((string)wsObj);
            if (String.Equals(ws.Scheme, "ws", StringComparison.OrdinalIgnoreCase) &&
                String.Equals(ws.Authority, authority, StringComparison.OrdinalIgnoreCase) &&
                String.IsNullOrEmpty(ws.UserInfo) && PageSocketPath.IsMatch(ws.AbsolutePath))
                return ws;
        }
        catch { }
        return null;
    }

    static string HttpGetLocal(string url, int timeoutMs)
    {
        var req = (HttpWebRequest)WebRequest.Create(url);
        req.Proxy = null;
        req.Timeout = timeoutMs;
        req.ReadWriteTimeout = timeoutMs;
        req.KeepAlive = false;
        req.AllowAutoRedirect = false;
        using (var res = (HttpWebResponse)req.GetResponse())
        {
            if (res.StatusCode != HttpStatusCode.OK) return null;
            using (var reader = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                return reader.ReadToEnd();
        }
    }

    bool IsPlayerAlive()
    {
        if (spawnedPlayer != null)
            return !PlayerDiscovery.TryGetHasExited(spawnedPlayer);
        if (targetPid <= 0) return false;
        try { using (var p = Process.GetProcessById(targetPid)) return !PlayerDiscovery.TryGetHasExited(p); }
        catch { return false; }
    }

    void LogPlayerExitCodeIfAbnormal()
    {
        if (spawnedPlayer == null) return;
        try
        {
            if (!spawnedPlayer.HasExited) return;
            int code = spawnedPlayer.ExitCode;
            if (code != 0)
                log("网易云进程 " + targetPid + " 异常退出（退出码 0x" + code.ToString("X8") + "）。");
        }
        catch { }
    }

    async Task RunAsync(CancellationToken ct)
    {
        string authority = "127.0.0.1:" + port;
        string endpoint = "http://" + authority;
        try
        {
            string template = LoadTemplate(root);
            if (existingPids.Length > 0)
            {
                int owner = PlayerDiscovery.FindOwnerPidForLoopbackPort(port, existingPids);
                if (owner <= 0) return;
                targetPid = owner;
            }
            else
            {
                var psi = new ProcessStartInfo(exePath, "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port) {
                    WorkingDirectory = Path.GetDirectoryName(exePath),
                    UseShellExecute = false
                };
                spawnedPlayer = Process.Start(psi);
                if (spawnedPlayer == null) throw new IOException("无法启动网易云音乐。");
                targetPid = spawnedPlayer.Id;
            }

            log("等待网易云进程 " + targetPid + "，端口 " + port + "。");
            fontServer = new LoopbackFontServer(root, log, onCorners);
            var serializer = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
            string cornerPreamble = "window.__hlCornerBridge=" + serializer.Serialize(fontServer.BaseUrl) + ";\n";
            string pageSource = cornerPreamble + template.Replace("\"__HL_BUNDLED_FONTS_PLACEHOLDER__\"", fontServer.FacesJson);

            DateTime deadline = DateTime.UtcNow.AddSeconds(25);
            bool verified = false;
            bool loggedBrowser = false;

            while (!ct.IsCancellationRequested && IsPlayerAlive())
            {
                if (!attached && DateTime.UtcNow > deadline)
                    throw new Exception("未能接入网易云播放页。请从托盘退出网易云后再试。");

                try
                {
                    if (!verified)
                        verified = PlayerDiscovery.FindOwnerPidForLoopbackPort(port, new[] { targetPid }) == targetPid;

                    if (verified)
                    {
                        string listJson = null;
                        try { listJson = HttpGetLocal(endpoint + "/json/list", 1400); }
                        catch { verified = false; }

                        var targets = listJson == null ? null : serializer.DeserializeObject(listJson) as object[];
                        if (targets != null)
                        {
                            if (!loggedBrowser)
                            {
                                loggedBrowser = true;
                                try
                                {
                                    string verJson = HttpGetLocal(endpoint + "/json/version", 800);
                                    var verDict = verJson == null ? null : serializer.DeserializeObject(verJson) as Dictionary<string, object>;
                                    object bObj;
                                    if (verDict != null && verDict.TryGetValue("Browser", out bObj) && bObj != null)
                                        log("宿主内核：" + bObj);
                                }
                                catch { }
                            }

                            var present = new HashSet<string>(StringComparer.Ordinal);
                            foreach (var raw in targets)
                            {
                                var t = raw as Dictionary<string, object>;
                                object idObj;
                                if (t != null && t.TryGetValue("id", out idObj) && idObj is string) present.Add((string)idObj);
                            }

                            lock (sessionGate)
                            {
                                foreach (string deadId in sessions.Keys.Where(k => !present.Contains(k)).ToArray())
                                {
                                    sessions[deadId].Dispose();
                                    sessions.Remove(deadId);
                                }
                            }
                            failedTargets.RemoveWhere(id => !present.Contains(id));

                            foreach (var raw in targets)
                            {
                                var target = raw as Dictionary<string, object>;
                                if (target == null) continue;
                                object idObj;
                                if (!target.TryGetValue("id", out idObj) || !(idObj is string)) continue;
                                string id = (string)idObj;
                                if (String.IsNullOrEmpty(id) || failedTargets.Contains(id)) continue;
                                lock (sessionGate)
                                {
                                    CdpPageSession existing;
                                    if (sessions.TryGetValue(id, out existing) && existing.IsOpen) continue;
                                }
                                Uri wsUri = ParsePageSocket(target, authority);
                                if (wsUri == null) continue;
                                if (PlayerDiscovery.FindOwnerPidForLoopbackPort(port, new[] { targetPid }) != targetPid)
                                {
                                    verified = false;
                                    break;
                                }
                                try
                                {
                                    string initialStatus = getUpdateStatusJson != null ? getUpdateStatusJson() : null;
                                    var session = await CdpPageSession.AttachAsync(wsUri, pageSource, log, ct, HandleUpdateRequest, initialStatus).ConfigureAwait(false);
                                    lock (sessionGate)
                                    {
                                        CdpPageSession old;
                                        if (sessions.TryGetValue(id, out old)) old.Dispose();
                                        sessions[id] = session;
                                    }
                                    if (!attached)
                                    {
                                        attached = true;
                                        log("Windows 播放页已接入（原生零 Node 引擎）。");
                                        Launcher.TrimWorkingSet();
                                    }
                                }
                                catch (RetryableCdpException) { }
                                catch (OperationCanceledException) { break; }
                                catch (Exception ex)
                                {
                                    log("播放页初始化失败：" + ex.Message);
                                    failedTargets.Add(id);
                                }
                            }
                        }
                    }
                }
                catch (OperationCanceledException) { break; }
                catch (Exception ex)
                {
                    verified = false;
                    if (!attached) log("接入探测重试：" + ex.Message);
                }

                try { await Task.Delay(attached ? 2500 : 300, ct).ConfigureAwait(false); }
                catch (OperationCanceledException) { break; }
            }

            LogPlayerExitCodeIfAbnormal();
            if (!ct.IsCancellationRequested && !attached)
                throw new Exception("网易云在接入前退出。请确认托盘中没有其他网易云实例。");
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            failed = true;
            errorMessage = ex.Message;
            log(ex.Message);
        }
        finally
        {
            CdpPageSession[] openSessions;
            lock (sessionGate)
            {
                openSessions = sessions.Values.ToArray();
                sessions.Clear();
            }
            if (restoreRequested && openSessions.Length > 0)
            {
                try
                {
                    Task.WhenAll(openSessions.Where(s => s.IsOpen).Select(s => s.RestorePageAsync())).Wait(3500);
                }
                catch { }
            }
            foreach (var s in openSessions) s.Dispose();
            if (fontServer != null) { fontServer.Dispose(); fontServer = null; }
            if (spawnedPlayer != null) { spawnedPlayer.Dispose(); spawnedPlayer = null; }
            running = false;
        }
    }

    public void Stop(bool restorePage)
    {
        restoreRequested = restorePage;
        try { cts.Cancel(); } catch { }
        try { runTask.Wait(restorePage ? 6000 : 2000); } catch { }
    }

    public void Dispose()
    {
        Stop(false);
        try { cts.Dispose(); } catch { }
    }
}
