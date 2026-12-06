/**
 * [INPUT]: LoopbackFontServer.MissingOpenFonts 给出本机缺少的开源字体。GitHubReleaseTransport 提供只走 HTTPS、限长的下载。
 * [OUTPUT]: FontDownloader.EnsureAsync 在后台下载缺少的 Inter 与思源黑体到程序目录 windows\fonts，核对固定的长度与 SHA-256 后落盘。
 * [POS]: Launcher 启动时调用一次。本机已有 SF Pro 与苹方，或已有 Inter 与思源黑体时不联网。新字体在下次接入网易云时生效。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

static class FontDownloader
{
    sealed class Source
    {
        public string FileName, Url, Sha256;
        public int Size;
    }

    // 两个地址都固定到上游提交，内容与 1.1.2 安装包随附的字体逐字节相同。
    static readonly Source[] Sources = {
        new Source {
            FileName = "Inter-Variable.ttf", Size = 876576,
            Sha256 = "29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031",
            Url = "https://raw.githubusercontent.com/google/fonts/e1d6480102fed30739fead0faee463101f892c8f/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf"
        },
        new Source {
            FileName = "SourceHanSansCN-VF.ttf", Size = 17749860,
            Sha256 = "25a01e41b5cc99893eb35a6cd2cc7611841dc19eb03cbaf7f0c1de8210f2ba0b",
            Url = "https://raw.githubusercontent.com/adobe-fonts/source-han-sans/6c709ca72d3d7c46ab42ebecc1a26e7d69595a37/Variable/TTF/Subset/SourceHanSansCN-VF.ttf"
        }
    };

    public static Task EnsureAsync(string root, string version, Action<string> log)
    {
        return Task.Run(() => {
            var missing = LoopbackFontServer.MissingOpenFonts(root);
            if (missing.Count == 0) return;
            var transport = new GitHubReleaseTransport(version);
            string dir = Path.Combine(root, "windows", "fonts");
            foreach (var source in Sources.Where(s => missing.Contains(s.FileName)))
            {
                try
                {
                    Download(transport, source, dir);
                    log("字体：已下载 " + source.FileName + "，下次接入网易云时生效。");
                }
                catch (Exception ex)
                {
                    log("字体：下载 " + source.FileName + " 失败，下次启动重试。" + ex.Message);
                }
            }
        });
    }

    static void Download(IReleaseTransport transport, Source source, string dir)
    {
        byte[] data = transport.Fetch(new Uri(source.Url), source.Size);
        if (data.Length != source.Size || !String.Equals(ReleaseParser.Sha256Hex(data), source.Sha256, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("校验不符。");
        Directory.CreateDirectory(dir);
        string target = Path.Combine(dir, source.FileName);
        string partial = target + ".download";
        File.WriteAllBytes(partial, data);
        if (File.Exists(target)) File.Delete(target);
        File.Move(partial, target);
    }
}
