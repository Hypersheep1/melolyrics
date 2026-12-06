/**
 * [INPUT]: 程序根目录、本机字体目录（用户自备 Apple 字体与 FontDownloader 下载的开源字体）及页面回传的四角颜色请求。
 * [OUTPUT]: LoopbackFontServer 在 127.0.0.1 随机端口提供带随机令牌的字体文件服务与 /corners 色彩回调，并限制单次请求超时。
 *           MissingOpenFonts 按同一查找顺序列出需要 FontDownloader 下载的开源字体。
 * [POS]: 从 NativeBridge.cs 拆分出的回环 HTTP 服务，由 NativeWorker 在每次接入会话时创建并销毁。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

sealed class LoopbackFontServer : IDisposable
{
    sealed class FontCandidate
    {
        public string Family, Weight, RouteName;
        public string[] FileNames;
        public string Wildcard;
        public bool IsApple;
    }

    static readonly FontCandidate[] AppleCandidates = {
        new FontCandidate {
            Family = "SF Pro", Weight = "1 1000", RouteName = "SF-Pro.ttf", IsApple = true,
            FileNames = new[] { "SF-Pro.ttf" }, Wildcard = "SF-Pro*.ttf"
        },
        new FontCandidate {
            Family = "PingFang SC", Weight = "400", RouteName = "PingFangSC-Regular.ttf", IsApple = true,
            FileNames = new[] { "PingFangSC-Regular.ttf", "PingFang Regular.ttf" }
        },
        new FontCandidate {
            Family = "PingFang SC", Weight = "500 600", RouteName = "PingFangSC-Medium.ttf", IsApple = true,
            FileNames = new[] { "PingFangSC-Medium.ttf", "PingFang Medium.ttf" }
        },
        new FontCandidate {
            Family = "PingFang SC", Weight = "700", RouteName = "PingFangSC-Bold.ttf", IsApple = true,
            FileNames = new[] { "PingFangSC-Bold.ttf", "PingFang Bold.ttf" }
        }
    };

    static readonly FontCandidate[] OpenCandidates = {
        new FontCandidate {
            Family = "Inter", Weight = "100 900", RouteName = "Inter-Variable.ttf", IsApple = false,
            FileNames = new[] { "Inter-Variable.ttf", "InterVariable.ttf", "Inter[opsz,wght].ttf" }
        },
        new FontCandidate {
            Family = "Source Han Sans SC", Weight = "250 900", RouteName = "SourceHanSansCN-VF.ttf", IsApple = false,
            FileNames = new[] { "SourceHanSansCN-VF.ttf", "SourceHanSansSC-VF.ttf", "NotoSansSC-VF.ttf" }
        }
    };

    readonly Dictionary<string, string> routes = new Dictionary<string, string>(StringComparer.Ordinal);
    readonly CancellationTokenSource cts = new CancellationTokenSource();
    readonly Action<string> log;
    readonly Action<Color, Color, Color, Color> onCorners;
    readonly string cornersPath;
    TcpListener listener;
    bool disposed;

    public string FacesJson { get; private set; }
    public string BaseUrl { get; private set; }

    public LoopbackFontServer(string appRoot, Action<string> log, Action<Color, Color, Color, Color> onCorners = null)
    {
        this.log = log;
        this.onCorners = onCorners;
        string token = GenerateToken();
        cornersPath = "/" + token + "/corners";
        var searchDirs = BuildFontSearchDirs(appRoot);
        var available = new List<FontCandidate>();
        bool hasAppleLatin = false, hasAppleCjk = false;

        foreach (var item in AppleCandidates)
        {
            string file = ResolveFontFile(searchDirs, item);
            if (file == null) continue;
            available.Add(item);
            routes["/" + token + "/" + item.RouteName] = file;
            if (item.Family == "SF Pro") hasAppleLatin = true;
            if (item.Family == "PingFang SC") hasAppleCjk = true;
        }
        foreach (var item in OpenCandidates)
        {
            string file = ResolveFontFile(searchDirs, item);
            if (file == null) continue;
            available.Add(item);
            routes["/" + token + "/" + item.RouteName] = file;
        }

        if (hasAppleLatin && hasAppleCjk)
            log("字体引擎：检测到本机 Apple 字体（SF Pro + PingFang SC），已优先启用。");
        else if (hasAppleLatin || hasAppleCjk)
            log("字体引擎：检测到部分 Apple 字体，缺失字族自动回退至 Inter / 思源黑体。");
        else
            log("字体引擎：未检测到本机 Apple TTF，优先匹配系统 Apple 字体并自动回退至开源字体（Inter + 思源黑体）。");

        listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start(16);
        int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        BaseUrl = "http://127.0.0.1:" + port + "/" + token + "/";
        if (available.Count == 0)
        {
            FacesJson = "[]";
        }
        else
        {
            var serializer = new JavaScriptSerializer();
            var faces = available.Select(f => new[] { f.Family, f.Weight, BaseUrl + f.RouteName }).ToArray();
            FacesJson = serializer.Serialize(faces);
        }
        Task.Run(() => AcceptLoopAsync(cts.Token));
    }

    // 拉丁字族有 SF Pro 或 Inter，中文字族有苹方或思源黑体即可。返回两组都缺时需要下载的开源字体文件名。
    public static List<string> MissingOpenFonts(string appRoot)
    {
        var dirs = BuildFontSearchDirs(appRoot);
        Func<FontCandidate, bool> has = item => ResolveFontFile(dirs, item) != null;
        var missing = new List<string>();
        if (!has(AppleCandidates[0]) && !has(OpenCandidates[0])) missing.Add(OpenCandidates[0].RouteName);
        if (!AppleCandidates.Skip(1).Any(has) && !has(OpenCandidates[1])) missing.Add(OpenCandidates[1].RouteName);
        return missing;
    }

    static string GenerateToken()
    {
        var bytes = new byte[24];
        using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(bytes);
        return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
    }

    static List<string> BuildFontSearchDirs(string appRoot)
    {
        var dirs = new List<string>();
        string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!String.IsNullOrEmpty(localApp))
            dirs.Add(Path.Combine(localApp, "MeloLyrics-Windows", "fonts"));
        if (!String.IsNullOrEmpty(appRoot))
            dirs.Add(Path.Combine(appRoot, "windows", "fonts"));
        if (!String.IsNullOrEmpty(localApp))
            dirs.Add(Path.Combine(localApp, "Microsoft", "Windows", "Fonts"));
        string winDir = Environment.GetFolderPath(Environment.SpecialFolder.Fonts);
        if (!String.IsNullOrEmpty(winDir)) dirs.Add(winDir);
        return dirs;
    }

    static string ResolveFontFile(List<string> dirs, FontCandidate item)
    {
        foreach (string dir in dirs)
        {
            if (String.IsNullOrEmpty(dir) || !Directory.Exists(dir)) continue;
            foreach (string name in item.FileNames)
            {
                string full = Path.Combine(dir, name);
                if (File.Exists(full)) return full;
            }
            if (!String.IsNullOrEmpty(item.Wildcard))
            {
                try
                {
                    foreach (string full in Directory.EnumerateFiles(dir, item.Wildcard))
                    {
                        string fn = Path.GetFileName(full);
                        if (fn.IndexOf("Italic", StringComparison.OrdinalIgnoreCase) >= 0 ||
                            fn.IndexOf("Rounded", StringComparison.OrdinalIgnoreCase) >= 0 ||
                            fn.IndexOf("Mono", StringComparison.OrdinalIgnoreCase) >= 0)
                            continue;
                        return full;
                    }
                }
                catch { }
            }
        }
        return null;
    }

    async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient client;
            try { client = await listener.AcceptTcpClientAsync().ConfigureAwait(false); }
            catch { break; }
            var unused = Task.Run(() => HandleClientAsync(client, ct));
        }
    }

    async Task HandleClientAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        using (var reqCts = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            reqCts.CancelAfter(15000);
            client.NoDelay = true;
            client.ReceiveTimeout = 3000;
            client.SendTimeout = 10000;
            try
            {
                using (var stream = client.GetStream())
                {
                    var reqBuf = new byte[4096];
                    int total = 0;
                    while (total < reqBuf.Length)
                    {
                        int n = await stream.ReadAsync(reqBuf, total, reqBuf.Length - total, reqCts.Token).ConfigureAwait(false);
                        if (n <= 0) return;
                        total += n;
                        string text = Encoding.ASCII.GetString(reqBuf, 0, total);
                        if (text.IndexOf("\r\n\r\n", StringComparison.Ordinal) >= 0) break;
                    }
                    string headerText = Encoding.ASCII.GetString(reqBuf, 0, total);
                    int lineEnd = headerText.IndexOf("\r\n", StringComparison.Ordinal);
                    if (lineEnd <= 0) return;
                    string[] parts = headerText.Substring(0, lineEnd).Split(' ');
                    if (parts.Length < 2) return;
                    string method = parts[0];
                    string url = parts[1];
                    if (method == "GET" && url.StartsWith(cornersPath + "?c=", StringComparison.Ordinal))
                    {
                        TryDispatchCorners(url.Substring(cornersPath.Length + 3));
                        byte[] ok = Encoding.ASCII.GetBytes(
                            "HTTP/1.1 204 No Content\r\n" +
                            "Access-Control-Allow-Origin: *\r\n" +
                            "Cache-Control: no-store\r\n" +
                            "Connection: close\r\n\r\n");
                        await stream.WriteAsync(ok, 0, ok.Length, reqCts.Token).ConfigureAwait(false);
                        await stream.FlushAsync(reqCts.Token).ConfigureAwait(false);
                        return;
                    }
                    string filePath;
                    if ((method != "GET" && method != "HEAD") || !routes.TryGetValue(url, out filePath) || !File.Exists(filePath))
                    {
                        byte[] notFound = Encoding.ASCII.GetBytes("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                        await stream.WriteAsync(notFound, 0, notFound.Length, reqCts.Token).ConfigureAwait(false);
                        return;
                    }
                    var info = new FileInfo(filePath);
                    string responseHeaders =
                        "HTTP/1.1 200 OK\r\n" +
                        "Content-Type: font/ttf\r\n" +
                        "Content-Length: " + info.Length + "\r\n" +
                        "Access-Control-Allow-Origin: *\r\n" +
                        "Cross-Origin-Resource-Policy: cross-origin\r\n" +
                        "Cache-Control: private, max-age=31536000, immutable\r\n" +
                        "Connection: close\r\n\r\n";
                    byte[] hBytes = Encoding.ASCII.GetBytes(responseHeaders);
                    await stream.WriteAsync(hBytes, 0, hBytes.Length, reqCts.Token).ConfigureAwait(false);
                    if (method == "GET")
                    {
                        using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, true))
                            await fs.CopyToAsync(stream, 65536, reqCts.Token).ConfigureAwait(false);
                    }
                    await stream.FlushAsync(reqCts.Token).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) { }
            catch (ObjectDisposedException) { }
            catch (IOException) { }
            catch (SocketException) { }
            catch (Exception ex) { log("外部字体服务异常：" + ex.Message); }
        }
    }

    void TryDispatchCorners(string hexCsv)
    {
        if (onCorners == null || String.IsNullOrEmpty(hexCsv)) return;
        string[] hexes = hexCsv.Split(',');
        if (hexes.Length != 4) return;
        var colors = new Color[4];
        for (int i = 0; i < 4; i++)
        {
            int rgb;
            if (hexes[i].Length != 6 || !int.TryParse(hexes[i], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out rgb))
                return;
            colors[i] = Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
        }
        try { onCorners(colors[0], colors[1], colors[2], colors[3]); }
        catch (Exception ex) { log("圆角色彩分发异常：" + ex.Message); }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        try { cts.Cancel(); } catch { }
        try { if (listener != null) listener.Stop(); } catch { }
        try { cts.Dispose(); } catch { }
    }
}
