/**
 * [INPUT]: GitHub Releases API JSON、SHA256SUMS.txt 与当前版本字符串。
 * [OUTPUT]: GitHubReleaseTransport 强制 HTTPS 且拒绝降级重定向与超限响应；ReleaseParser 校验版本标签、资产名、SHA-256 与摘要；UpdateStatusSnapshot 格式化页面与托盘状态。
 * [POS]: WindowsUpdater 的传输与校验解析层，经 IReleaseTransport 解耦以支持离线单元测试。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

enum UpdateMode
{
    Disabled,
    Installed,
    Portable
}

interface IReleaseTransport
{
    byte[] Fetch(Uri url, int maxBytes);
}

sealed class GitHubReleaseTransport : IReleaseTransport
{
    const int MaxRedirects = 5;
    readonly string userAgent;

    static GitHubReleaseTransport()
    {
        try { ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; } catch { }
        try { ServicePointManager.SecurityProtocol |= (SecurityProtocolType)12288; } catch { }
    }

    public GitHubReleaseTransport(string version)
    {
        userAgent = "MeloLyrics/" + (String.IsNullOrEmpty(version) ? "0" : version);
    }

    public byte[] Fetch(Uri url, int maxBytes)
    {
        if (url == null || !String.Equals(url.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            throw new IOException("更新地址必须使用 HTTPS：" + (url == null ? "" : url.AbsoluteUri));

        Uri current = url;
        DateTime deadline = DateTime.UtcNow.AddSeconds(maxBytes > (2 << 20) ? 300 : 30);

        for (int hop = 0; hop <= MaxRedirects; hop++)
        {
            if (!String.Equals(current.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
                throw new IOException("拒绝降级到非 HTTPS 地址：" + current.AbsoluteUri);

            var req = (HttpWebRequest)WebRequest.Create(current);
            req.Method = "GET";
            req.AllowAutoRedirect = false;
            req.UserAgent = userAgent;
            req.KeepAlive = false;
            req.Timeout = 30000;
            req.ReadWriteTimeout = 30000;
            req.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            if (String.Equals(current.Host, "api.github.com", StringComparison.OrdinalIgnoreCase))
                req.Accept = "application/vnd.github+json";

            HttpWebResponse res = null;
            try
            {
                try { res = (HttpWebResponse)req.GetResponse(); }
                catch (WebException ex)
                {
                    res = ex.Response as HttpWebResponse;
                    if (res == null) throw new IOException("无法连接更新服务器：" + ex.Message, ex);
                }

                int code = (int)res.StatusCode;
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)
                {
                    string location = res.Headers["Location"];
                    if (String.IsNullOrWhiteSpace(location))
                        throw new IOException("更新服务器返回了无效的重定向。");
                    Uri next;
                    if (!Uri.TryCreate(current, location, out next))
                        throw new IOException("无法解析更新重定向地址：" + location);
                    if (!String.Equals(next.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
                        throw new IOException("拒绝降级到 HTTP 重定向：" + next.AbsoluteUri);
                    current = next;
                    continue;
                }

                if (res.StatusCode != HttpStatusCode.OK)
                    throw new IOException("GitHub 返回 " + code + "：" + current.AbsoluteUri);

                if (res.ContentLength > maxBytes)
                    throw new IOException("更新响应声明长度超过上限（" + maxBytes + " 字节），已取消。");

                using (var stream = res.GetResponseStream())
                using (var ms = new MemoryStream())
                {
                    if (stream == null) throw new IOException("更新响应为空。");
                    var buffer = new byte[32768];
                    int read;
                    while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        if (DateTime.UtcNow > deadline)
                            throw new IOException("下载更新超时，已取消。");
                        if (ms.Length + read > maxBytes)
                            throw new IOException("更新响应累计长度超过上限（" + maxBytes + " 字节），已取消。");
                        ms.Write(buffer, 0, read);
                    }
                    return ms.ToArray();
                }
            }
            finally
            {
                if (res != null) res.Dispose();
            }
        }

        throw new IOException("更新重定向次数过多，已取消。");
    }
}

sealed class ReleaseInfo
{
    public string Version;
    public string AssetName;
    public Uri ArchiveUrl;
    public Uri ChecksumUrl;
    public string Digest;
}

sealed class UpdateStatusSnapshot
{
    public string Version;
    public string State;
    public string Latest;
    public string Message;
    public bool CanCheck;

    public string ToPageJson()
    {
        var map = new Dictionary<string, object> {
            { "version", Version ?? "" },
            { "state", State ?? "idle" },
            { "canCheck", CanCheck }
        };
        if (!String.IsNullOrEmpty(Latest)) map["latest"] = Latest;
        if (!String.IsNullOrEmpty(Message)) map["message"] = Message;
        return new JavaScriptSerializer().Serialize(map);
    }

    public string DescribeForTray()
    {
        if (!CanCheck) return "检查更新（当前运行目录未启用）";
        switch (State)
        {
            case "checking": return "正在检查更新…";
            case "downloading": return "正在下载 MeloLyrics " + Latest + "…";
            case "ready": return "MeloLyrics " + Latest + " 已就绪（退出网易云后自动安装）";
            case "current": return "检查更新（已是最新 " + Version + "）";
            case "failed": return "检查更新失败（点按重试）";
            case "off": return "检查更新（自动更新已关闭）";
            default: return "检查更新";
        }
    }
}

static class ReleaseParser
{
    static readonly Regex TagRegex = new Regex(@"^v(\d+\.\d+\.\d+)$", RegexOptions.Compiled);
    static readonly Regex Hex64Regex = new Regex(@"^[0-9a-f]{64}$", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static bool IsNewer(string candidate, string current)
    {
        int[] a = ParseVersionParts(candidate);
        int[] b = ParseVersionParts(current);
        int len = Math.Max(a.Length, b.Length);
        for (int i = 0; i < len; i++)
        {
            int x = i < a.Length ? a[i] : 0;
            int y = i < b.Length ? b[i] : 0;
            if (x != y) return x > y;
        }
        return false;
    }

    static int[] ParseVersionParts(string version)
    {
        if (String.IsNullOrWhiteSpace(version)) return new[] { 0 };
        return version.Trim().Split('.').Select(p => {
            int n;
            return Int32.TryParse(p, out n) ? n : 0;
        }).ToArray();
    }

    public static string Sha256Hex(byte[] data)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "").ToLowerInvariant();
    }

    public static string Sha256FileHex(string path)
    {
        using (var stream = File.OpenRead(path))
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    public static string ExpectedAssetName(string version, UpdateMode mode)
    {
        if (mode == UpdateMode.Installed) return "MeloLyrics-" + version + "-x64-Setup.exe";
        if (mode == UpdateMode.Portable) return "MeloLyrics-" + version + "-x64-Portable.zip";
        return "";
    }

    public static string ParseSha256Sum(string text, string expectedFilename)
    {
        if (String.IsNullOrWhiteSpace(text) || String.IsNullOrWhiteSpace(expectedFilename)) return null;
        string[] lines = text.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
        foreach (string rawLine in lines)
        {
            string line = rawLine.Trim();
            if (line.Length == 0) continue;
            int split = line.IndexOfAny(new[] { ' ', '\t' });
            if (split <= 0) continue;
            string hash = line.Substring(0, split).Trim();
            string name = line.Substring(split).Trim();
            if (name.StartsWith("*", StringComparison.Ordinal)) name = name.Substring(1);
            if (!Hex64Regex.IsMatch(hash)) continue;
            if (String.Equals(name, expectedFilename, StringComparison.Ordinal))
                return hash.ToLowerInvariant();
        }
        return null;
    }

    public static ReleaseInfo ParseRelease(byte[] jsonBytes, UpdateMode mode, int maxJsonLength)
    {
        if (mode == UpdateMode.Disabled) throw new InvalidOperationException("当前运行方式未启用自动更新。");
        string json = Encoding.UTF8.GetString(jsonBytes ?? new byte[0]);
        var serializer = new JavaScriptSerializer { MaxJsonLength = maxJsonLength };
        var root = serializer.DeserializeObject(json) as Dictionary<string, object>;
        if (root == null) throw new IOException("GitHub 发布信息格式无效。");

        object draftObj, preObj, tagObj, assetsObj;
        if (root.TryGetValue("draft", out draftObj) && draftObj is bool && (bool)draftObj)
            throw new IOException("最新发布仍为草稿。");
        if (root.TryGetValue("prerelease", out preObj) && preObj is bool && (bool)preObj)
            throw new IOException("最新发布为预发布版，已跳过。");

        string tag = root.TryGetValue("tag_name", out tagObj) ? tagObj as string : null;
        if (String.IsNullOrEmpty(tag)) throw new IOException("GitHub 发布缺少 tag_name。");
        Match m = TagRegex.Match(tag);
        if (!m.Success) throw new IOException("GitHub 发布标签格式无效：" + tag);
        string version = m.Groups[1].Value;

        var assets = root.TryGetValue("assets", out assetsObj) ? assetsObj as object[] : null;
        if (assets == null) throw new IOException("GitHub 发布缺少资产列表。");

        string assetName = ExpectedAssetName(version, mode);
        Uri archiveUrl = null;
        string digest = null;
        Uri checksumUrl = null;

        foreach (object item in assets)
        {
            var entry = item as Dictionary<string, object>;
            if (entry == null) continue;
            object nameObj, urlObj, digestObj;
            string name = entry.TryGetValue("name", out nameObj) ? nameObj as string : null;
            string urlStr = entry.TryGetValue("browser_download_url", out urlObj) ? urlObj as string : null;
            Uri parsedUrl;
            if (String.IsNullOrEmpty(name) || String.IsNullOrEmpty(urlStr) || !Uri.TryCreate(urlStr, UriKind.Absolute, out parsedUrl)) continue;
            if (!String.Equals(parsedUrl.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)) continue;

            if (String.Equals(name, assetName, StringComparison.Ordinal))
            {
                archiveUrl = parsedUrl;
                string rawDigest = entry.TryGetValue("digest", out digestObj) ? digestObj as string : null;
                if (!String.IsNullOrEmpty(rawDigest) && rawDigest.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
                {
                    string hex = rawDigest.Substring(7).Trim().ToLowerInvariant();
                    if (Hex64Regex.IsMatch(hex)) digest = hex;
                }
            }
            else if (String.Equals(name, "SHA256SUMS.txt", StringComparison.Ordinal))
            {
                checksumUrl = parsedUrl;
            }
        }

        if (archiveUrl == null || checksumUrl == null)
            throw new IOException("最新发布 " + tag + " 缺少 " + assetName + " 或 SHA256SUMS.txt。");

        return new ReleaseInfo {
            Version = version,
            AssetName = assetName,
            ArchiveUrl = archiveUrl,
            ChecksumUrl = checksumUrl,
            Digest = digest
        };
    }
}
