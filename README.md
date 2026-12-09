# MeloLyrics

为网易云音乐提供逐词歌词、专辑色背景和响应式播放控件，**支持 macOS 和 Windows**。视觉与动效参考 Apple Music，音乐仍由网易云官方客户端播放。

> 原名 HyperLyrics。从 1.1.1 起，两个平台都不再需要安装 Node.js。

https://github.com/user-attachments/assets/9e700af2-9f75-4313-8231-b04e62ad51b6

- **逐词歌词。** 随演唱逐字点亮，字词连成波浪依次抬起，慢唱时发光，换行时整行上移回弹。歌词字号可在歌名旁的「更多」菜单中调为更小、小、标准、大或特大。
- **专辑色背景。** 背景从封面取色并持续流动，有节拍数据时随鼓点轻轻起伏。
- **播放控件。** 进度条连续前进，点击歌词即可定位。右下角在歌词、播放队列和居中封面之间切换，纯音乐和暂无歌词的歌曲直接居中封面。网易云的原版按钮全部隐藏。
- **统一字体。** macOS 使用苹方与 SF Pro。Windows 本机装有 SF Pro 和苹方时优先使用，否则使用开源的 Inter 与思源黑体，本机没有时自动下载。
- **自动更新。** 每 6 小时检查一次新版（Windows 每次打开网易云时也检查），退出网易云时再替换。

| macOS | Windows |
|---|---|
| <img alt="macOS 播放页：左侧为封面、进度条与播放控件，右侧为正在演唱的歌词" src="docs/macos-playback.png" /> | <img alt="Windows 播放页：与 macOS 相同的布局、歌词与控件，窗口为连续曲率圆角" src="docs/windows-playback.jpg" /> |

> Windows 截图拍摄时本机装有 SF Pro 和苹方。默认的 Inter 与思源黑体字形会略有不同。

## 下载

