<!-- [POS]: 安全策略。说明支持的版本、报告渠道与本项目的安全边界。 -->
<!-- [PROTOCOL]: Update this header on change, then check AGENTS.md -->

# 安全策略

## 支持的版本

只有[最新发布版本](https://github.com/Hypersheep1/melolyrics/releases/latest)接收安全修复。已安装 1.0.3 及以上版本的用户会自动更新。

## 报告漏洞

请不要在公开的 Issue 中报告安全问题。

在仓库的 [Security](https://github.com/Hypersheep1/melolyrics/security/advisories/new) 页面私密提交报告，写明：

- 受影响的版本和组件；
- 复现步骤或概念验证；
- 可能造成的影响。

维护者会在 7 天内回复，确认后发布修复版本，并在发布说明中致谢（如你愿意）。

## 安全边界

以下内容属于报告范围：

- **调试端口。** MeloLyrics 在 macOS 与 Windows 上都为网易云分配一个只监听 `127.0.0.1` 的临时调试端口。能访问该端口的本机程序可以在网易云页面中执行脚本。端口绑定到其他地址、或其他用户能访问该端口，属于漏洞。
- **自动更新。** 更新器从 GitHub 发布页下载新版，校验 SHA-256、包体大小、签名和必需程序后才替换。绕过这些校验的方式属于漏洞。Windows 版按需下载的字体固定了地址、长度与 SHA-256，同样适用。
- **安装与卸载脚本。** 脚本改动了 README「部署会改动的内容」一节以外的文件，属于漏洞。

网易云客户端自身的漏洞请报告给网易。
