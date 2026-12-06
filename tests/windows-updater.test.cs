/**
 * [INPUT]: 假发布源 IReleaseTransport、测试构建生成的真实 1.1.3 Setup.exe 与 Portable.zip。
 * [OUTPUT]: 验证 WindowsUpdater 与 ReleaseTransport 的版本比较、SHA-256 与摘要校验、安装版 /verify 暂存、便携版暂存与应用、6 小时与网易云启动触发调度。
 * [POS]: Windows 自动更新自动化测试入口，由 tests/windows-updater.test.ps1 编译并运行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

sealed class FakeTransport : IReleaseTransport
{
    readonly Dictionary<string, byte[]> responses = new Dictionary<string, byte[]>(StringComparer.Ordinal);
    public readonly List<string> Requested = new List<string>();
    public Exception ForcedError;

    public void Add(string url, byte[] data) { responses[url] = data; }
    public void AddText(string url, string text) { responses[url] = Encoding.UTF8.GetBytes(text); }

    public byte[] Fetch(Uri url, int maxBytes)
    {
        Requested.Add(url.AbsoluteUri);
        if (ForcedError != null) throw ForcedError;
        byte[] data;
        if (!responses.TryGetValue(url.AbsoluteUri, out data))
            throw new IOException("Fake 404: " + url.AbsoluteUri);
        if (data.Length > maxBytes)
            throw new IOException("响应超限");
        return data;
    }
}

static class WindowsUpdaterTests
{
    static int passed;

    static void Assert(bool cond, string message)
    {
        if (!cond) throw new Exception("ASSERT FAILED: " + message);
    }

    static void AssertThrows(Action action, string message)
    {
        try { action(); }
        catch { return; }
        throw new Exception("EXPECTED THROW: " + message);
    }

    static void RunTest(string name, Action test)
    {
        test();
        passed++;
        Console.WriteLine("PASS " + name);
    }

    static byte[] BuildFeedJson(string tag, bool draft, bool prerelease, object[] assets)
    {
        var map = new Dictionary<string, object> {
            { "tag_name", tag },
            { "draft", draft },
            { "prerelease", prerelease },
            { "assets", assets }
        };
        return Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(map));
    }

    static Dictionary<string, object> Asset(string name, string url, string digest = null)
    {
        var map = new Dictionary<string, object> {
            { "name", name },
            { "browser_download_url", url }
        };
        if (digest != null) map["digest"] = digest;
        return map;
    }

    static int Main(string[] args)
    {
        if (args.Length < 2)
        {
            Console.Error.WriteLine("Usage: WindowsUpdaterTests.exe <build113Dir> <workDir> [--live]");
            return 2;
        }
        string buildDir = args[0];
        string workDir = args[1];
        bool runLive = args.Length >= 3 && args[2] == "--live";
        string setupExePath = Path.Combine(buildDir, "MeloLyrics-1.1.3-x64-Setup.exe");
        string portableZipPath = Path.Combine(buildDir, "MeloLyrics-1.1.3-x64-Portable.zip");
        byte[] setupBytes = File.ReadAllBytes(setupExePath);
        byte[] portableBytes = File.ReadAllBytes(portableZipPath);
        string setupSha = ReleaseParser.Sha256Hex(setupBytes);
        string portableSha = ReleaseParser.Sha256Hex(portableBytes);
        string sumsText = setupSha + "  MeloLyrics-1.1.3-x64-Setup.exe\n" +
                          portableSha + "  MeloLyrics-1.1.3-x64-Portable.zip\n";

        try
        {
            RunTest("VersionComparison", () => {
                Assert(ReleaseParser.IsNewer("1.1.3", "1.1.2"), "1.1.3 > 1.1.2");
                Assert(ReleaseParser.IsNewer("1.2.0", "1.1.9"), "1.2.0 > 1.1.9");
                Assert(ReleaseParser.IsNewer("2.0.0", "1.9.9"), "2.0.0 > 1.9.9");
                Assert(!ReleaseParser.IsNewer("1.1.2", "1.1.2"), "equal not newer");
                Assert(!ReleaseParser.IsNewer("1.1.1", "1.1.2"), "older not newer");
            });

            RunTest("ParseSha256SumAndRejections", () => {
                Assert(ReleaseParser.ParseSha256Sum(sumsText, "MeloLyrics-1.1.3-x64-Setup.exe") == setupSha, "setup hash");
                Assert(ReleaseParser.ParseSha256Sum(portableSha + " *MeloLyrics-1.1.3-x64-Portable.zip", "MeloLyrics-1.1.3-x64-Portable.zip") == portableSha, "binary star prefix");
                Assert(ReleaseParser.ParseSha256Sum(sumsText, "missing.exe") == null, "missing returns null");

                AssertThrows(() => new GitHubReleaseTransport("1.1.2").Fetch(new Uri("http://example.com/test"), 1024), "reject http");
                AssertThrows(() => ReleaseParser.ParseRelease(BuildFeedJson("v1.1.3", true, false, new object[0]), UpdateMode.Installed, 1 << 20), "reject draft");
                AssertThrows(() => ReleaseParser.ParseRelease(BuildFeedJson("v1.1.3", false, true, new object[0]), UpdateMode.Installed, 1 << 20), "reject prerelease");
                AssertThrows(() => ReleaseParser.ParseRelease(BuildFeedJson("1.1.3", false, false, new object[0]), UpdateMode.Installed, 1 << 20), "reject non-v tag");
                AssertThrows(() => ReleaseParser.ParseRelease(BuildFeedJson("v1.1.3", false, false, new object[] {
                    Asset("MeloLyrics-1.1.3-x64-Setup.exe", "http://evil.test/setup.exe"),
                    Asset("SHA256SUMS.txt", "https://example.test/SHA256SUMS.txt")
                }), UpdateMode.Installed, 1 << 20), "reject http asset url");
            });

            RunTest("InstalledStageVerifyAndTamperDetection", () => {
                string updRoot = Path.Combine(workDir, "installed-upd");
                var fake = new FakeTransport();
                string feedUrl = "https://api.github.com/repos/Hypersheep1/melolyrics/releases/latest";
                string exeUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.3/MeloLyrics-1.1.3-x64-Setup.exe";
                string sumUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.3/SHA256SUMS.txt";
                fake.Add(feedUrl, BuildFeedJson("v1.1.3", false, false, new object[] {
                    Asset("MeloLyrics-1.1.3-x64-Setup.exe", exeUrl, "sha256:" + setupSha),
                    Asset("SHA256SUMS.txt", sumUrl)
                }));
                fake.Add(exeUrl, setupBytes);
                fake.AddText(sumUrl, sumsText);

                var states = new List<string>();
                var updater = new WindowsUpdater(workDir, "1.1.2", s => { }, UpdateMode.Installed, updRoot, fake, new Uri(feedUrl), () => true, v => { });
                updater.StatusChanged += snap => states.Add(snap.State);
                updater.Prepare();
                string next = updater.Check();
                Assert(next == "1.1.3", "staged 1.1.3");
                Assert(updater.ReadyVersion() == "1.1.3", "ready 1.1.3");
                Assert(states.Contains("checking") && states.Contains("downloading") && states.Contains("ready"), "states recorded");
                Assert(File.Exists(updater.StatusFilePath), "status.json written");

                int countBefore = fake.Requested.Count;
                Assert(updater.Check() == "1.1.3", "reuse staged");
                Assert(fake.Requested.Count == countBefore + 1, "did not re-download staged setup");

                // Tamper with staged setup -> ReadyVersion must reject it
                using (var fs = new FileStream(updater.StagedSetupPath, FileMode.Append, FileAccess.Write))
                    fs.WriteByte(0x42);
                Assert(updater.ReadyVersion() == null, "tampered setup rejected");
            });

            RunTest("RejectSha256AndDigestMismatch", () => {
                string updRoot = Path.Combine(workDir, "mismatch-upd");
                var fake = new FakeTransport();
                string feedUrl = "https://api.github.com/repos/Hypersheep1/melolyrics/releases/latest";
                string exeUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.3/MeloLyrics-1.1.3-x64-Setup.exe";
                string sumUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.3/SHA256SUMS.txt";
                string badSha = new string('0', 64);
                fake.Add(feedUrl, BuildFeedJson("v1.1.3", false, false, new object[] {
                    Asset("MeloLyrics-1.1.3-x64-Setup.exe", exeUrl, "sha256:" + badSha),
                    Asset("SHA256SUMS.txt", sumUrl)
                }));
                fake.Add(exeUrl, setupBytes);
                fake.AddText(sumUrl, sumsText);

                var updater = new WindowsUpdater(workDir, "1.1.2", s => { }, UpdateMode.Installed, updRoot, fake, new Uri(feedUrl), () => true, v => { });
                AssertThrows(() => updater.Check(), "reject digest mismatch");
                Assert(updater.ReadyVersion() == null, "nothing staged after digest mismatch");

                fake.Add(feedUrl, BuildFeedJson("v1.1.3", false, false, new object[] {
                    Asset("MeloLyrics-1.1.3-x64-Setup.exe", exeUrl),
                    Asset("SHA256SUMS.txt", sumUrl)
                }));
                fake.AddText(sumUrl, badSha + "  MeloLyrics-1.1.3-x64-Setup.exe\n");
                AssertThrows(() => updater.Check(), "reject SHA256SUMS mismatch");
            });

            RunTest("PortableStageAndApplyPreservesUserFonts", () => {
                string updRoot = Path.Combine(workDir, "portable-upd");
                string targetDir = Path.Combine(workDir, "portable-target");
                Directory.CreateDirectory(Path.Combine(targetDir, "windows", "fonts"));
                File.WriteAllText(Path.Combine(targetDir, ".melolyrics-windows"), "1.1.2");
                File.WriteAllText(Path.Combine(targetDir, ".portable"), "portable");
                File.WriteAllText(Path.Combine(targetDir, "MeloLyrics.exe"), "old-exe");
                File.WriteAllText(Path.Combine(targetDir, "windows", "fonts", "CustomUserFont.ttf"), "user-font-data");

                var fake = new FakeTransport();
                string feedUrl = "https://api.github.com/repos/Hypersheep1/melolyrics/releases/latest";
                string zipUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.3/MeloLyrics-1.1.3-x64-Portable.zip";
                string sumUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.3/SHA256SUMS.txt";
                fake.Add(feedUrl, BuildFeedJson("v1.1.3", false, false, new object[] {
                    Asset("MeloLyrics-1.1.3-x64-Portable.zip", zipUrl, "sha256:" + portableSha),
                    Asset("SHA256SUMS.txt", sumUrl)
                }));
                fake.Add(zipUrl, portableBytes);
                fake.AddText(sumUrl, sumsText);

                var updater = new WindowsUpdater(targetDir, "1.1.2", s => { }, UpdateMode.Portable, updRoot, fake, new Uri(feedUrl), () => true, v => { });
                updater.Prepare();
                Assert(updater.Check() == "1.1.3", "portable staged 1.1.3");
                Assert(updater.ReadyVersion() == "1.1.3", "portable ready 1.1.3");

                int rc = WindowsUpdater.ApplyPortableFromTo(updater.StagedPortableDir, targetDir, false, "1.1.3");
                Assert(rc == 0, "apply portable exit 0");
                Assert(File.ReadAllText(Path.Combine(targetDir, ".melolyrics-windows")).Trim() == "1.1.3", "target version upgraded to 1.1.3");
                Assert(File.ReadAllText(Path.Combine(targetDir, "windows", "fonts", "CustomUserFont.ttf")) == "user-font-data", "user custom font preserved");

                // Simulate startup of upgraded 1.1.3 -> Prepare cleans old staged dir
                var upgraded = new WindowsUpdater(targetDir, "1.1.3", s => { }, UpdateMode.Portable, updRoot, fake, new Uri(feedUrl), () => true, v => { });
                upgraded.Prepare();
                Assert(!Directory.Exists(upgraded.StagedPortableDir), "old staging discarded on 1.1.3 startup");
            });

            RunTest("LaunchTriggerSixHourScheduleAndManualOverride", () => {
                string updRoot = Path.Combine(workDir, "sched-upd");
                var fake = new FakeTransport();
                string feedUrl = "https://api.github.com/repos/Hypersheep1/melolyrics/releases/latest";
                string exeUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.2/MeloLyrics-1.1.2-x64-Setup.exe";
                string sumUrl = "https://github.com/Hypersheep1/melolyrics/releases/download/v1.1.2/SHA256SUMS.txt";
                fake.Add(feedUrl, BuildFeedJson("v1.1.2", false, false, new object[] {
                    Asset("MeloLyrics-1.1.2-x64-Setup.exe", exeUrl),
                    Asset("SHA256SUMS.txt", sumUrl)
                }));

                bool autoEnabled = true;
                var updater = new WindowsUpdater(workDir, "1.1.2", s => { }, UpdateMode.Installed, updRoot, fake, new Uri(feedUrl), () => autoEnabled, v => autoEnabled = v);
                updater.Prepare();
                updater.OnPlayerLaunched();
                WaitUntil(() => !updater.IsChecking && fake.Requested.Count >= 1, 5000);
                Assert(fake.Requested.Count == 1, "player launch triggered 1 check");
                Assert(updater.Status.State == "current", "status is current");
                double hours = (updater.NextCheckUtc - DateTime.UtcNow).TotalHours;
                Assert(hours > 5.9 && hours <= 6.1, "next check scheduled in ~6 hours, got " + hours);

                // Immediate second launch call hits cooldown
                updater.OnPlayerLaunched();
                Thread.Sleep(150);
                Assert(fake.Requested.Count == 1, "launch cooldown prevents double check");

                // Failure schedules 30 minute retry
                fake.ForcedError = new IOException("network down");
                updater.RequestCheckAsync(true, "manual");
                WaitUntil(() => !updater.IsChecking && updater.Status.State == "failed", 5000);
                double mins = (updater.NextCheckUtc - DateTime.UtcNow).TotalMinutes;
                Assert(mins > 29.0 && mins <= 31.0, "failure retry in ~30 min, got " + mins);

                // Auto off sets state=off, but manual check still works
                fake.ForcedError = null;
                updater.AutomaticUpdates = false;
                Assert(updater.Status.State == "off", "auto off state");
                int beforeManual = fake.Requested.Count;
                updater.RequestCheckAsync(true, "manual");
                WaitUntil(() => !updater.IsChecking && fake.Requested.Count > beforeManual, 5000);
                Assert(updater.Status.State == "current", "manual check succeeded while auto off");
            });

            if (runLive)
            {
                RunTest("LiveGitHubReleasesSmokeCheck", () => {
                    string updRoot = Path.Combine(workDir, "live-upd");
                    var updater = new WindowsUpdater(workDir, "1.1.2", Console.WriteLine, UpdateMode.Installed, updRoot, null, null, () => true, v => { });
                    updater.Prepare();
                    string next = updater.Check();
                    Assert(next == null, "1.1.2 should not downgrade to live v1.1.1");
                    Assert(updater.Status.State == "current", "live state current");
                    Assert(!String.IsNullOrEmpty(updater.Status.Latest), "live latest parsed: " + updater.Status.Latest);
                    Console.WriteLine("  Live latest=" + updater.Status.Latest + " pageJson=" + updater.Status.ToPageJson());
                });
            }

            Console.WriteLine("ALL " + passed + " WINDOWS UPDATER TESTS PASSED");
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.ToString());
            return 1;
        }
    }

    static void WaitUntil(Func<bool> predicate, int timeoutMs)
    {
        DateTime end = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < end)
        {
            if (predicate()) return;
            Thread.Sleep(25);
        }
        throw new TimeoutException("Timed out waiting for condition.");
    }
}
