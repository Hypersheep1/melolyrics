/**
 * [INPUT]: tests/ 的 HTML 夹具、本机 Chromium、CSS 过滤规则和正式页面注入源码。
 * [OUTPUT]: 输出请求的图形后端配置及各引擎、媒体偏好、视口的结果、日志和像素读数。
 * [POS]: 经回环服务器和独立 CDP 会话运行夹具。由浏览器选择图形后端，或显式请求 SwiftShader。浏览器退出后释放本方标准错误读取端。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { documentSource } from '../src/page-source.mjs';
import { playbackStyle } from '../src/playback-style.mjs';
import { css116, mapStyleTemplates } from './compat-css.mjs';

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const engines = {
  chrome: process.env.CHROME_PATH || chromePath,
  chromium: process.env.CHROMIUM_EXECUTABLE || '/Applications/Chromium.app/Contents/MacOS/Chromium',
  chromium116: process.env.MELO_CHROME116,
};
const graphicsFlags = {
  default: [],
  swiftshader: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
};
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    engine: { type: 'string', multiple: true },
    browser: { type: 'string' },
    graphics: { type: 'string', default: 'default' },
    motion: { type: 'string', default: 'both' },
    viewport: { type: 'string', multiple: true },
    compat: { type: 'string', default: 'native' },
    port: { type: 'string', default: '0' },
    'cdp-port': { type: 'string', default: '0' },
    timeout: { type: 'string', default: '60' },
    artifacts: { type: 'string' },
    help: { type: 'boolean' },
  },
});

function configurations() {
  const selected = values.engine ?? [values.browser ? 'custom' : 'chrome'];
  if (values.browser && selected.length !== 1) throw Error('--browser 只接受一个引擎');
  if (selected.some(engine => !Object.hasOwn(engines, engine) && !(engine === 'custom' && values.browser))) {
    throw Error('未知引擎，请运行 --help');
  }
  const modes = { native: ['native'], 116: ['css116'], both: ['native', 'css116'] };
  const motions = { default: ['no-preference'], reduce: ['reduce'], both: ['no-preference', 'reduce'] };
  const sizes = (values.viewport ?? ['1200x900', '360x760', '1200x480']).map(size => {
    if (!/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(size)) throw Error('视口格式为 WIDTHxHEIGHT');
    const [width, height] = size.split('x').map(Number);
    return { width, height };
  });
  if (!Object.hasOwn(modes, values.compat) || !Object.hasOwn(motions, values.motion)) throw Error('无效的 --compat 或 --motion');
  return { selected, modes: modes[values.compat], motions: motions[values.motion], sizes };
}

async function serve(request, response) {
  try {
    const pathName = new URL(request.url, 'http://127.0.0.1').pathname;
    if (pathName === '/favicon.ico') {
      response.writeHead(204).end();
      return;
    }
    const [, mode, directory, ...parts] = pathName.split('/');
    if (!['native', 'css116'].includes(mode) || !['tests', 'src', 'windows'].includes(directory)) throw Error();
    if (directory === 'tests' && parts.join('/') === 'injection-source.mjs') {
      const filter = css => css116(css).filtered;
      const playback = playbackStyle({miniIcon:'', transport:'', speakers:''});
      const source = documentSource(mode === 'css116' ? filter(playback) : playback);
      const body = mode === 'css116' ? mapStyleTemplates(source, filter) : source;
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('export default ' + JSON.stringify(body));
      return;
    }
    const folder = join(root, directory);
    const path = await realpath(resolve(folder, decodeURIComponent(parts.join('/'))));
    const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' };
    const extension = extname(path);
    if (!path.startsWith(folder + sep) || !Object.hasOwn(types, extension)) throw Error();
    let body = await readFile(path, 'utf8');
    if (mode === 'css116') {
      const filter = css => css116(css).filtered;
      if (extension === '.css') body = filter(body);
      else if (extension === '.html') body = body.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
        (_, open, css, close) => open + filter(css) + close);
      else body = mapStyleTemplates(body, filter);
    }
    response.writeHead(200, { 'Content-Type': types[extension] + '; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
}

async function connect(url, onEvent) {
  const socket = new WebSocket(url);
  const pending = new Map();
  let number = 0;
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(3000) });
  } catch (error) {
    socket.close();
    throw error;
  }
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) pending.get(message.id)?.(message);
    else onEvent(message);
  });
  socket.addEventListener('close', () => {
    for (const receive of pending.values()) receive({ error: { message: 'CDP 已断开' } });
  });
  return {
    send(method, params = {}, sessionId, timeout = 3000) {
      return new Promise((resolve, reject) => {
        if (socket.readyState !== WebSocket.OPEN) return reject(Error('CDP 已断开'));
        const id = ++number;
        const timer = setTimeout(() => finish({ error: { message: 'CDP 超时' } }), timeout);
        function finish(message) {
          clearTimeout(timer);
          pending.delete(id);
          if (message.error) reject(Error(method + '：' + message.error.message));
          else resolve(message.result);
        }
        pending.set(id, finish);
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
    close: () => socket.close(),
  };
}

function pageState() {
  const result = document.querySelector('#result');
  return {
    status: result?.dataset.status ?? '',
    text: result?.textContent?.trim(),
    resultFound: Boolean(result),
    loaded: document.readyState === 'complete',
    width: innerWidth, height: innerHeight,
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    failures: window.__hlFailures ?? [],
    probe: window.__hlPixelProbe,
  };
}

async function samplePixels(encoded, clip) {
  const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + encoded)).blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  const pixels = clip.points.map(([x, y, expected]) => {
    const rgba = [...context.getImageData(x, y, 1, 1).data];
    return { x, y, expected, rgba, passed: rgba.slice(0, 3).every(v => expected === 'dark' ? v < 32 : v > 223) };
  });
  const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  let bright = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 223 && data[i + 1] > 223 && data[i + 2] > 223) bright++;
  }
  return { pixels, bright, passed: bright >= clip.minBright && pixels.every(pixel => pixel.passed) };
}

async function runCell(cdp, active, cell, origin, seconds, artifacts) {
  const row = { ...cell, status: 'error', logs: [], exceptions: [] };
  const start = performance.now();
  const deadline = start + seconds * 1000;
  let browserContextId, sessionId;
  try {
    ({ browserContextId } = await cdp.send('Target.createBrowserContext'));
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }));
    active.set(sessionId, row);
    const send = (method, params) => cdp.send(method, params, sessionId,
      Math.max(1, Math.min(3000, deadline - performance.now())));
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw Error(result.result.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.enable');
    await send('Inspector.enable');
    await send('Page.bringToFront');
    await send('Emulation.setDeviceMetricsOverride', { ...cell.viewport, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: cell.motion }] });
    const page = await send('Page.navigate', { url: origin + '/' + cell.mode + '/tests/' + encodeURIComponent(cell.test) });
    if (page.errorText) throw Error(page.errorText);
    while (performance.now() < deadline) {
      row.observed = await evaluate('(' + pageState + ')()');
      if (row.observed.failures.length || row.exceptions.length) break;
      if (row.observed.status && row.observed.loaded) {
        // 结果标记与未处理的 Promise 拒绝分属不同事件。
        await sleep(Math.min(100, Math.max(0, deadline - performance.now())));
        row.observed = await evaluate('(' + pageState + ')()');
        break;
      }
      await sleep(Math.min(100, Math.max(0, deadline - performance.now())));
    }
    const observed = row.observed;
    if (row.exceptions.length || observed?.failures.length) row.status = 'page-error';
    else if (!observed?.status || !observed.loaded) row.status = observed?.resultFound ? 'timeout' : 'no-result';
    else if (observed.width !== cell.viewport.width || observed.height !== cell.viewport.height ||
      observed.reduced !== (cell.motion === 'reduce')) row.status = 'emulation-mismatch';
    else row.status = observed.status === 'passed' ? 'passed' : 'failed';

    if (row.status === 'passed' && observed.probe) {
      const { x, y, width, height } = observed.probe;
      const { data } = await send('Page.captureScreenshot', { clip: { x, y, width, height, scale: 1 }, fromSurface: true });
      if (artifacts) {
        row.screenshot = join(artifacts, [cell.index, cell.engine, cell.mode, cell.motion, basename(cell.test, '.html')].join('-') + '.png');
        await writeFile(row.screenshot, Buffer.from(data, 'base64'));
      }
      row.pixels = await evaluate('(' + samplePixels + ')(' + JSON.stringify(data) + ',' + JSON.stringify(observed.probe) + ')');
      if (!row.pixels.passed) row.status = 'pixel-failure';
    }
    if (row.exceptions.length) row.status = 'page-error';
  } catch (error) {
    row.status = performance.now() >= deadline ? 'timeout' : 'error';
    row.error = error.message;
  } finally {
    if (sessionId) active.delete(sessionId);
    if (browserContextId) await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
  row.ms = Math.round(performance.now() - start);
  return row;
}

async function runEngine(engine, binary, cdpPort, cells, origin, seconds, artifacts) {
  await access(binary, constants.X_OK);
  const profile = await mkdtemp(join(artifacts ?? tmpdir(), 'melo-chrome-'));
  const chrome = spawn(binary, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    ...graphicsFlags[values.graphics], `--user-data-dir=${profile}`,
    '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${cdpPort}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '', endpoint;
  chrome.stderr.setEncoding('utf8');
  chrome.stderr.on('data', chunk => {
    stderr = (stderr + chunk).slice(-12000);
    endpoint ??= stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:[0-9]+\/devtools\/browser\/[^\s]+)/)?.[1];
  });
  const exited = new Promise(resolve => {
    chrome.once('exit', resolve);
    chrome.once('error', error => { stderr += error.message; resolve(); });
  });
  let cdp;
  const rows = [];
  try {
    for (let attempt = 0; attempt < 100 && !endpoint; attempt++) {
      if (await Promise.race([exited.then(() => true), sleep(100, false)])) break;
    }
    if (!endpoint) throw Error('Chrome DevTools 未就绪');
    const active = new Map();
    cdp = await connect(endpoint, ({ method, params, sessionId }) => {
      const row = active.get(sessionId);
      if (!row) return;
      if (method === 'Runtime.exceptionThrown') row.exceptions.push(params.exceptionDetails);
      if (method === 'Runtime.consoleAPICalled') {
        row.logs.push({ type: params.type, args: params.args.map(arg => arg.value ?? arg.description) });
      }
      if (method === 'Log.entryAdded') row.logs.push(params.entry);
      if (method === 'Inspector.targetCrashed') row.exceptions.push({ text: '页面进程崩溃' });
    });
    const version = await cdp.send('Browser.getVersion');
    const major = Number(version.product.match(/\/(\d+)/)?.[1]);
    if (engine === 'chromium116' && major !== 116) throw Error('chromium116 实际版本为 ' + version.product);
    for (const cell of cells) {
      const environment = cell.mode === 'css116' ? '模拟 116 CSS' : major === 116 ? '原生 116' : '原生';
      const row = await runCell(cdp, active, { ...cell, engine, version: version.product, environment }, origin, seconds, artifacts);
      rows.push(row);
      console.error(`${row.status} ${row.version} ${row.mode} ${row.test} ${row.viewport.width}x${row.viewport.height} ${row.motion}`);
    }
  } catch (error) {
    throw Error(error.message + '\n' + stderr, { cause: error });
  } finally {
    cdp?.close();
    chrome.kill();
    if (!await Promise.race([exited.then(() => true), sleep(2000, false, { ref: false })])) {
      chrome.kill('SIGKILL');
      await exited;
    }
    // 子孙仍可持有标准错误写入端。浏览器退出后释放本方读取端。
    chrome.stderr.destroy();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
  return rows;
}

async function main() {
  if (values.help) {
    console.log('node tests/run-browser.mjs [case.html] [--engine chrome|chromium|chromium116] [--browser PATH]\n'
      + '  [--motion default|reduce|both] [--viewport WIDTHxHEIGHT] [--compat native|116|both]\n'
      + '  [--port 0] [--cdp-port 0] [--timeout 秒] [--artifacts 目录]\n'
      + '  [--graphics default|swiftshader]（默认由浏览器选择图形后端）');
    return;
  }
  if (!Object.hasOwn(graphicsFlags, values.graphics)) throw Error('--graphics 只接受 default 或 swiftshader');
  const { selected, modes, motions, sizes } = configurations();
  const available = (await readdir(join(root, 'tests'))).filter(file => file.endsWith('.html')).sort();
  const tests = positionals.length ? positionals.map(file => basename(file.endsWith('.html') ? file : file + '.html')) : available;
  if (!tests.length || tests.some(test => !available.includes(test))) throw Error('找不到指定的 HTML 夹具');
  const port = Number(values.port), cdpPort = Number(values['cdp-port']), seconds = Number(values.timeout);
  if (![port, cdpPort].every(n => Number.isInteger(n) && n >= 0 && n <= 65535) ||
      (port && port === cdpPort) || !Number.isFinite(seconds) || seconds <= 0) throw Error('端口或超时无效');
  let index = 0;
  const cells = modes.flatMap(mode => tests.flatMap(test => motions.flatMap(motion =>
    sizes.map(viewport => ({ index: ++index, mode, test, motion, viewport })))));
  const artifacts = values.artifacts && resolve(values.artifacts);
  if (artifacts) await mkdir(artifacts, { recursive: true });

  const server = createServer(serve);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const rows = [];
  try {
    for (const engine of selected) {
      try {
        const binary = values.browser ?? engines[engine];
        if (!binary) throw Error('没有引擎路径，请设置 MELO_CHROME116 或使用 --browser');
        rows.push(...await runEngine(engine, binary, cdpPort, cells, origin, seconds, artifacts));
      } catch (error) {
        rows.push(...cells.map(cell => ({ ...cell, engine, status: 'engine-error', error: error.message })));
      }
    }
  } finally {
    server.close();
  }
  const totals = {};
  for (const row of rows) totals[row.status] = (totals[row.status] ?? 0) + 1;
  console.log(JSON.stringify({ origin, graphics: values.graphics, totals, rows }, null, 2));
  if (rows.some(row => row.status !== 'passed')) process.exitCode = 1;
}

await main();
