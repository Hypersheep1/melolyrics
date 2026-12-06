/**
 * [INPUT]: host.mjs 提供 React 节点读取。playback.mjs 传入布局状态与全页刷新回调。网易云提供队列按钮、侧栏外壳和 #page_pc_playlist。
 * [OUTPUT]: createPlaybackQueue 开关原生队列，跟踪迟到的挂载与退场。播放页 pageState 为 opened 时才写入 data-hl-queue-frame。点击后 6 秒内持续标记新挂载、无文字且无队列内容的空壳，覆盖首开替换与加载占位。写入右栏几何，对齐队列按钮锚点并校正队列气泡。
 * [POS]: playback.mjs 的队列层。只操作原生侧栏与 body 上的 data-hl-queue-* 状态，样式由 playback-style.mjs 提供。page-modules.mjs 序列化此工厂供页面注入。
 *           Windows CEF 在当前播放列表祖先上标记侧栏作用域，并在缺少 data-testid 时兼容回退查找播放列表按钮。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function createPlaybackQueue(host, refreshAll) {
  const button = host.windows
    ? '[data-testid="tid_playbar_playlist_btn"],[data-hl-win-role="playlist"]'
    : '[data-testid="tid_playbar_playlist_btn"]';
  const findNativeButton = page => {
    const scope = page?.querySelector('.page-footer');
    if (scope) {
      const hit = scope.querySelector(button);
      if (hit) return hit;
      if (host.windows) {
        const icon = scope.querySelector('.cmd-icon-playlist,[aria-label="playlist"],[title="播放列表"]');
        const fallback = icon?.closest('button') || scope.querySelector('[data-log*="btn_pc_minibar_playlist"] button,[data-log*="btn_pc_minibar_playlist"]');
        if (fallback) return fallback;
      }
    }
    return document.querySelector(button);
  };
  const shellWatchMs = 6000;
  const frameKeys = ['left','top','width','height'];
  let request, opening = false, closingSheet, timeout, previousShells, watchUntil = 0, openingShell;
  let marked = [], exitAnimation;
  const sheet = () => document.getElementById('page_pc_playlist');
  const shown = node => Boolean(node && node !== closingSheet && !node.closest('.cmd-sidesheet-inner[class*="content_hide"]'));
  const isOpen = () => request?.open ?? shown(sheet());

  // ============ 开关请求 ============
  function closeSheet(node) {
    for (let f = host.fiber(node); f; f = f.return) {
      const props = f.memoizedProps;
      if (typeof props?.onCancel === 'function' && typeof props.onClose === 'function') { props.onCancel(); return true; }
    }
    return false;
  }
  function finish() {
    clearTimeout(timeout);
    request = closingSheet = null;
    opening = false;
  }
  function sync() {
    if (!request) return;
    const node = sheet(), visible = shown(node);
    if (node) opening = false;
    else closingSheet = null;
    // 侧栏挂载和退场均晚于点击。旧节点不能改写选中圆的目标。
    if (request.open) {
      if (visible) finish();
      else if (!node && !opening) {
        opening = true;
        if (request.button) {
          previousShells = new WeakSet(document.querySelectorAll('.cmd-sidesheet-right'));
          watchUntil = performance.now() + shellWatchMs;
        }
        request.button?.click();
      }
    } else if (!node && !opening) finish();
    else if (visible && !exitAnimation) {
      if (host.windows && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
        // Some Windows builds remove the native sheet immediately on cancel.
        // Fade its content while the node still exists, then ask the host to close.
        const animation = node.animate([{opacity:1},{opacity:0}],{duration:180,easing:'ease-in',fill:'forwards'});
        exitAnimation = animation;
        animation.onfinish = () => {
          if (exitAnimation !== animation) return;
          if (!request?.open && node.isConnected && closeSheet(node)) closingSheet = node;
          else animation.cancel();
          exitAnimation = null;
        };
      } else if (closeSheet(node)) closingSheet = node;
    }
  }
  function requestOpen(state, open) {
    const native = findNativeButton(state.page);
    if (open && exitAnimation) {exitAnimation.cancel();exitAnimation=null;}
    request = { open, button: native };
    clearTimeout(timeout);
    // 宿主仍在打开时，给明确的关闭意图更长的等候时间。超时不重发。
    timeout = setTimeout(() => { finish(); refreshAll(); }, !open && opening ? 6000 : 1500);
  }

  // ============ 空壳标记 ============
  // 点击后网易云先挂出外壳，内容晚到。首开时外壳会被替换，壳内也会先放无文字的加载占位。
  // 观察期内持续寻找：点击后新出现、没有文字也没有队列内容的右侧栏即为空壳。带文字的侧栏属于其他功能。
  const pendingShell = shell => !shell.querySelector('#page_pc_playlist') && !shell.textContent.trim();
  function clearShell() {
    openingShell?.removeAttribute('data-hl-queue-shell');
    openingShell = null;
  }
  function stopWatching() {
    previousShells = null;
    watchUntil = 0;
  }
  function observe(records, original) {
    if (openingShell && (!openingShell.isConnected || !pendingShell(openingShell) || original)) clearShell();
    if (!previousShells) return;
    if (original || shown(sheet()) || performance.now() > watchUntil) { stopWatching(); return; }
    if (openingShell || !records.some(record => record.type === 'childList')) return;
    const next = [...document.querySelectorAll('.cmd-sidesheet-right')].filter(shell => !previousShells.has(shell) && pendingShell(shell));
    if (next.length === 1) { openingShell = next[0]; openingShell.setAttribute('data-hl-queue-shell', ''); }
  }

  // ============ 几何 ============
  function placeFrame(state) {
    // 侧栏挂在 body 下。按右栏（标签与歌词）实际矩形写入几何，宽窄布局通用。
    const column = state.page?.querySelector('[data-hl-layout] [class^="TrackDisplayContainer_"]');
    // pageState 是网易云自己的播放页状态。缺少该字段的宿主按已打开处理。
    const pageState = state.store?.getState()['page:vinylPage']?.pageState;
    const visible = state.page?.dataset.hlPlayer && column?.offsetWidth && (!pageState || pageState === 'opened');
    document.body.toggleAttribute('data-hl-queue-frame', Boolean(visible));
    if(host.windows) {
      const node = visible && sheet();
      const next = [node && node.closest('.cmd-sidesheet'),node && node.closest('[class*="SideSheetWrapper_"]')].filter(Boolean);
      for(const element of marked) if(!next.includes(element)) element.removeAttribute('data-hl-win-queue');
      for(const element of next) if(!marked.includes(element)) element.setAttribute('data-hl-win-queue','');
      marked = next;
    }
    if (!visible) return;
    const r = column.getBoundingClientRect(), inset = state.views.group.getBoundingClientRect();
    const bottom = Math.min(r.bottom, inset.top - 12);
    for (const [key, value] of [['left', r.left], ['top', r.top], ['width', r.width], ['height', Math.max(0, bottom - r.top)]]) {
      const text = Math.round(value) + 'px';
      if (document.body.style.getPropertyValue('--hl-queue-' + key) !== text) document.body.style.setProperty('--hl-queue-' + key, text);
    }
  }
  const anchorOf = state => host.windows
    ? state.page?.querySelector('.page-footer .middle[data-hl-modes] > [data-testid="tid_playbar_playlist_btn"],.page-footer .middle[data-hl-modes] > [data-hl-win-role="playlist"]')
    : state.page?.querySelector('.page-footer .middle[data-hl-modes] > ' + button);
  function restoreAnchor(state) {
    const saved = state.anchor;
    if (!saved) return;
    const style = saved.node.style;
    if (style.getPropertyValue(saved.property) === saved.applied && style.getPropertyPriority(saved.property) === saved.priority) {
      if (saved.value) style.setProperty(saved.property, saved.value, saved.priority);
      else style.removeProperty(saved.property);
    }
    state.anchor = null;
  }
  function alignAnchor(state) {
    const property = host.windows && !CSS.supports('translate','1px') ? 'transform' : 'translate';
    // 页脚与页面容器都带变换，fixed 的参照随之改变。按实测差值平移，不依赖参照系。
    const anchor = anchorOf(state), target = state.views?.queue;
    if (state.anchor?.node !== anchor) restoreAnchor(state);
    if (!anchor || !target?.isConnected || !target.offsetWidth) return;
    const style = anchor.style, priority = style.getPropertyPriority(property);
    if (state.anchor?.applied !== style.getPropertyValue(property) || state.anchor?.priority !== priority) {
      state.anchor = { node: anchor, value: style.getPropertyValue(property), priority, property };
      style.setProperty(property, 'none', priority);
    }
    const saved = state.anchor;
    const {x=0,y=0}=saved;
    const a = anchor.getBoundingClientRect(), t = target.getBoundingClientRect();
    if (!saved.applied || Math.abs(t.left - a.left) > .5 || Math.abs(t.top - a.top) > .5) {
      saved.x=x+t.left-a.left; saved.y=y+t.top-a.top;
      style.setProperty(property,property==='transform' ? 'translate('+saved.x+'px,'+saved.y+'px)' : saved.x+'px '+saved.y+'px',priority);
      saved.applied=style.getPropertyValue(property);
    }
  }
  function placeBubble(state) {
    // 原生气泡按 topLeft 弹出，右侧溢出时错翻到下方。改为 topRight，箭头指向队列键。
    const anchor = anchorOf(state), target = state.views?.queue;
    if (!anchor || !target?.offsetWidth) return;
    const a = anchor.getBoundingClientRect(), t = target.getBoundingClientRect();
    for (const portal of document.querySelectorAll('[class*="TooltipWrapper_"]')) {
      const bubble = portal.querySelector(':scope > [x-placement]');
      // 已校正的气泡左缘远离锚点。网易云重新定位时会回到锚点，此处再次校正。
      if (!bubble || Math.abs(parseFloat(portal.style.left) - a.left) > 4) continue;
      // 弹出动画带缩放。offset 尺寸不受变换影响，尚未排版时下一帧再试。
      const width = bubble.offsetWidth, height = bubble.offsetHeight;
      if (!width) continue;
      portal.style.left = (t.right - width) + 'px';
      portal.style.top = (t.top - height - 18) + 'px';
      portal.style.transform = 'none';
      bubble.setAttribute('x-placement', 'topRight');
      bubble.style.transformOrigin = '100% 100%';
    }
  }

  // 切回原版时清空请求、空壳标记与右栏几何，原生侧栏按宿主样式展示。
  function reset() {
    if (exitAnimation) {exitAnimation.cancel();exitAnimation=null;}
    finish();
    stopWatching();
    clearShell();
    for(const element of marked) element.removeAttribute('data-hl-win-queue');
    marked = [];
    document.body.removeAttribute('data-hl-queue-frame');
    for (const key of frameKeys) document.body.style.removeProperty('--hl-queue-' + key);
  }

  return { button, isOpen, request: requestOpen, sync, observe, place(state) { placeFrame(state); alignAnchor(state); },
    restoreAnchor, placeBubble, reset };
}
