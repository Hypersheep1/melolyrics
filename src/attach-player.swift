/**
 * [INPUT]: watch-player 或 launch 启动本程序。OfficialPlayer 提供唯一的官方宿主路径。Resources/page.js 提供构建期拼好的页面源码。
 *           MacOS/render-symbols 在本机生成控件图标与窗口按钮图集，MacOS/glass-controls 弹出系统菜单。官方客户端提供 127.0.0.1 上的 DevTools 端口。
 * [OUTPUT]: 实现 AttachHost：经 NSRunningApplication 找到并退出、重开官方主进程，经 sysctl 读取 argv，经 libproc 核对端口归属，
 *           经无代理的 URLSession 读取页面列表并建立 WebSocket。把图标 JSON 填入页面源码唯一的占位符。错误写入带时间的日志并以非零状态退出。
 * [POS]: 取代 Node 版字体客户端，跟随官方主进程的生命周期。会话逻辑在 attach-loop.swift，页面桥在 page-bridges.swift。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import AppKit
import Darwin

private let logTime: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
}()

private func report(_ message: String) {
    FileHandle.standardError.write(Data((logTime.string(from: Date()) + " " + message + "\n").utf8))
}

private func describe(_ error: Error) -> String {
    switch error {
    case let error as AttachError: return error.description
    case let error as RetryableAttachError: return error.description
    default: return error.localizedDescription
    }
}

// ============ 本机网络 ============
// 只连本机回环地址。不走系统代理，不跟随重定向。
private let loopback: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.connectionProxyDictionary = [:]
    configuration.timeoutIntervalForRequest = 1.2
    return URLSession(configuration: configuration)
}()

private final class RefuseRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? { nil }
}

@MainActor private final class LoopbackSocket: CDPSocket {
    private let task: URLSessionWebSocketTask

    init(url: URL) {
        task = loopback.webSocketTask(with: url)
        task.maximumMessageSize = 64 << 20
    }

    func open() async throws {
        task.resume()
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            var finished = false
            let finish: @MainActor (Error?) -> Void = { error in
                guard !finished else { return }
                finished = true
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
            task.sendPing { error in
                Task { @MainActor in finish(error.map { _ in RetryableAttachError(description: "无法连接 DevTools") }) }
            }
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(3))
                finish(RetryableAttachError(description: "连接 DevTools 超时"))
            }
        }
    }

    func send(_ text: String) { task.send(.string(text)) { _ in } }

    func receive() async throws -> String {
        switch try await task.receive() {
        case .string(let text): return text
        case .data(let data): return String(decoding: data, as: UTF8.self)
        @unknown default: return ""
        }
    }

    func close() { task.cancel(with: .normalClosure, reason: nil) }
}

private func freePort() throws -> Int {
    let descriptor = socket(AF_INET, SOCK_STREAM, 0)
    guard descriptor >= 0 else { throw AttachError(description: "无法分配本机端口。") }
    defer { Darwin.close(descriptor) }
    var address = sockaddr_in()
    address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET)
    address.sin_addr.s_addr = inet_addr("127.0.0.1")
    address.sin_port = 0
    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    let bound = withUnsafeMutablePointer(to: &address) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { generic in
            bind(descriptor, generic, length) == 0 && getsockname(descriptor, generic, &length) == 0
        }
    }
    guard bound else { throw AttachError(description: "无法分配本机端口。") }
    return Int(UInt16(bigEndian: address.sin_port))
}

// ============ 进程信息 ============
/// 读取进程的 argv。进程不存在或不属于当前用户时返回 nil。
private func processArguments(_ pid: pid_t) -> [String]? {
    var mib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
    var size = 0
    guard sysctl(&mib, 3, nil, &size, nil, 0) == 0, size > MemoryLayout<Int32>.size else { return nil }
    var buffer = [UInt8](repeating: 0, count: size)
    guard sysctl(&mib, 3, &buffer, &size, nil, 0) == 0 else { return nil }
    let argc = buffer.withUnsafeBytes { Int($0.loadUnaligned(as: Int32.self)) }
    var index = MemoryLayout<Int32>.size
    while index < size && buffer[index] != 0 { index += 1 }   // 可执行文件路径
    while index < size && buffer[index] == 0 { index += 1 }   // 对齐填充
    var arguments: [String] = []
    while arguments.count < argc && index < size {
        let start = index
        while index < size && buffer[index] != 0 { index += 1 }
        arguments.append(String(decoding: buffer[start..<index], as: UTF8.self))
        index += 1
    }
    return arguments.count == argc ? arguments : nil
}

/// 核对进程本身持有 127.0.0.1:port 上的 TCP 监听套接字，排除其他进程抢占端口。
private func listens(pid: pid_t, port: Int) -> Bool {
    let bytes = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, nil, 0)
    guard bytes > 0 else { return false }
    let stride = MemoryLayout<proc_fdinfo>.stride
    var descriptors = [proc_fdinfo](repeating: proc_fdinfo(), count: Int(bytes) / stride + 16)
    let filled = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, &descriptors, Int32(descriptors.count * stride))
    guard filled > 0 else { return false }
    for descriptor in descriptors.prefix(Int(filled) / stride) where descriptor.proc_fdtype == PROX_FDTYPE_SOCKET {
        var info = socket_fdinfo()
        let size = Int32(MemoryLayout<socket_fdinfo>.size)
        guard proc_pidfdinfo(pid, descriptor.proc_fd, PROC_PIDFDSOCKETINFO, &info, size) == size,
              info.psi.soi_family == AF_INET, info.psi.soi_kind == SOCKINFO_TCP else { continue }
        let tcp = info.psi.soi_proto.pri_tcp
        let local = tcp.tcpsi_ini
        if tcp.tcpsi_state == TSI_S_LISTEN, Int(UInt16(bigEndian: UInt16(truncatingIfNeeded: local.insi_lport))) == port,
           local.insi_laddr.ina_46.i46a_addr4.s_addr == inet_addr("127.0.0.1") { return true }
    }
    return false
}

private func run(_ executable: String, _ arguments: [String]) async throws -> Data {
    let process = Process()
    let output = Pipe()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    process.standardOutput = output
    process.standardError = FileHandle.nullDevice
    let finished = AsyncStream<Int32> { continuation in
        process.terminationHandler = { continuation.yield($0.terminationStatus); continuation.finish() }
    }
    try process.run()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    for await status in finished where status != 0 {
        throw AttachError(description: URL(fileURLWithPath: executable).lastPathComponent + " 退出状态 \(status)")
    }
    return data
}

// ============ 系统宿主 ============
@MainActor private final class SystemHost: AttachHost {
    private let contents: URL
    private var app = URL(fileURLWithPath: "/")
    private var executable = ""

    init(contents: URL) { self.contents = contents }

    var now: Double { ProcessInfo.processInfo.systemUptime * 1000 }
    func sleep(milliseconds: Double) async { try? await Task.sleep(for: .milliseconds(Int(milliseconds))) }
    var parentPID: pid_t { getppid() }
    func alive(_ pid: pid_t) -> Bool { kill(pid, 0) == 0 }
    func signalParent(_ pid: pid_t) { kill(pid, SIGUSR1) }
    func emit(_ line: String) { FileHandle.standardOutput.write(Data((line + "\n").utf8)) }
    func log(_ message: String) { report(message) }

    private func official() -> NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: OfficialPlayer.bundleID).first {
            $0.bundleURL?.resolvingSymlinksInPath().path == app.path
        }
    }

    func hostVersion() -> String {
        Bundle(url: app)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "未知"
    }

    /// 只认官方主程序启动的进程。路径对不上时返回 nil。
    func playerArguments(_ pid: pid_t) -> [String]? {
        guard let argv = processArguments(pid), argv.first == executable else { return nil }
        return argv
    }

    func ownsListener(pid: pid_t, port: Int) -> Bool { listens(pid: pid, port: port) }

    func selectPlayer(watchPID: pid_t, existing: Bool) async throws -> Player? {
        guard let found = OfficialPlayer.find() else { throw AttachError(description: "请在应用程序目录保留一份官方网易云音乐。") }
        app = found
        executable = found.appendingPathComponent("Contents/MacOS/NeteaseMusic").resolvingSymlinksInPath().path
        let current = watchPID != 0 ? watchPID : official()?.processIdentifier ?? 0
        if current > 0 {
            guard let argv = playerArguments(current) else {
                // 监听器已核对应用标识和目录。命令行仍对不上时写入日志，不静默退出。
                if watchPID != 0 && alive(current) { report("网易云主进程的启动路径不是 \(executable)，已跳过接管。") }
                return nil
            }
            let port = localPort(argv)
            if port > 0 { return Player(pid: current, port: port) }
            if existing || hasDebugFlag(argv) { return nil }
            guard try await quit(current) else { return nil }
        }
        return try await launch()
    }

    private func quit(_ pid: pid_t) async throws -> Bool {
        guard let entry = official(), entry.processIdentifier == pid, entry.terminate() else { return false }
        for _ in 0..<40 where alive(pid) { await sleep(milliseconds: 200) }
        if alive(pid) { throw AttachError(description: "网易云仍在运行，已保留当前窗口。") }
        return official() == nil
    }

    private func launch() async throws -> Player {
        let port = try freePort()
        _ = try await run("/usr/bin/open", [
            "-a", app.path, "--args", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=\(port)",
            // AppKit 在创建原生窗口前读取进程参数，单位为点。
            "-NSConvolutionOverride1", "26",
        ])
        let deadline = now + 15000
        while now < deadline {
            if let entry = official(), entry.processIdentifier > 0 {
                return Player(pid: entry.processIdentifier, port: port, launched: entry.launchDate?.timeIntervalSince1970)
            }
            await sleep(milliseconds: 160)
        }
        throw AttachError(description: "未找到启动后的网易云主进程。")
    }

    func listTargets(port: Int) async throws -> Any {
        let url = URL(string: "http://127.0.0.1:\(port)/json/list")!
        let (data, response) = try await loopback.data(for: URLRequest(url: url), delegate: RefuseRedirects())
        guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
            throw AttachError(description: "DevTools 尚未就绪")
        }
        return try JSONSerialization.jsonObject(with: data)
    }

    func socket(for url: URL) -> CDPSocket { LoopbackSocket(url: url) }

    /// 系统符号在用户本机渲染，不随发布包分发。渲染失败时用空图标，页面仍可使用。
    func pageSource() throws -> String {
        let page = contents.appendingPathComponent("Resources/page.js")
        guard let source = try? String(contentsOf: page, encoding: .utf8) else {
            throw AttachError(description: "缺少页面脚本 " + page.path)
        }
        var icons = #"{"miniIcon":"","transport":"","speakers":"","windowButtonsLight":"","windowButtonsDark":""}"#
        let renderer = Process()
        let output = Pipe()
        renderer.executableURL = contents.appendingPathComponent("MacOS/render-symbols")
        renderer.standardOutput = output
        renderer.standardError = FileHandle.nullDevice
        do {
            try renderer.run()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            renderer.waitUntilExit()
            guard renderer.terminationStatus == 0,
                  let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw AttachError(description: "输出无效")
            }
            icons = jsonText(object)
        } catch {
            report("render-symbols: " + describe(error))
        }
        return source.replacingOccurrences(of: "__HL_ICONS__", with: icons)
    }

    func startBridges(pid: pid_t, requestCheck: (() -> Void)?) -> PageBridges {
        let version = Bundle(url: contents.deletingLastPathComponent())?
            .object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        return Bridges(glass: GlassBridge(binary: contents.appendingPathComponent("MacOS/glass-controls"), pid: pid),
                       updates: UpdateBridge(version: version, requestCheck: requestCheck))
    }
}

// ============ 入口 ============
signal(SIGPIPE, SIG_IGN)
let options: AttachOptions
do { options = try AttachOptions.parse(Array(CommandLine.arguments.dropFirst())) } catch {
    report(describe(error))
    exit(EX_USAGE)
}
let contents = (Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0]))
    .resolvingSymlinksInPath().deletingLastPathComponent().deletingLastPathComponent()
Task { @MainActor in
    do {
        try await runAttach(options, host: SystemHost(contents: contents))
        exit(EXIT_SUCCESS)
    } catch {
        report(describe(error))
        exit(EXIT_FAILURE)
    }
}
RunLoop.main.run()
