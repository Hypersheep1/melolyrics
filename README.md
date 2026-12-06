# MeloLyrics

为网易云音乐提供逐词歌词、流动的专辑色背景和响应式播放控件，**支持 macOS 和 Windows**。播放页的视觉与动效参考 Apple Music，音乐仍由网易云官方客户端播放。

> 原名 HyperLyrics，1.0.3 起更名。从 1.1.1 起，两个平台都**不再需要安装 Node.js**。

https://github.com/user-attachments/assets/9e700af2-9f75-4313-8231-b04e62ad51b6

- **逐词歌词。** 有逐词时间的歌曲随演唱点亮。短词随演唱略微抬起，亮色连续扫过笔画。慢唱时，相邻的字连成一道波依次抬起。只有慢唱会发光，一个字唱得越久，光晕越亮。自然换到下一句时，整行上移并轻轻回弹。
- **专辑色背景。** 封面随暂停和切歌缩放，背景从专辑封面取色。有网易云节拍标记时，背景随每一拍轻轻起伏，约 0.6 秒内停稳。
- **播放控件。** 进度条在网易云的两次时间更新之间连续前进，拖动时跟手。点击右侧歌词直接定位。右下角在歌词、播放队列和居中封面三种视图间切换。顶部标签平时隐藏，指针靠近才显示。网易云的播放器模式键和 mini 键不再出现。
- **没有滚动歌词时同样统一。** 暂无歌词、纯音乐和不能滚动的歌词使用定制歌词的字体与字号，网易云的歌词工具条、求歌词键和求滚动提示不再出现。
- **统一字体。** macOS 把网易云的界面字体换成系统字体：中文用苹方，西文和数字用 SF Pro。Windows 默认使用随包附带的开源字体 Inter 与思源黑体，本机装有 SF Pro 和苹方时优先使用。
- **自动更新。** 后台监听器每 6 小时检查一次 GitHub 上的新版（Windows 版每次启动网易云也会自动检查一次），校验通过后暂存，等你退出网易云时再替换，不打断正在播放的歌。

同一首歌、同一时刻在两个平台上的播放页：

| macOS | Windows |
|---|---|
| <img alt="macOS 播放页：左侧为 LNGSHOT《Bananas》的封面、进度条与播放控件，右侧为正在演唱的歌词，相邻行渐进模糊，右下角为翻译、歌词和播放列表按钮" src="docs/macos-playback.png" /> | <img alt="Windows 播放页：与 macOS 相同的布局、歌词与控件，窗口为连续曲率圆角，左上角没有 macOS 的窗口按钮" src="docs/windows-playback.jpg" /> |

两端的布局、歌词动效、控件和背景一致。Windows 版的窗口同样是连续曲率圆角，左上角没有 macOS 的三个窗口按钮。

> Windows 截图拍摄时本机装有 SF Pro 和苹方。Windows 版默认使用开源字体 **Inter**（西文）和**思源黑体**（中文），字形会与截图略有出入。详见「Windows › 字体」。

## 下载