从 [Releases](https://github.com/Hypersheep1/melolyrics/releases/latest) 下载。不要用绿色按钮里的「Download ZIP」，那是源码。

| 平台 | 文件 |
|---|---|
| macOS 14+（Apple Silicon / Intel） | `MeloLyrics-1.1.4-macOS-universal.zip` |
| Windows 10 / 11 x64 安装版 | `MeloLyrics-1.1.4-x64-Setup.exe` |
| Windows 10 / 11 x64 免安装版 | `MeloLyrics-1.1.4-x64-Portable.zip` |

校验值见同名 `.sha256`（macOS）和 `SHA256SUMS.txt`（Windows）。

## macOS

**安装。** 确认官方网易云音乐在「应用程序」文件夹里，解压 ZIP，双击 **Install.command**。脚本会安装后台监听器并重新打开网易云。系统询问能否访问「下载」文件夹时点「好」。

**提示「无法验证开发者」。** 发布包没有经过 Apple 公证，只需放行 **Install.command** 一次：

- macOS 15 及以上：先双击一次，点「完成」。在「系统设置」›「隐私与安全性」中点「仍要打开」。
- macOS 14：按住 Control 键点按 **Install.command**，选择「打开」。

还是打不开时，在终端运行 `xattr -dr com.apple.quarantine `（末尾留一个空格），把解压文件夹拖进窗口，按回车后重试。提示 `permission denied` 时，改用 `chmod +x `，把两个 `.command` 文件拖进窗口。

**手动安装。** 按 **⌘Q** 退出网易云，在终端进入解压文件夹，运行：

```sh
./MeloLyrics.app/Contents/MacOS/single-dock install &&
  ./MeloLyrics.app/Contents/MacOS/single-dock verify
```

看到「单图标模式已启用」后打开网易云。不想装登录项的话，也可以把 `MeloLyrics.app` 拖到「应用程序」，需要时双击它启动。

**升级。** 1.0.3 起自动更新。「更多」菜单底部的版本行显示「已就绪」后，按 **⌘Q** 退出网易云，再打开就是新版。也可以下载新版重新运行 **Install.command**。关闭自动更新：`defaults write io.github.hypersheep1.hyperlyrics AutomaticUpdates -bool false`。

**卸载。** 双击 **Uninstall.command**，然后按 **⌘Q** 退出并重新打开网易云。

### 部署会改动的内容

部署只写入当前用户目录，不修改网易云本身，也不需要管理员密码。

| 位置 | 内容 |
|---|---|
| `~/Library/Application Support/io.github.hypersheep1.hyperlyrics/` | 后台副本与自动更新暂存 |
| `~/Library/LaunchAgents/io.github.hypersheep1.hyperlyrics.watch.plist` | 登录项，运行后台监听器 |
| `~/Library/Logs/MeloLyrics/watch.log` | 后台日志 |
| Dock | 网易云的固定图标指向官方应用，移除重复的最近项 |

## Windows

**安装。** 运行 `Setup.exe`，或把 `Portable.zip` 完整解压到一个专用文件夹后运行 `MeloLyrics.exe`。MeloLyrics 在托盘后台运行，打开网易云播放一首歌即可。网易云不能以管理员权限运行。

**提示「Windows 已保护你的电脑」。** 程序没有代码签名，点「更多信息」›「仍要运行」。

**托盘菜单。** 右键托盘图标，可以重开网易云以接入、设置开机自启、检查更新、查看日志或退出。退出后恢复原版播放页。

**字体。** 把 `SF-Pro.ttf` 与 `PingFangSC-Regular.ttf`、`PingFangSC-Medium.ttf`、`PingFangSC-Bold.ttf` 放进 `%LOCALAPPDATA%\MeloLyrics-Windows\fonts\` 或系统字体目录，就会优先使用它们，完全退出网易云再打开后生效。没有这些字体时，首次启动会下载 Inter 与思源黑体（约 18 MB），下次打开网易云生效。

**升级与卸载。** 1.1.2 起自动更新，新版校验通过后在退出网易云时静默安装，可在托盘菜单取消「自动检查并安装更新」。1.1.1 请手动下载新版覆盖安装。卸载用程序目录里的 `Uninstall.exe`，或在「设置」›「应用」中卸载。

## 网络与隐私

MeloLyrics 在运行中的网易云窗口里加载播放页，不修改网易云的安装文件。它为网易云分配一个只监听 `127.0.0.1` 的调试端口，能访问这个端口的本机程序可以在网易云页面中执行脚本。

播放页只向 `music.163.com` 请求逐词歌词和节拍数据，不携带登录 Cookie。两个平台每 6 小时向 GitHub 查询一次新版，Windows 每次打开网易云时也查询一次。Windows 本机缺少字体时，从 `raw.githubusercontent.com` 下载一次 Inter 与思源黑体。MeloLyrics 不收集任何使用数据。

## 已知问题

- **拖动或缩放窗口时偶尔卡顿。**
- **只出现部分控件，或升级后仍是旧界面。** 完全退出网易云再打开。仍不正常时，附上日志反馈。
- **只有整行高亮，或翻译键是灰色。** 这首歌没有逐词时间或译文。
- **（macOS）提示 Dock 入口重复或失效。** 从 Dock 移除多余的网易云图标后重试。

## 反馈问题

在 [Issues](https://github.com/Hypersheep1/melolyrics/issues) 中提交，并附上：

- 平台：macOS，或 Windows 安装版、免安装版。
- 系统版本。macOS 注明芯片，Windows 注明显示缩放比例。
- 网易云音乐版本。
- 日志的最后 20 行。macOS 运行 `tail -n 20 ~/Library/Logs/MeloLyrics/watch.log | pbcopy`；Windows 打开程序目录里的 `MeloLyrics.log`，闪退时一并附上 `MeloLyrics.prev.log`。
- 复现步骤和截图。

## 从源码构建

macOS 运行 `./build.zsh`，Windows 运行 `windows/build.ps1`，两者都需要 Node.js 22 或更高版本，只在构建时使用。详见 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [windows/README-Windows.md](./windows/README-Windows.md)。

## 使用须知

MeloLyrics 是个人开发的非官方项目，与网易公司、Apple 和 Microsoft 均无关联。它依赖网易云客户端的内部结构，网易云更新后部分功能可能失效，可以随时卸载恢复原版。

## 许可证

Copyright © 2026 Hypersheep1。采用 [GPL-3.0-only](./LICENSE) 许可，不附带任何担保。
