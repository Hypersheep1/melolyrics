# windows/

> L2 | Parent: ../AGENTS.md

Windows x64 版。C# 原生托盘程序在进程内经 ClientWebSocket 接入网易云的 CEF 页面，用户机器不需要 Node.js。页面代码与 macOS 共用 src/ 的模块。

网易云 Windows 版的网页内核是 CEF 91，不支持 `:has`、独立的 `translate` 属性与 `linear()`。共用模块读取 `host.windows` 分支处理，macOS 行为不得因此改变。Windows 专属的页面改动一律放在 `host.windows` 判断内。

Launcher.cs、NativeBridge.cs、PlayerCorners.cs 与 WindowsUpdater.cs 均按职责拆分为 ≤800 行模块并补齐 L3 头部。全部 C# 文件均有 L3 头部。

- `page-bundle.mjs` 构建期入口，只由 build.ps1 调用。复用 src/page-source.mjs 的字体巡检与模块装入，生成 host.windows 为真且带无 data-testid 封面后备选择器的 windows/page-bundle.js。VERSION 为 Windows 版本号，与 src/release-notes.mjs 一致，供更新说明判断是否弹出。字体列表留作占位符，NativeBridge.cs 运行时填入。
- `client-theme.mjs` 页面模块。按 NativeBridge 交来的字体列表注册 @font-face，字体栈依次为 SF Pro、Inter、苹方、思源黑体、Segoe UI 与微软雅黑。西文字族限定西文 unicode-range，中文落到中文字族。歌词另注册西文与中文两个 700 字重字族。网易云全部页面统一使用这一组字体栈。注入 kit/ 的圆角与图标样式，并清理已离场节点的 ResizeObserver 监听。
- `kit/radius.css` 圆角变量与规则的唯一来源，数值与 macOS 版一致。
- `kit/icons.css` 17 张独立遮罩图，替换 playback-style.mjs 的图集写法，并兼容 data-hl-win-role 后备角色标记。Windows 125%/150% 缩放下切图集会采样到相邻格产生竖线。macOS 由 render-symbols 在本机生成图集。
- `kit/client.css` 网易云外壳与各页面内容的字体与外观规则，覆盖导航后挂载的控件。保留图标字体与等宽文本。
- `Launcher.cs` 托盘入口。安装 WindowsFormsSynchronizationContext 与全局异常捕获（UI 线程、应用域、未观察任务）并写入日志，定时巡检网易云进程，按需以本机调试端口重开客户端，经 NativeBridge.cs 接入页面。集成 WindowsUpdater（每次网易云启动与后台每 6 小时自动检测、托盘检查与开关、空闲自动升级与 `--apply-portable` 应用入口）。冷启动时缩短重开等待。管理登录自启、重连与日志。
- `PlayerDiscovery.cs` 从 Launcher.cs 拆分。经 IP Helper API 校验 127.0.0.1 监听端口归属，经 WinVerifyTrust 验证官方网易云签名并安全读取进程路径、启动时间、退出状态与主窗句柄。
- `NativeBridge.cs` 进程内 CDP 会话与会话调度器（CdpPageSession / NativeWorker）。只连接 127.0.0.1 上的 orpheus 页面，不走系统代理。桥接 hlUpdateRequest 与 window.__hlUpdate 版本状态，监听 hlModuleFailed 与 Inspector.targetCrashed，并记录网易云异常退出码。读取 windows/page-bundle.js 并填入字体列表。
- `LoopbackFontServer.cs` 从 NativeBridge.cs 拆分。每次会话新建回环 HTTP 字体与四角色彩服务，限制单次请求超时，按 %LOCALAPPDATA%\MeloLyrics-Windows\fonts、windows\fonts、用户字体目录、系统字体目录顺序查找字体。MissingOpenFonts 按同一顺序判断：拉丁字族缺 SF Pro 与 Inter、中文字族缺苹方与思源黑体时，列出要下载的开源字体。
- `FontDownloader.cs` Launcher 启动时在后台调用一次。经 GitHubReleaseTransport 只走 HTTPS 下载缺少的字体到 windows\fonts。地址固定到上游提交：Inter 取自 google/fonts，思源黑体取自 adobe-fonts/source-han-sans，与 1.1.2 随包字体逐字节相同。长度与 SHA-256 不符即丢弃，失败在下次启动重试。新字体在下次接入网易云时生效。
- `ReleaseTransport.cs` Windows 自动更新的传输与解析层。强制 HTTPS（启用 TLS 1.2+）、拒绝 HTTP 降级重定向与 64 MB 以上超限响应，校验 GitHub Releases 标签、资产名、SHA256SUMS.txt 与 API digest。
- `WindowsUpdater.cs` Windows 自动更新调度与暂存层。区分安装版（Setup.exe /verify 校验与 /upgrade 静默升级）、便携版（Portable.zip 校验与 --apply-portable 替换并保留自备字体）与开发目录（禁用）。每次网易云启动自动检测一次，后台每 6 小时定时检测（失败 30 分钟重试），网易云空闲时自动升级并重启监听；支持托盘与播放页手动检查及注册表开关。
- `PlayerCorners.cs` 用事件钩子维护主窗口的连续曲率圆角与四个抗锯齿角帽。强制经 UI 线程同步上下文更新角帽颜色并捕获全部回调异常，拖动期间隐藏角帽，最小化与过渡态不改窗口区域。
- `SquircleGeometry.cs` 从 PlayerCorners.cs 拆分。负责 Apple G2 连续曲率多边形区域与 8-bit 抗锯齿角帽位图渲染与分层窗口上传。
- `SharedAssets.cs` 首次运行时用 .NET 内置解压展开 fonts.zip，按构建期哈希逐个校验字体；支持静默或带进度窗展开。
- `Setup.cs` 当前用户的离线安装程序。/verify 把同一份载荷解到新的隔离目录检查；/upgrade 静默升级并保留原开机自启设置与用户自备字体。
- `Uninstall.cs` 图形卸载程序，只删除本构建拥有的文件、更新暂存目录与自动更新设置，支持 /S 静默卸载。
- `ShortcutIntegration.cs` 登录自启、开始菜单入口与旧快捷方式的备份和还原。
- `build.ps1` 用 Node 生成页面脚本，用系统 .NET Framework 编译 MeloLyrics.exe、Setup.exe 与 Uninstall.exe。发布包不带字体，由 FontDownloader 按需下载，两个下载文件名计入卸载清单。传入 -FontsDir 时仍可把目录中的 .ttf 打进 fonts.zip。
- `app.manifest` 声明 PerMonitorV2 DPI 感知与 Windows 10/11 兼容性。
- `MeloLyrics.ico` 程序与托盘图标。
- `README-Windows.md` 随 Windows 包分发的说明：免安装与安装、卸载、日志、字体查找顺序与按需下载、构建与许可。
- `THIRD-PARTY-NOTICES.txt` 程序的 GPL 声明，按需下载的 Inter 与思源黑体的来源与 OFL 1.1 声明，以及用户自备字体的说明。发布包不含字体文件。

[PROTOCOL]: Update this header on change, then check AGENTS.md
