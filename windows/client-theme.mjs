/**
 * [INPUT]: NativeBridge 传入的本机字体 URL 列表、kit/radius.css 与 kit/client.css。
 * [OUTPUT]: installClientTheme 注册 Apple 优先的双语字体栈、G2 连续曲率圆角引擎与事件驱动四角色彩回报。
 * [POS]: windows/page-bundle.mjs 装配进 Windows 注入脚本，仅在 Windows CEF 91 运行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function installClientTheme(faces, clientCss) {
  const style = document.getElementById('hl-windows-font-style') || document.createElement('style');
  style.id = 'hl-windows-font-style';
  const latin = 'U+0000-052F,U+1D00-1EFF,U+2000-206F,U+20A0-22FF,U+2C60-2C7F,U+A720-A7FF,U+FB00-FB06';
  const chinese = 'U+2E80-2FFF,U+3000-303F,U+3100-312F,U+31A0-31EF,U+3400-4DBF,U+4E00-9FFF,U+F900-FAFF,U+FE10-FE1F,U+FE30-FE4F,U+FF00-FFEF,U+20000-323AF';
  const isLatinFamily = family => family === 'SF Pro' || family === 'Inter';
  const hasAppleLatin = faces.some(([family]) => family === 'SF Pro');
  const hasAppleCjk = faces.some(([family]) => family === 'PingFang SC');
  const hasOpenLatin = faces.some(([family]) => family === 'Inter');
  const hasOpenCjk = faces.some(([family]) => family === 'Source Han Sans SC');

  const fonts = faces.map(([family, weight, url]) => {
    const range = isLatinFamily(family) ? 'unicode-range:' + latin + ';' : '';
    return '@font-face{font-family:"MeloLyrics ' + family + '";font-weight:' + weight + ';' + range +
      'font-display:swap;src:url(' + JSON.stringify(url) + ') format("truetype");}';
  }).join('\n');

  const latinLyricUrl = (faces.find(([f]) => f === 'SF Pro') || faces.find(([f]) => f === 'Inter'))?.[2];
  const cjkLyricUrl = (faces.find(([f, w]) => f === 'PingFang SC' && w === '700') ||
    faces.find(([f]) => f === 'Source Han Sans SC'))?.[2];
  const lyricFaces = [
    latinLyricUrl ? '@font-face{font-family:"MeloLyrics Lyrics Latin";font-weight:700;unicode-range:' + latin +
      ';font-display:swap;src:url(' + JSON.stringify(latinLyricUrl) + ') format("truetype");}' : '',
    cjkLyricUrl ? '@font-face{font-family:"MeloLyrics Lyrics CJK";font-weight:700;unicode-range:' + chinese +
      ';font-display:swap;src:url(' + JSON.stringify(cjkLyricUrl) + ') format("truetype");}' : ''
  ].filter(Boolean).join('\n');

  const uiParts = [];
  if (hasAppleLatin) uiParts.push('"MeloLyrics SF Pro"');
  else uiParts.push('"SF Pro Text"', '"SF Pro Display"', '"SF Pro"');
  if (hasOpenLatin) uiParts.push('"MeloLyrics Inter"');
  uiParts.push('"Inter"');
  if (hasAppleCjk) uiParts.push('"MeloLyrics PingFang SC"');
  else uiParts.push('"PingFang SC"');
  if (hasOpenCjk) uiParts.push('"MeloLyrics Source Han Sans SC"');
  uiParts.push('"Source Han Sans SC"', '"Noto Sans SC"', '"Segoe UI"', '"Microsoft YaHei"', 'sans-serif');
  const stack = uiParts.join(',');

  const lyricParts = [];
  if (hasAppleLatin) lyricParts.push('"MeloLyrics Lyrics Latin"');
  else lyricParts.push('"SF Pro Display"', '"SF Pro"', '"MeloLyrics Lyrics Latin"');
  if (hasAppleCjk) lyricParts.push('"MeloLyrics Lyrics CJK"');
  else lyricParts.push('"PingFang SC"', '"MeloLyrics Lyrics CJK"');
  lyricParts.push(stack);
  const lyricsStack = lyricParts.join(',');

  style.textContent = fonts + '\n' + lyricFaces + '\n:root{--hl-ui-font:' + stack + '!important;--hl-lyrics-font:' + lyricsStack + '!important;}\n' + clientCss;
  if (!style.isConnected) document.head.append(style);
  // A previously attached v5 document can outlive its tray process. Retire its visible controls.
  if (window.__hlOpenFontSettings) {
    window.__hlOpenFontSettings = () => {};
    for (const id of ['hl-font-entry','hl-font-dialog','hl-windows-font-values']) document.getElementById(id)?.remove();
    for (const button of document.querySelectorAll('.hl-actions section button')) {
      if (button.textContent !== '字体设置') continue;
      if (button.previousElementSibling?.tagName === 'HR') button.previousElementSibling.remove();
      button.remove();
    }
    style.textContent += '\n#hl-font-entry,#hl-font-dialog,.hl-actions section [role="menuitemradio"] + hr,.hl-actions section [role="menuitemradio"] + hr + button{display:none!important}';
  }

  // ============ Apple Continuous-Curvature Squircle Engine (smooth = 0.6) ============
  // Implements Figma/iOS G2-continuous corner smoothing natively via hardware-accelerated
  // CSS clip-path: path(...) (works in Chrome 91 orpheus:// where CSS.paintWorklet is absent).
  if (!window.__hlSquircleEngine && typeof CSS !== 'undefined' && CSS.supports('clip-path', 'path("M0 0L1 0L1 1Z")')) {
    window.__hlSquircleEngine = true;
    const f = n => Number(n.toFixed(2));
    // Exact 15-decimal-place Figma/iOS G2 continuous-curvature squircle formula (smooth = 0.6).
    function squirclePath(w, h, r, smooth = 0.6) {
      if (!(w > 1 && h > 1)) return '';
      const half = Math.min(w, h) / 2;
      const radius = Math.max(0, Math.min(r, half));
      if (radius < 1) return '';
      const p = Math.min((1 + smooth) * radius, half);
      let angleBeta, angleAlpha;
      if (radius <= half / 2) {
        angleBeta = 90 * (1 - smooth);
        angleAlpha = 45 * smooth;
      } else {
        const diff = (radius - half / 2) / (half / 2);
        angleBeta = 90 * (1 - smooth * (1 - diff));
        angleAlpha = 45 * smooth * (1 - diff);
      }
      const rad = Math.PI / 180;
      const angleTheta = (90 - angleBeta) / 2;
      const p3ToP4 = radius * Math.tan((angleTheta / 2) * rad);
      const circLen = Math.sin((angleBeta / 2) * rad) * radius * Math.SQRT2;
      const c = p3ToP4 * Math.cos(angleAlpha * rad);
      const d = c * Math.tan(angleAlpha * rad);
      const b = (p - circLen - c - d) / 3;
      const a = 2 * b;
      const arcOff = p - a - b - c;
      const seg = (x1, y1, x2, y2, x3, y3) =>
        'C' + f(x1) + ' ' + f(y1) + ' ' + f(x2) + ' ' + f(y2) + ' ' + f(x3) + ' ' + f(y3);
      const ar = f(radius);
      const parts = [
        'M' + f(p) + ' 0',
        'L' + f(w - p) + ' 0',
        seg(w - p + a, 0, w - p + a + b, 0, w - arcOff, d),
        'A' + ar + ' ' + ar + ' 0 0 1 ' + f(w - d) + ' ' + f(arcOff),
        seg(w, p - a - b, w, p - a, w, p),
        'L' + f(w) + ' ' + f(h - p),
        seg(w, h - p + a, w, h - p + a + b, w - d, h - arcOff),
        'A' + ar + ' ' + ar + ' 0 0 1 ' + f(w - arcOff) + ' ' + f(h - d),
        seg(w - p + a + b, h, w - p + a, h, w - p, h),
        'L' + f(p) + ' ' + f(h),
        seg(p - a, h, p - a - b, h, arcOff, h - d),
        'A' + ar + ' ' + ar + ' 0 0 1 ' + f(d) + ' ' + f(h - arcOff),
        seg(0, h - p + a + b, 0, h - p + a, 0, h - p),
        'L0 ' + f(p),
        seg(0, p - a, 0, p - a - b, d, arcOff),
        'A' + ar + ' ' + ar + ' 0 0 1 ' + f(arcOff) + ' ' + f(d),
        seg(p - a - b, 0, p - a, 0, p, 0),
        'Z'
      ];
      return parts.join('');
    }

    const targets = [
      ['[data-hl-layout="wide"] > .hl-artwork', (w, h) => Math.min(w, h) * 0.02],
      ['[data-hl-layout="portrait"] > .hl-artwork', (w, h) => Math.min(w, h) * 0.07],
      ['.hl-actions section', () => 12],
      ['body[data-hl-queue-frame] [class*="SideSheetWrapper_"][data-hl-win-queue] .cmd-sidesheet-inner', () => 18],
      ['[role="dialog"].cmd-modal .cmd-modal-inner, .cmd-popover-inner, .cmd-dropdown-menu, [role="menu"].cmd-menu', () => 12],
      ['.cover:not(.avatar):not(.round), [class^="CoverWrapper_"]:not(.avatar):not(.round), [class^="PlaylistCover_"]:not(.avatar):not(.round)', () => 5],
    ];
    const selector = targets.map(t => t[0]).join(',');
    const tracked = new WeakMap();
    const ro = new ResizeObserver(entries => {
      for (const entry of entries) applyElement(entry.target);
    });

    function radiusFor(el, w, h) {
      for (const [sel, fn] of targets) if (el.matches(sel)) return fn(w, h);
      return 0;
    }

    function applyElement(el) {
      try {
        if (!el.isConnected) { ro.unobserve(el); return; }
        const w = el.offsetWidth, h = el.offsetHeight;
        if (w < 8 || h < 8) return;
        const r = radiusFor(el, w, h);
        if (!(r > 0)) return;
        const key = w + 'x' + h + '@' + r.toFixed(1);
        if (tracked.get(el) === key) return;
        tracked.set(el, key);
        const d = squirclePath(w, h, r, 0.6);
        if (!d) return;
        el.setAttribute('data-hl-squircle', '');
        el.style.clipPath = 'path("' + d + '")';
      } catch {}
    }

    function unobserveRemoved(root) {
      if (!(root instanceof Element)) return;
      try {
        if (root.hasAttribute('data-hl-squircle')) ro.unobserve(root);
        for (const el of root.querySelectorAll('[data-hl-squircle]')) ro.unobserve(el);
      } catch {}
    }

    function scanTargets(root) {
      if (!(root instanceof Element)) return;
      if (root.matches(selector)) { ro.observe(root); applyElement(root); }
      for (const el of root.querySelectorAll(selector)) { ro.observe(el); applyElement(el); }
    }

    // Subtle 1px hardware anti-aliased inner squircle rim for the 18px main window frame
    // so the outer 18px squircle window contour blends cleanly without harsh stair-stepping.
    const svgNS = 'http://www.w3.org/2000/svg';
    const rim = document.getElementById('hl-win-frame-rim') || document.createElementNS(svgNS, 'svg');
    rim.id = 'hl-win-frame-rim';
    rim.setAttribute('aria-hidden', 'true');
    const rimPath = rim.firstChild || document.createElementNS(svgNS, 'path');
    rimPath.setAttribute('fill', 'none');
    rimPath.setAttribute('stroke', 'rgba(128,128,128,0.22)');
    rimPath.setAttribute('stroke-width', '1');
    if (!rimPath.parentNode) rim.appendChild(rimPath);
    if (!rim.isConnected) document.documentElement.appendChild(rim);

    let lastRim = '';
    function updateWindowRim() {
      try {
        const w = window.innerWidth, h = window.innerHeight;
        // Hide rounded frame rim when maximized or fullscreen
        const maximized = (window.outerWidth >= screen.availWidth && window.outerHeight >= screen.availHeight) ||
          Boolean(document.fullscreenElement);
        const key = maximized ? 'max' : (w + 'x' + h);
        if (key === lastRim) return;
        lastRim = key;
        if (maximized || w < 100 || h < 100) {
          rim.style.display = 'none';
          return;
        }
        rim.style.display = 'block';
        rim.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        const d = squirclePath(w - 1, h - 1, 17.5, 0.6);
        rimPath.setAttribute('transform', 'translate(0.5,0.5)');
        rimPath.setAttribute('d', d);
      } catch {}
    }

    let scanQueued = false;
    const pendingNodes = new Set();
    const mo = new MutationObserver(records => {
      for (const r of records) {
        if (r.type === 'attributes') { pendingNodes.add(r.target); continue; }
        for (const n of r.removedNodes) if (n.nodeType === 1) unobserveRemoved(n);
        for (const n of r.addedNodes) if (n.nodeType === 1) pendingNodes.add(n);
      }
      if (!scanQueued && pendingNodes.size) {
        scanQueued = true;
        requestAnimationFrame(() => {
          scanQueued = false;
          const batch = [...pendingNodes];
          pendingNodes.clear();
          for (const n of batch) scanTargets(n);
        });
      }
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-hl-layout', 'data-hl-win-queue'] });
    window.addEventListener('resize', updateWindowRim, { passive: true });
    scanTargets(document.body);
    updateWindowRim();

    // Event-driven 4-corner color reporter for native 8-bit AA corner caps.
    const bridgeBase = window.__hlCornerBridge || (faces[0]?.[2] ? faces[0][2].replace(/[^/]+$/, '') : '');
    if (bridgeBase) {
      let lastRgb = null, cornerTimer = 0;
      const parseRgba = s => {
        const m = s && s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (!m) return null;
        const a = m[4] === undefined ? 1 : Number(m[4]);
        return a > 0.01 ? [Number(m[1]), Number(m[2]), Number(m[3]), a] : null;
      };
      const samplePoint = (x, y) => {
        const stack = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
        let r = 29, g = 30, b = 35;
        for (let i = stack.length - 1; i >= 0; i--) {
          const el = stack[i];
          if (el === rim || el.id === 'hl-win-frame-rim') continue;
          const c = parseRgba(getComputedStyle(el).backgroundColor);
          if (!c) continue;
          const a = c[3];
          r = r * (1 - a) + c[0] * a;
          g = g * (1 - a) + c[1] * a;
          b = b * (1 - a) + c[2] * a;
        }
        return [Math.round(r), Math.round(g), Math.round(b)];
      };
      const toHex = c => ((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1);
      const reportCorners = () => {
        cornerTimer = 0;
        try {
          const w = window.innerWidth, h = window.innerHeight;
          if (w < 80 || h < 80) return;
          let cols;
          const player = document.querySelector('[data-hl-player][data-hl-painted][data-hl-covered]');
          const activeBackdrop = player && player.dataset.hlScene !== 'comment' && player.getBoundingClientRect().height > h * 0.7 && Array.isArray(window.__hlBackdropCorners);
          if (activeBackdrop) {
            cols = window.__hlBackdropCorners;
          } else {
            cols = [
              samplePoint(22, 10),
              samplePoint(w - 22, 10),
              samplePoint(22, h - 10),
              samplePoint(w - 22, h - 10)
            ];
          }
          if (lastRgb) {
            let maxDiff = 0;
            for (let i = 0; i < 4; i++)
              for (let j = 0; j < 3; j++)
                maxDiff = Math.max(maxDiff, Math.abs(cols[i][j] - lastRgb[i][j]));
            if (maxDiff < 4) return;
          }
          lastRgb = cols;
          const url = bridgeBase + 'corners?c=' + cols.map(toHex).join(',');
          fetch(url, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
        } catch {}
      };
      const queueCorners = (ms = 120) => {
        if (cornerTimer) return;
        cornerTimer = setTimeout(reportCorners, ms);
      };
      window.addEventListener('hl-corner-colors-dirty', () => queueCorners(60));
      window.addEventListener('resize', () => queueCorners(200), { passive: true });
      new MutationObserver(() => queueCorners(150)).observe(document.documentElement, {
        attributes: true, attributeFilter: ['class', 'data-theme', 'style']
      });
      new MutationObserver(() => queueCorners(150)).observe(document.body, {
        attributes: true, attributeFilter: ['class', 'data-theme', 'style']
      });
      new MutationObserver(() => queueCorners(150)).observe(document.body, {
        subtree: true, attributes: true, attributeFilter: ['data-hl-painted', 'data-hl-covered', 'data-hl-scene']
      });
      queueCorners(180);
    }
  }

  window.dispatchEvent(new Event('hl-lyric-font-change'));
}
