/**
 * [INPUT]: src/page-source.mjs 提供字体巡检与模块装入。src/page-modules.mjs 提供模块调用，含更新说明。kit/*.css 提供 Windows 图标与客户端圆角样式。client-theme.mjs 提供字体主题。
 * [OUTPUT]: buildPageBundle 生成 windows/page-bundle.js。VERSION 为 Windows 版本号，须与 src/release-notes.mjs 一致。字体列表留作占位符，由 NativeBridge.cs 在用户机器上填入。pageSource 拼出 host.windows 为真的注入源码，并附带不依赖 data-testid 的 Windows 封面后备选择器。
 * [POS]: 构建期入口，只由 build.ps1 调用。Node 不随安装包分发。运行期的 CDP 接入在 Launcher.cs 与 NativeBridge.cs。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { readFile } from 'node:fs/promises';
import { applyTypography, installModules } from '../src/page-source.mjs';
import { backdropCall, hostSource, lyricMotionCall, playbackCall, reportPageFailure, whatsNewCall } from '../src/page-modules.mjs';
import { playbackStyle } from '../src/playback-style.mjs';
import { installResizeGuard } from '../src/resize-guard.mjs';
import { installUpdateNotice } from '../src/update-notice.mjs';
import { installClientTheme } from './client-theme.mjs';

export const VERSION = '1.1.4';
const WINDOWS_COVER = '[data-testid="tid_vinylcover_cover"] img,[class^="VinylCoverContainer_"] [class^="Cover_"] img,.vinyl [class^="Cover_"] img,[class^="VoiceCoverContainer_"] img';

export async function buildPageBundle(version = VERSION) {
  const [iconsCss, radiusCss, clientCss] = await Promise.all(['icons.css', 'radius.css', 'client.css'].map(name =>
    readFile(new URL('./kit/' + name, import.meta.url), 'utf8')));
  const icons = { iconsCss, clientCss: radiusCss + '\n' + clientCss };
  return pageSource(icons, '__HL_BUNDLED_FONTS_PLACEHOLDER__', version);
}

export function pageSource(icons = { miniIcon:'', transport:'', speakers:'' }, bundledFonts = [], version = VERSION) {
  const modules = [
    ['resize-guard', '(' + installResizeGuard + ')()', '__hlResizeGuard'],
    ['client-theme', '(' + installClientTheme + ')(' + [bundledFonts, icons.clientCss || ''].map(value => JSON.stringify(value)).join(',') + ')', 'hl-windows-font-style'],
    ['typography', '(' + applyTypography + ')(true)', '__neteaseTypography'],
    ['playback', playbackCall(JSON.stringify(playbackStyle(icons, true))), 'hl-playback-style'],
    ['update-notice', '(' + installUpdateNotice + ')()', '__hlUpdate'],
    ['lyric-motion', lyricMotionCall(), 'hl-motion-style'],
    ['backdrop', backdropCall(), 'hl-backdrop-style'],
    ['whats-new', whatsNewCall(version), '__hlWhatsNew'],
  ].map(([name, call, marker]) => '[' + JSON.stringify(name) + ',()=>' + call + ',' + JSON.stringify(marker) + ']');
  return '(()=>{const host={...' + hostSource + ',windows:true,cover:' + JSON.stringify(WINDOWS_COVER) + '};(' + installModules + ')([' +
    modules.join(',') + '],' + JSON.stringify(version) + ',' + reportPageFailure + ');window.__hlUpdate?.(' +
    JSON.stringify({ version, state: 'idle', canCheck: false }) + ');})()';
}
