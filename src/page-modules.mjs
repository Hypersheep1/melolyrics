/**
 * [INPUT]: host.mjs、playback*.mjs、lyric-*.mjs、backdrop.mjs、whats-new.mjs 及各自的工厂提供页面模块函数。release-notes.mjs 提供更新说明。
 * [OUTPUT]: reportPageFailure 记录并上报页面模块异常。hostSource 与 playbackCall、lyricMotionCall、backdropCall、whatsNewCall 生成模块的注入调用源码。
 * [POS]: 页面模块通过 fn.toString() 注入，依赖一律作为参数序列化。page-source.mjs 的正式注入、windows/page-bundle.mjs 与浏览器夹具共用这里的调用写法。调用处须在作用域内提供 host。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { createHostAdapter } from './host.mjs';
import { installPlayback } from './playback.mjs';
import { createPlaybackArtwork } from './playback-artwork.mjs';
import { createPlaybackQueue } from './playback-queue.mjs';
import { installLyricMotion } from './lyric-motion.mjs';
import { lyricStyle } from './lyric-style.mjs';
import { createWordEmphasis } from './word-emphasis.mjs';
import { installBackdrop } from './backdrop.mjs';
import { createBeatTap } from './beat-tap.mjs';
import { installWhatsNew } from './whats-new.mjs';
import { releaseNotes } from './release-notes.mjs';

// 同一条信息只记录一次。菜单助手通过 hlModuleFailed 绑定把信息写进日志。
export function reportPageFailure(name, error) {
  const message = name + ': ' + String(error).slice(0, 500), failures = window.__hlFailures ||= [];
  if (failures.includes(message)) return;
  failures.push(message);
  window.hlModuleFailed?.(message);
}

const call = (install, args) => '(' + install + ')(' + args.join(',') + ')';
export const hostSource = '(' + createHostAdapter + ')()';
// css 与依赖参数均为源码表达式。夹具可传入变量名或 'null' 替换默认依赖。
export const playbackCall = (css = 'css') =>
  call(installPlayback, [css, 'host', createPlaybackArtwork, createPlaybackQueue]);
export const lyricMotionCall = (words = String(createWordEmphasis)) =>
  call(installLyricMotion, [words, 'host', lyricStyle, reportPageFailure]);
export const backdropCall = (beats = String(createBeatTap)) =>
  call(installBackdrop, [beats, 'host', reportPageFailure]);
// 更新说明随构建版本序列化。版本为空（测试注入）时模块只登记，不弹窗。
export const whatsNewCall = (version, notes = releaseNotes) =>
  call(installWhatsNew, [JSON.stringify(version), JSON.stringify(notes)]);
