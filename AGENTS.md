# MeloLyrics

原名 HyperLyrics。应用标识 io.github.hypersheep1.hyperlyrics、登录项标签、部署目录和页面的 hl- 前缀属于内部标识，沿用旧名。改动它们会使已部署的登录项、目录与卸载失配。

网易云 macOS 3.1.12 的网页内核是 Chromium 116，Windows 版是 CEF 91。测试用的系统 Chrome 远比两者新。注入的页面代码与样式只用 Chromium 116 支持的写法。例如 background-clip:text 必须同时写 -webkit- 前缀，未加前缀的写法到 Chromium 120 才支持。tests/host-compat.test.mjs 检查这一条。CEF 91 另缺的写法在 `host.windows` 分支中处理，见 windows/AGENTS.md。

页面模块以 fn.toString() 注入，函数体内不能引用模块外的变量。依赖一律作为参数传入，由 src/page-modules.mjs 统一生成注入调用。正式注入与浏览器夹具都用它，不要在夹具里手写序列化。

两个平台的用户机器都不运行 Node.js。Node 只在构建期把页面模块拼成一个脚本：macOS 写出 Resources/page.js，由 Swift 的 attach-player 注入；Windows 写出 windows/page-bundle.js，由 C# 的 NativeBridge 注入。

single-dock 解析 `launchctl print` 的文本输出判断登录项状态。该输出没有稳定格式承诺。系统升级后 health 或 Install 报登录项状态未知时，先核对这段解析。

macOS 14+ · Swift · AppKit · WebGL · LaunchServices · launchd · Chromium DevTools Protocol · Windows 10/11 x64 · C# .NET Framework · Node.js 22+（仅构建）

<directory>
src/ - 两个平台共用的播放页模块，以及 macOS 的启动器、attach-player、Dock 监听器与自动更新。歌词详情沿用官方主窗尺寸限制。修改运行行为时先读 src/AGENTS.md。
windows/ - Windows x64 托盘程序、安装与卸载、构建脚本和 Windows 专属样式。见 windows/AGENTS.md。
tests/ - 歌词、播放控件、音频节拍、页面接管与自动更新回归。运行方式见 tests/AGENTS.md。
docs/ - README 引用的两张播放页截图。不进发布包。
dist/ - 构建脚本生成含部署与卸载命令的通用 ZIP 和 SHA-256 校验文件。Git 忽略此目录。
</directory>

<config>
src/Info.plist - 定义应用标识、版本和最低系统版本。构建脚本由此读取发布参数。用文本替换改版本号，PlistBuddy 写回会丢掉 L3 注释。改版本号时同步 windows/page-bundle.mjs、windows/build.ps1、windows/app.manifest 与 src/release-notes.mjs，tests/whats-new.test.mjs 校验更新说明与两端版本一致。
build.zsh - 需要 Node.js 22+：执行语法和单元检查，生成 Resources/page.js。用假发布源运行更新器测试，用虚拟时钟运行接管测试。编译两个架构，签名应用，验证解压后的发布包。五个助手均以 macOS 14 为最低目标。发布包另含只有注释的 Resources/apply-fonts.mjs，让 1.0.3 至 1.1.0 的更新器接受新包，不能删除。
Install.command - 解压后双击部署。用户放行一次后，脚本解除应用与卸载命令的下载隔离。复用 single-dock 选取唯一的官方网易云目录，再退出重开。不需要 Node.js，不联网。发布包内文件名只用 ASCII，部分解压工具会把中文文件名解成乱码。
Uninstall.command - 双击清理用户部署，保留原有网易云 Dock 位置。旧版下载的 Node 运行时一并删除。运行 single-dock 前解除应用的下载隔离。仓库源码中没有应用时，与 Install.command 一样经 build.zsh 构建。
LICENSE - GNU GPL 第 3 版全文。README 指定 GPL-3.0-only，发布包附带同一份原文。
README.md - 精简的双平台说明（Windows 字体缺失时按需下载，网络与隐私一节列出下载来源）：功能、下载表、macOS 安装与放行、手动安装、升级、卸载、部署会改动的内容，Windows 安装、SmartScreen、托盘菜单、字体、升级与卸载，网络与隐私、已知问题、反馈、源码构建与使用须知。「部署会改动的内容」是 SECURITY.md 引用的安全边界，删改须同步。两平台截图引用 docs/ 下的文件，演示视频用 GitHub 附件地址单独占一行，GitHub 渲染为播放器。下载文件名写有版本号，发布新版时与 Info.plist 和 windows/build.ps1 同步。
.gitignore - 排除构建产物、解压后的应用与 Finder 目录元数据。
CONTRIBUTING.md - 贡献指南。开发环境、项目约定、测试命令与 PR 要求。改动测试入口或约定时同步此文件。
CODE_OF_CONDUCT.md - 行为准则，改编自 Contributor Covenant 2.1。举报走 GitHub「Report content」，不公开维护者邮箱。
SECURITY.md - 安全策略。只修复最新版本。漏洞经 GitHub 私密漏洞报告提交。列出调试端口、自动更新与安装脚本三条安全边界。
.github/ISSUE_TEMPLATE/ - 问题反馈与功能建议表单，关闭空白 Issue。问题反馈字段与 README「反馈问题」一节同步。
.github/pull_request_template.md - PR 描述模板。检查项与 CONTRIBUTING.md 同步。
.github/workflows/ci.yml - 推送 main、PR 与手动触发时运行。一台 macOS 机器执行 build.zsh。另 4 台 macOS 机器按耗时分组并行跑浏览器夹具，失败的夹具重跑一次，未分组的夹具判失败。Windows 机器执行 build.ps1。两端安装包附在运行产物中。只读仓库，不发布。
</config>
