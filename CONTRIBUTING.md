<!-- [POS]: 贡献指南。开发环境、测试与提交要求的唯一入口。PR 模板的检查项与本文一致。 -->
<!-- [PROTOCOL]: Update this header on change, then check AGENTS.md -->

# 参与贡献

欢迎提交问题反馈、功能建议和代码。

## 提交问题

- 问题反馈和功能建议请用 [Issues](https://github.com/Hypersheep1/melolyrics/issues/new/choose) 中的表单。
- 安全问题请按 [SECURITY.md](./SECURITY.md) 私密报告，不要公开提交。

## 开发环境

- macOS 版：macOS 14 或更高版本，已安装 Xcode 命令行工具。官方网易云音乐 3.1.12。
- Windows 版：Windows 10 / 11 x64，系统自带的 .NET Framework。官方网易云音乐电脑版。
- Node.js 22 或更高版本。只在构建和测试时需要，用户机器不运行 Node.js。

先读根目录的 [AGENTS.md](./AGENTS.md)，再读要改动目录中的 AGENTS.md。它们记录每个文件的职责和项目约定。

## 必须遵守的约定

- **注入代码只用 Chromium 116 支持的写法。** 网易云 macOS 3.1.12 的网页内核是 Chromium 116，比测试用的 Chrome 旧得多。例如 `background-clip:text` 必须同时写 `-webkit-` 前缀。`tests/host-compat.test.mjs` 检查已确认的版本门槛。
- **Windows 专属改动放在 `host.windows` 分支内。** Windows 版的网页内核是 CEF 91，缺 `:has` 等写法。共用模块的 macOS 行为不能因 Windows 适配而改变。
- **页面模块不能引用模块外的变量。** 页面模块以 `fn.toString()` 注入，依赖一律作为参数传入，注入调用由 `src/page-modules.mjs` 统一生成。
- **内部标识沿用旧名。** 应用标识 `io.github.hypersheep1.hyperlyrics`、登录项标签和 `hl-` 前缀不要改名，否则已部署的用户无法升级和卸载。
- **单个文件不超过 800 行。**
- **文件头部说明与代码同步。** 每个源码文件开头有 INPUT、OUTPUT、POS 说明。新增、删除或改名文件时，同步所在目录的 AGENTS.md。

## 测试

```sh
# 单元测试
node --test tests/*.test.mjs

# 浏览器夹具：在本机 Chromium 中运行，可指定单个用例
node tests/run-browser.mjs queue-flash --motion both --compat both

# 完整构建：语法与单元检查、更新器与接管测试、双架构编译、签名和发布包验证
./build.zsh

# 监听器与安装助手的隔离场景
python3 tests/watch-session.test.py <临时目录> --updates
python3 tests/watch-health.test.py <临时目录>
```

推送 main 或开 PR 时，GitHub Actions 在 macOS 上运行完整构建，同时把浏览器夹具分 4 组并行运行，在 Windows 上构建安装版与免安装版。两端安装包可在该次运行的 Artifacts 中下载试用。

改动页面代码或样式时，运行相关的浏览器夹具。`--compat 116` 按 Chromium 116 过滤 CSS。部分计时相关的夹具在机器负载高时会偶发失败，请单独重跑确认。新增夹具时，把它加进 `.github/workflows/ci.yml` 中耗时最短的一组。用例说明见 [tests/AGENTS.md](./tests/AGENTS.md)。

## 提交 PR

- 从 `main` 新建分支，一个 PR 只做一件事。
- 提交信息用中文，第一行写清改动的效果。
- 修复问题时，先补一个在修复前失败的测试。
- 界面改动附截图或录屏。
- 提交 PR 即表示你同意以 [GPL-3.0-only](./LICENSE) 授权你的贡献。
