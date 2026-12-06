# MeloLyrics Windows 测试版 15

**超轻量原生架构（零 Node.js 运行时）**　彻底移除 92 MB `node.exe` 与后台子进程，由单个原生 `MeloLyrics.exe` 进程内置异步 `ClientWebSocket` CDP 接入、本地回环字体服务与 IP Helper API 端口校验。后台仅驻留 1 个轻量进程、0 子进程轮询，空闲 CPU 趋近 0%、内存占用大幅下降，安装包体积缩减过半且秒级安装。

**免安装使用**　完整解压便携 ZIP 到可写的专用文件夹，双击 `MeloLyrics.exe`。首次运行会用 .NET 内置解压展开可选外部字体包（兼容所有 Windows 10 / Windows 11 x64，不依赖 `tar.exe` / `xz` / Node.js），不会擅自写入开机启动项；需要登录自启时在托盘右键勾选「登录 Windows 后自动启动监听」。

**安装使用**　运行 `Setup.exe`，选择安装目录（可用时默认非系统盘，单盘电脑默认 `%LOCALAPPDATA%\MeloLyrics-Windows`；选非空目录自动拼接 `MeloLyrics-Windows` 子目录）。安装程序创建「开始」菜单入口，默认仅启动后台监听器。

**渐进圆角、字重与高帧率渲染**　主窗口与页面卡片（专辑封面 2%/7%、更多菜单 12px、播放队列 18px、封面 5px、弹窗 12px）全面实现 `radius.css` 定义的精确圆角尺寸与 Apple G2 连续曲率渐进圆角（`smooth = 0.6`）。主窗口圆角改由事件驱动 `SetWinEventHook` 维护，拖动窗口期间零重设区域（彻底消除 Win10 拖拽抖动）并叠加硬件抗锯齿 1px 渐进圆角内描边。外部歌单列表修正了非播放曲目与当前播放曲目的字重层级（未播放 `400`、正在播放 `600`）。逐词歌词改由 GPU 合成器层直接驱动 `opacity` + `transform` 并隔离模糊邻行图层，保持零像素变化的同时大幅提升高刷逐词帧率。切换回「网易云原版」时布局下拉框与选项采用高对比度深色胶囊与深色弹出菜单。

**自动更新**　安装版与便携版均内置自动更新：每次启动网易云自动检测一次，后台每 6 小时定时检测一次（失败后 30 分钟重试），也可在托盘菜单或播放页「更多」菜单底部随时手动检查。仅经 HTTPS 访问 GitHub Releases，核对 `SHA256SUMS.txt`、GitHub 摘要、版本标识与包结构后暂存至 `%LOCALAPPDATA%\MeloLyrics-Windows\update\`，待网易云退出空闲时静默升级（保留原开机自启设置与用户自备字体）。可在托盘菜单取消勾选「自动检查并安装更新」关闭定时与启动检测。

**卸载**　双击目录里的 `Uninstall.exe`，或在 Windows 设置「已安装的应用」中卸载（支持 `/S` 静默卸载）。日志位于 `MeloLyrics.log`（上一轮日志保留为 `MeloLyrics.prev.log`）。

**字体**　本机已有 SF Pro 与苹方（`SF-Pro.ttf`、`PingFangSC-Regular/Medium/Bold.ttf`）时优先使用。缺少时使用 Inter（西文）与思源黑体（中文）。本机也没有这两套字体时，MeloLyrics 首次启动后从 GitHub 上的官方仓库下载到程序目录 `windows\fonts\`，核对 SHA-256 后启用，下次打开网易云生效。两套字体均为 SIL OFL 1.1 许可。查找顺序为 `%LOCALAPPDATA%\MeloLyrics-Windows\fonts\`、程序目录 `windows\fonts\`、当前用户字体目录、系统字体目录。放入或删除字体后，完全退出网易云再打开即可生效。

**构建与许可**　构建仅需本机 Node.js（仅构建期生成 `windows/page-bundle.js`，不随安装包分发）与系统 .NET Framework。向 `windows/build.ps1` 传入 `-Destination` 即可打出安装包，字体在用户机器上按需下载；额外传入 `-FontsDir <目录>` 会把目录中的 `.ttf` 打进 `fonts.zip`，同目录的 `OFL-*.txt` 许可证一并放入安装包。只放可再分发的字体，详见 `THIRD-PARTY-NOTICES.txt`。