从 [Releases](https://github.com/Hypersheep1/melolyrics/releases/latest) 下载对应平台的文件。不要使用仓库页面绿色按钮中的「Download ZIP」，那是源码。

| 平台 | 文件 | 说明 |
|---|---|---|
| macOS 14+（Apple Silicon / Intel） | `MeloLyrics-1.1.2-macOS-universal.zip` | 解压后双击 **Install.command** |
| Windows 10 / 11 x64 | `MeloLyrics-1.1.2-x64-Setup.exe` | 安装版，创建「开始」菜单入口 |
| Windows 10 / 11 x64 | `MeloLyrics-1.1.2-x64-Portable.zip` | 免安装版，解压即用 |

macOS 发布包附有同名 `.sha256` 校验文件，Windows 的两个文件的校验值列在 `SHA256SUMS.txt` 中。

## macOS

### 准备

- macOS 14 或更高版本。
- 官方网易云音乐已安装在「应用程序」文件夹，官网安装包和 App Store 版本都可以。路径是 `/Applications/NetEaseMusic.app`，App Store 新装的版本显示为 `NeteaseMusic.app`。
- 在「访达」中双击 ZIP 解压。确认解压文件夹中有 `MeloLyrics.app`、`Install.command` 和 `Uninstall.command`。
- （可选）校验下载文件：在「终端」输入 `shasum -a 256 `（末尾留一个空格），把 ZIP 拖进窗口，按回车。输出应与 `.sha256` 文件的内容一致。

### 一键部署

双击 **Install.command**，系统会打开「终端」窗口运行脚本。脚本不联网，不需要 Node.js。安装和校验完成后，它会重新打开网易云音乐。如果正在听歌，可以等这首播完再运行。

部署过程中：

- 系统询问「终端」能否访问「下载」文件夹时，点「好」。
- Dock 会刷新一次。
- 系统通知会提示新增了后台项目。这是 MeloLyrics 的后台监听器，可以在「系统设置」›「通用」›「登录项」中看到（macOS 15 起为「登录项与扩展」）。
- 终端显示「部署完成」后，可以关闭终端窗口。

### 双击 .command 无法运行

发布包没有经过 Apple 公证。双击从浏览器下载的 `.command` 时，系统会提示「无法验证开发者」，或「Apple 无法验证“Install.command”是否包含恶意软件」。请点「完成」，不要点「移到废纸篓」。只需放行一次 **Install.command**：

- macOS 15 或更高版本：先双击一次，看到提示后点「完成」。打开「系统设置」›「隐私与安全性」，在「安全性」一栏点「仍要打开」，再输入登录密码或使用触控 ID 确认。
- macOS 14：按住 Control 键点按 **Install.command**，选择「打开」，再点「打开」。

部署脚本会先解除 `MeloLyrics.app` 和 **Uninstall.command** 的隔离标记，它们不需要再单独放行。

「隐私与安全性」中没有「仍要打开」时，用终端解除整个解压文件夹的隔离标记：打开「终端」，输入 `xattr -dr com.apple.quarantine `（末尾留一个空格），把解压文件夹拖进窗口，按回车，再重新双击 **Install.command**。这条命令只移除该文件夹内文件的下载标记，不会关闭系统的安全检查。

| 终端显示 | 处理方法 |
|---|---|
| `permission denied` | 解压工具丢失了执行权限。在终端输入 `chmod +x `（末尾留一个空格），把两个 `.command` 文件拖进窗口，按回车后重试。 |
| 请先将网易云音乐放到「应用程序」文件夹 | 把网易云音乐移到「应用程序」。 |
| 请将完整 ZIP 解压到同一文件夹后再运行 | 删除解压文件夹，重新解压整个 ZIP。 |
| 以 `codesign` 开头的报错 | 发布包不完整或已被改动。重新下载并解压。 |
| 请检查 Dock 中重复的网易云入口或失效的固定路径 | 见「已知问题」中的 Dock 一条。 |
| 网易云拒绝退出 | 安装已经完成。用 **⌘Q** 退出网易云，再重新打开。 |

### 手动安装

1. 用 **⌘Q** 完全退出网易云音乐。在终端输入 `cd` 和一个空格，把包含 `MeloLyrics.app` 的解压文件夹拖入终端，按回车。
2. 执行下面的命令。第一条安装后台监听器，第二条校验监听器、后台副本和 Dock 入口。

   ```sh
   ./MeloLyrics.app/Contents/MacOS/single-dock install &&
     ./MeloLyrics.app/Contents/MacOS/single-dock verify
   ```

3. 看到「单图标模式已启用」后，打开官方网易云音乐，播放一首歌并展开歌词页。

**按需启动。** 也可以把 `MeloLyrics.app` 拖到「应用程序」，跳过登录项。想用定制播放页时双击 **MeloLyrics** 即可。

### 日常使用与升级

部署后照常点击网易云音乐图标。原先固定在 Dock 的入口保留在原位。

1.0.3 起会自动更新：登录后约 20 秒检查一次，之后每 6 小时一次。点按「更多」菜单底部的版本行可以立即检查。新版的 SHA-256、代码签名和应用标识全部核对通过才会暂存。版本行显示「已就绪」后，用 **⌘Q** 退出网易云，下次打开就是新版。1.0.3 至 1.1.0 的用户会自动升到 1.1.1，之后不再需要 Node.js。

**手动升级。** 下载并解压新版，双击其中的 **Install.command**，不需要先卸载。1.0.2 及更早的版本（当时名为 HyperLyrics）没有自动更新，请这样部署一次。

**关闭自动更新。** 运行 `defaults write io.github.hypersheep1.hyperlyrics AutomaticUpdates -bool false`。关闭后点按版本行仍可手动检查。恢复时运行 `defaults delete io.github.hypersheep1.hyperlyrics AutomaticUpdates`。

### 卸载

双击解压文件夹中的 **Uninstall.command**。它停止后台监听器，移除登录项、后台副本、后台日志，以及旧版部署时下载的专用 Node.js。原先固定的网易云图标会指回官方应用。下次用 **⌘Q** 退出并重新打开网易云时恢复原版播放页。

手动卸载：在解压文件夹中运行 `./MeloLyrics.app/Contents/MacOS/single-dock remove`，看到「已完成 remove」后退出并重新打开网易云。

### 部署会改动的内容

部署只写入当前用户的目录，不修改网易云本身，也不需要管理员密码。

| 位置 | 内容 |
|---|---|
| `~/Library/Application Support/io.github.hypersheep1.hyperlyrics/` | 后台副本 `MeloLyrics.app`，自动更新的状态和暂存的新版 `update/` |
| `~/Library/LaunchAgents/io.github.hypersheep1.hyperlyrics.watch.plist` | 登录项。登录后运行后台监听器，网易云启动时加载播放页 |
| `~/Library/Logs/MeloLyrics/watch.log` | 后台日志 |
| Dock | 网易云的固定图标指向官方应用。「最近使用的 App」中重复的网易云图标会被移除 |

## Windows

### 准备

- Windows 10 或 Windows 11，64 位。
- 已安装官方网易云音乐电脑版（`cloudmusic.exe`），以普通权限运行。网易云以管理员权限运行时无法接入。

### 安装版

1. 运行 `MeloLyrics-1.1.2-x64-Setup.exe`。
2. 选择安装目录。有其他磁盘时默认装在非系统盘，只有一块盘时默认 `%LOCALAPPDATA%\MeloLyrics-Windows`。选非空目录时会自动建 `MeloLyrics-Windows` 子目录。
3. 安装完成后，MeloLyrics 在托盘后台运行。打开网易云，播放一首歌并展开歌词页。

安装程序创建「开始」菜单入口，不需要管理员权限。

### 免安装版

把 `MeloLyrics-1.1.2-x64-Portable.zip` **完整解压**到一个可写的专用文件夹，双击 `MeloLyrics.exe`。免安装版不会写入开机启动项。

### 「Windows 已保护你的电脑」

程序没有代码签名证书，第一次运行时 SmartScreen 会拦截。点「更多信息」，再点「仍要运行」。

### 托盘菜单

右键托盘里的 MeloLyrics 图标：

- **打开网易云音乐** / **重开网易云以接入**：网易云已在运行但未接入时，重开一次以接收本机调试端口。
- **登录 Windows 后自动启动监听**：勾选后开机自动运行。
- **检查更新** / **自动检查并安装更新**：默认开启自动更新，每次启动网易云自动检测一次，后台每 6 小时定时检测一次，也可随时点按立即检查（播放页「更多」菜单底部同样显示更新状态与手动检查入口）。新版经 SHA-256 与结构校验暂存后，在退出网易云时自动升级。
- **查看日志** / **打开程序目录**：日志是程序目录里的 `MeloLyrics.log`，上一轮保留为 `MeloLyrics.prev.log`。
- **退出 MeloLyrics**：退出并恢复原版播放页。

### 字体

Windows 版默认使用随包附带的开源字体：西文 Inter，中文思源黑体，均为 SIL OFL 1.1 许可。

本机已有 SF Pro 和苹方时，MeloLyrics 会优先使用它们。它按顺序查找下面几个位置的 `SF-Pro.ttf` 和 `PingFangSC-Regular.ttf`、`PingFangSC-Medium.ttf`、`PingFangSC-Bold.ttf`：

1. `%LOCALAPPDATA%\MeloLyrics-Windows\fonts\`
2. 程序目录里的 `windows\fonts\`
3. 当前用户的字体目录与系统字体目录

只找到其中一种时，缺的那一种回退到开源字体。都没有时，回退到系统的 Segoe UI 和微软雅黑。放入或删除字体后，完全退出网易云再打开即可生效。

### 卸载与升级

双击程序目录里的 `Uninstall.exe`，或在「设置」›「应用」›「已安装的应用」中卸载。卸载只删除本程序安装的文件。免安装版直接退出后删除文件夹即可。

Windows 安装版与便携版均支持自动更新：每次启动网易云自动检查一次，后台每 6 小时检查一次，校验 SHA-256、GitHub 摘要与包结构后暂存，在网易云退出空闲时静默替换并重启监听（保留开机自启设置与自备字体）。可在托盘菜单取消勾选「自动检查并安装更新」关闭自动检测，关闭后仍可手动检查或下载新版覆盖安装。

## 工作方式

MeloLyrics 在运行中的网易云窗口里加载播放页，不修改网易云的安装文件。启动时，它为官方客户端分配一个只监听 `127.0.0.1` 的临时调试端口，核对监听进程后再连接。能访问该端口的本机程序可以连接网易云页面并执行脚本。网易云冷启动时会重开一次，以接收这次的启动参数。

两个平台都用原生程序完成接入：macOS 是 Swift 编写的 `attach-player`，Windows 是 C# 编写的 `MeloLyrics.exe`。页面代码两端共用，构建时打包成一个脚本。

macOS 播放页已在网易云音乐 3.1.12、Apple Silicon 上实测，Intel 版本已通过构建和签名检查。网易云更新到尚未实测的版本时，日志会记录一条提醒，定制界面仍会尝试加载。登录时若网易云已经打开，监听器会保留当前播放会话。仍显示原版界面时，用 **⌘Q** 退出网易云再打开。

### 网络与隐私

播放页只向 `music.163.com` 请求当前歌曲的逐词歌词和节拍数据，请求不携带登录 Cookie。

两平台的后台监听器会向 `api.github.com` 查询本仓库的最新发布（每 6 小时一次；Windows 版在每次启动网易云时也会自动检查一次），有新版时从 GitHub 下载发布包和校验文件。这些请求只走 HTTPS 且只带 `MeloLyrics/版本号` 作为 User-Agent。可在对应平台关闭自动更新。

MeloLyrics 不收集、也不上传任何使用数据。

## 已知问题

- **拖拽窗口时仍会卡顿。** 连续放大或缩小窗口时，画面偶尔会停顿。
- **启动后只出现部分控件。** 查看日志中加载失败的模块。macOS 在「访达」按 **⇧⌘G** 输入 `~/Library/Logs/MeloLyrics/watch.log`；Windows 在托盘菜单点「查看日志」。
- **升级后仍显示旧控件。** 已打开的播放页沿用旧界面。完全退出网易云再打开。
- **（macOS）安装或卸载时提示 Dock 入口重复或失效。** 从 Dock 移除多余或失效的固定项，保留一个指向官方网易云的图标，或暂时全部取消固定，然后重试。
- **部分歌曲只有整行高亮，或翻译键呈灰色。** 逐词高亮需要这首歌有逐词时间，翻译键需要网易云提供译文。取词时断网的话，恢复网络后切到另一首歌再切回来即可。
- **试听歌曲点击某句歌词没有跳转。** 歌词定位遵循网易云的试听范围。

## 反馈问题

请在 [Issues](https://github.com/Hypersheep1/melolyrics/issues) 中提交，并附上：

- 系统版本。macOS 注明芯片类型（苹果菜单 ›「关于本机」）。
- 网易云音乐版本。
- 日志的最后 20 行，粘贴前可以删去其中的用户名。macOS 运行 `tail -n 20 ~/Library/Logs/MeloLyrics/watch.log | pbcopy` 复制到剪贴板；Windows 打开 `MeloLyrics.log` 复制末尾。
- 复现步骤和截图。

## 从源码构建

- macOS：在仓库根目录运行 `./build.zsh`。需要 Xcode 命令行工具和 Node.js 22 或更高版本。Node.js 只用来在构建时生成页面脚本，发布包和用户机器都不需要它。
- Windows：运行 `windows/build.ps1 -Destination <输出目录>`。需要 Node.js 与系统自带的 .NET Framework。详见 [windows/README-Windows.md](./windows/README-Windows.md)。

参与开发前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 使用须知

- MeloLyrics 是个人开发的非官方项目，与网易公司、Apple 和 Microsoft 均无关联。
- MeloLyrics 在本机改变网易云客户端的页面显示，依赖客户端的内部结构。网易云更新后，部分功能可能失效。你可以随时卸载恢复原版。

## 许可证

Copyright © 2026 Hypersheep1。MeloLyrics 采用 GNU 通用公共许可证第 3 版（`GPL-3.0-only`）。按许可证条款，本软件不附带任何担保。[许可证全文](./LICENSE)
