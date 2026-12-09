/**
 * [INPUT]: page-modules.mjs 提供模块注入调用与失败上报。playback-style.mjs 提供播放页样式函数。resize-guard.mjs、update-notice.mjs 提供页面守卫与版本行。
 * [OUTPUT]: documentSource 用现成 CSS 拼出注入源码，供测试与兼容扫描。bundleSource 拼出带图标占位符的发布源码。applyTypography 与 installModules 供 Windows 构建复用。
 *           字体巡检可见时分批检查 CSSOM，保留以 dolphin 或 dolphin-s 开头的图标字体栈。逐模块记录页内 JS 来源，样式节点记录实际写入的 CSS 来源。
 *           先装入播放控件和歌词，再启用依赖播放时钟的背景。最后装入更新说明，按构建版本决定是否弹出。模块异常统一经 reportPageFailure 上报。
 * [POS]: 只在构建期和测试中运行，不随发布包分发。bundle-page.mjs 写出 Resources/page.js，attach-player 在运行时填入图标后注入网易云。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { backdropCall, hostSource, lyricMotionCall, playbackCall, reportPageFailure, whatsNewCall } from './page-modules.mjs';
import { playbackStyle } from './playback-style.mjs';
import { installResizeGuard } from './resize-guard.mjs';
import { installUpdateNotice } from './update-notice.mjs';

export function applyTypography(windows = false) {
  if (location.protocol !== 'orpheus:' || window.__neteaseTypography) return;
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', () => applyTypography(windows), { once: true });
    return;
  }

  const families = windows ? 'var(--hl-ui-font)' : 'system-ui, "PingFang SC", sans-serif';
  const textFonts = windows ? /PingFang|SFPro|Helvetica|Arial|Segoe UI|Microsoft YaHei|微软雅黑|MiSans|system-ui|desktop-ui-tag-font/i
    : /PingFang SC|SFPro-Regular|Helvetica|Arial|MiSans|desktop-ui-tag-font/i;
  const ignored = /monospace|^(["']?)dolphin(?:-s)?\1\s*(?:,|$)/i;
  const fixedTagSizes = new Map([['small', '9px'], ['medium', '11px'], ['large', '11px']]);
  let changes = 0;

  function replaceFont(style, selector = '') {
    const current = style.fontFamily;
    if (!current || current === families || ignored.test(current)) return;
    // 歌词组件从 CSS 自定义属性读取字体。改写使用该属性的声明。
    const lyricFont = current.startsWith('var(') &&
      selector.startsWith('.LyricDisplayInnerContainer_') && selector.endsWith(' .lyric');
    if (!lyricFont && !textFonts.test(current)) return;
    style.setProperty('font-family', families, style.getPropertyPriority('font-family'));
    changes++;
  }

  function* updateRules(rules) {
    for (const rule of rules) {
      if (rule.type === CSSRule.STYLE_RULE) {
        replaceFont(rule.style, rule.selectorText);
        const fontSize = rule.style.fontSize;
        if (!windows && (fontSize === '18px' || fontSize === '22px')) {
          const size = /\.cmd-tag-sizeAdjustSupport\.cmd-tag-size-(small|medium|large)\b/.exec(rule.selectorText);
          if (size) rule.style.fontSize = fixedTagSizes.get(size[1]);
        }
      }
      yield;
      const nested = rule.cssRules;
      if (nested) yield* updateRules(nested);
      else if (rule.styleSheet) yield* updateSheet(rule.styleSheet);
    }
  }

  function* updateSheet(sheet) {
    yield;
    try {
      const rules = sheet.cssRules;
      if (rules) yield* updateRules(rules);
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
    }
  }

  function* scanSheets() {
    for (const sheet of document.styleSheets) {
      if (!['hl-motion-style','hl-playback-style','hl-backdrop-style','hl-windows-font-style','hl-windows-font-values'].includes(sheet.ownerNode?.id)) yield* updateSheet(sheet);
    }
  }

  // CSSOM 原地写入不会触发 DOM 变更。可见时轮转检查，每批最多访问 512 条规则或样式表。
  let cursor, timer;
  function scanBatch(limit = 512) {
    cursor ??= scanSheets();
    for (let i = 0; i < limit; i++) {
      if (cursor.next().done) {
        cursor = undefined;
        break;
      }
    }
  }
  function syncScan(limit) {
    if (windows) return;
    if (document.hidden) {
      clearInterval(timer);
      timer = undefined;
    } else if (timer === undefined) {
      scanBatch(limit);
      timer = setInterval(scanBatch, 250);
    }
  }

  const inlineFont = '[style*="font" i]';
  function scanInline(node) {
    if (!(node instanceof Element)) return;
    if (windows && typeof node.className === 'string' && node.className.startsWith('hl-')) return;
    if (node.style.fontFamily) replaceFont(node.style);
    for (const child of node.querySelectorAll(inlineFont)) replaceFont(child.style);
  }

  if (windows) {
    scanBatch(Infinity);
    const headObserver = new MutationObserver(() => {
      if (!document.hidden) scanBatch(64);
    });
    if (document.head) headObserver.observe(document.head, { childList: true });
  } else {
    syncScan(Infinity);
    document.addEventListener('visibilitychange', () => syncScan());
  }
  scanInline(document.body);
  document.body.style.fontFamily = families;
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.style?.fontFamily) replaceFont(record.target.style);
      } else {
        for (const node of record.addedNodes) scanInline(node);
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['style'],
  });
  window.__neteaseTypography = { families, changes };
  return window.__neteaseTypography;
}

export function installModules(modules, version, report) {
  if (location.protocol !== 'orpheus:') return;
  // 空数组表示已注入且没有失败。巡检据此区分「未注入」与「无失败」。
  window.__hlFailures ||= [];
  const versions = version ? (window.__hlJsVersions ||= Object.create(null)) : window.__hlJsVersions;
  for (const [name,install,marker] of modules) {
    function start() {
      try {
        if (!versions) { install(); return; }
        const style = marker.startsWith('hl-');
        const installed = () => style ? document.getElementById(marker) : window[marker];
        const before = installed();
        const priorCss = style ? before?.textContent : undefined;
        let current;
        try { install(); }
        finally {
          current = installed();
          if (style && current && (current !== before || current.textContent !== priorCss)) {
            if (version) current.dataset.hlCssVersion = version;
            else delete current.dataset.hlCssVersion;
          }
        }
        if (!current) return;
        // 旧守卫只能证明模块已经存在。重入不能补写旧 JS 的来源。
        if (!(name in versions)) versions[name] = before ? null : version;
        else if (!before && versions[name] !== version) versions[name] = null;
      } catch (error) {
        report(name, error);
      }
    }
    if (name === 'resize-guard' || document.body) start();
    else document.addEventListener('DOMContentLoaded',start,{once:true});
  }
}
// 页面入口串行装入各模块。cssExpression 是在页面中求值的 CSS 表达式。
function pageSource(cssExpression, version) {
  const modules = [
    ['resize-guard','('+installResizeGuard+')()','__hlResizeGuard'],
    ['typography','('+applyTypography+')()','__neteaseTypography'],
    ['playback',playbackCall(cssExpression),'hl-playback-style'],
    ['update-notice','('+installUpdateNotice+')()','__hlUpdate'],
    ['lyric-motion',lyricMotionCall(),'hl-motion-style'],
    ['backdrop',backdropCall(),'hl-backdrop-style'],
    ['whats-new',whatsNewCall(version),'__hlWhatsNew'],
  ].map(([name,call,marker]) => '['+JSON.stringify(name)+',()=>'+call+','+JSON.stringify(marker)+']');
  return '(()=>{const host='+hostSource+';('+installModules+')(['+modules.join(',')+'],'+JSON.stringify(version)+','+reportPageFailure+');})()';
}

// 测试与兼容扫描用：CSS 已经算好。
export function documentSource(css, version = null) {
  return pageSource(JSON.stringify(css), version);
}

// 发布包用：图标来自用户本机的系统符号，构建期无法得知。
// attach-player 运行 render-symbols，把 JSON 结果写入唯一的占位符，页面再调用 playbackStyle 生成 CSS。
export const iconsPlaceholder = '__HL_ICONS__';
export function bundleSource(version) {
  const source = pageSource('('+playbackStyle+')('+iconsPlaceholder+')', version);
  if (source.split(iconsPlaceholder).length !== 2) throw new Error('页面源码中的图标占位符必须恰好出现一次。');
  return source;
}
