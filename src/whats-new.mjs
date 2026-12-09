/**
 * [INPUT]: page-source.mjs 与 windows/page-bundle.mjs 经 page-modules.mjs 的 whatsNewCall 传入构建版本与 release-notes.mjs 的内容。网易云页面的 localStorage 保存已读版本。
 * [OUTPUT]: installWhatsNew 在当前版本首次打开时弹出更新说明，列出「新增」「修复」两节。点「好」、按 Esc 或点遮罩关闭，并写入 hl-seen-version。
 * [POS]: 独立的页面模块，按函数源码注入，不联网。说明的版本与构建版本不一致时不弹，避免新版显示旧说明。
 *        读不到 localStorage 时不弹，避免每次打开都提示。样式内联，只用 Chromium 91 支持的写法，macOS 与 Windows 共用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function installWhatsNew(version, notes) {
  if (location.protocol !== 'orpheus:' || window.__hlWhatsNew) return;
  window.__hlWhatsNew = true;
  if (!version || !notes || notes.version !== version) return;
  const key = 'hl-seen-version';
  try { if (localStorage.getItem(key) === version) return; } catch { return; }

  // ---------------------------------------------------------------- 结构
  const veil = document.createElement('div');
  veil.className = 'hl-whats-new';
  const card = document.createElement('section');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'hl-whats-new-title');
  const title = document.createElement('h2');
  title.id = 'hl-whats-new-title';
  title.textContent = 'MeloLyrics 已更新到 ' + version;
  card.append(title);
  for (const [heading, items] of [['新增', notes.added], ['修复', notes.fixed]]) {
    if (!items?.length) continue;
    const label = document.createElement('h3');
    label.textContent = heading;
    const list = document.createElement('ul');
    for (const text of items) {
      const item = document.createElement('li');
      item.textContent = text;
      list.append(item);
    }
    card.append(label, list);
  }
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = '好';
  card.append(ok);
  veil.append(card);

  // ---------------------------------------------------------------- 样式
  const style = document.createElement('style');
  style.textContent = `
    .hl-whats-new {position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;
      padding:24px;background:rgba(0,0,0,.38);-webkit-app-region:no-drag;animation:hl-whats-new-in .22s ease-out;}
    .hl-whats-new section {box-sizing:border-box;width:min(400px,100%);max-height:calc(100vh - 48px);overflow:auto;padding:22px 22px 18px;
      border-radius:16px;color:white;background:rgba(40,40,44,.78);box-shadow:0 18px 50px rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.12);
      -webkit-backdrop-filter:blur(30px) saturate(1.6);backdrop-filter:blur(30px) saturate(1.6);font-family:inherit;}
    .hl-whats-new h2 {margin:0 0 14px;font-size:17px;font-weight:700;line-height:1.3;}
    .hl-whats-new h3 {margin:12px 0 6px;font-size:13px;font-weight:600;color:rgba(255,255,255,.6);}
    .hl-whats-new ul {margin:0;padding-left:18px;}
    .hl-whats-new li {margin:4px 0;font-size:14px;line-height:1.5;}
    .hl-whats-new button {display:block;width:100%;margin-top:18px;padding:8px 0;border:0;border-radius:10px;cursor:pointer;
      font:inherit;font-size:14px;font-weight:600;color:white;background:rgba(255,255,255,.18);}
    .hl-whats-new button:hover {background:rgba(255,255,255,.26);}
    .hl-whats-new button:focus-visible {outline:2px solid rgba(255,255,255,.8);outline-offset:2px;}
    @keyframes hl-whats-new-in {from {opacity:0;}}
    @media (prefers-reduced-motion:reduce) {.hl-whats-new {animation:none;}}`;

  // ---------------------------------------------------------------- 交互
  // 关闭即记为已读。写入失败时本次仍关闭，下次打开会再提示。
  function close() {
    try { localStorage.setItem(key, version); } catch {}
    document.removeEventListener('keydown', onKey, true);
    veil.remove();
    style.remove();
  }
  function onKey(event) {
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
  }
  ok.onclick = close;
  veil.onclick = event => { if (event.target === veil) close(); };
  document.addEventListener('keydown', onKey, true);
  document.head.append(style);
  document.body.append(veil);
  ok.focus();
}
