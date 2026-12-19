/**
 * [INPUT]: 发布包中由 attach-player 在页面源码里填入 render-symbols 生成的本机图标与窗口按钮数据 URL。测试直接传入。
 * [OUTPUT]: 导出 playbackStyle，生成播放页样式，覆盖原生进度条的绘制层。只定位包含队列内容的侧栏。队列规则只认 body[data-hl-queue-frame]，不依赖网易云延迟添加的 vinyl-mode。外壳带 data-hl-queue-held 时整体藏起且不拦截点击，scroll 淡出，close 立即藏起。已标记的队列空壳整体隐藏，宿主背景模糊和阴影不露出。保留原生队列锚点的几何并移出定制布局的焦点顺序。缺少图集时保留原生图标，自定义键显示文字或符号。
 * [POS]: playback.mjs 写入视图状态。顶部标签、翻译键与视图键共用玻璃样式。歌词与队列共用一个滑动选中圆。纵向窗口为封面、标签和底部控件分别留出空间。顶部标签按 data-hl-near 显示。网易云的播放器模式键与 mini 键隐藏，macOS 全屏顶栏 .full-right 里的模式键同样隐藏。
 *        已挂载队列的外壳只在列表矩形内接收点击。左栏控件、标题栏和右下胶囊直接可用，点击列表外不关闭队列。
 *        macOS 窗口按钮按 prefers-color-scheme 选用浅色或深色系统图集，只有一份时两种外观共用。
 *        Windows CEF 使用可解析的焦点、队列、位移、页脚角色与播放图标状态规则，保留 Windows 原生窗口按钮。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function playbackStyle({ miniIcon, transport, speakers, windowButtonsLight, windowButtonsDark, iconsCss, radiusCss }, windows = false) {
  // 队列规则只认 playback-queue.mjs 写入的 data-hl-queue-frame（定制布局已挂载、pageState 为 opened、歌曲页占满窗口）。
  // 不在选择器里另加条件。两处条件不一致时侧栏只套上一半样式，整窗外壳会拦截全部点击。
  // 网易云在播放页打开 1 秒后、指针离开顶栏 1 秒后才给 body 加 vinyl-mode，依赖它会让第一次队列露出原生白色侧栏。
  const queueScope = 'body[data-hl-queue-frame]';
  const focus = windows ? ':focus-within' : ':has(:focus-visible)';
  const queueHost = windows ? queueScope + ' .cmd-sidesheet[data-hl-win-queue]' :
    queueScope + ' .cmd-sidesheet:has(#page_pc_playlist)';
  const queueSheet = queueScope + (windows ? ' [class*="SideSheetWrapper_"][data-hl-win-queue]' : ' [class*="SideSheetWrapper_"]:has(#page_pc_playlist)');
  const uiFont = windows ? 'var(--hl-ui-font, system-ui)' : 'system-ui';
  const slider='[class^="VinylPageContainer_"][data-hl-player] .slider-vinyl';
  // render-symbols 用 AppKit 绘出本机系统的关闭、最小化、缩放键，前三格为聚焦态，后三格为失焦态。
  // 有图集时三键直接贴系统位图，随系统版本一致。悬停符号仍由网易云的 SVG 绘制。图集缺失时退回手绘材质。
  // 浅色与深色各一份，跟随网页的 prefers-color-scheme，即网易云窗口的系统外观。只有一份时两种外观共用。
  const lightButtons=windowButtonsLight || windowButtonsDark, darkButtons=windowButtonsDark || windowButtonsLight;
  const windowStyle=lightButtons ? `
    [class*="MacWindowControlContainer_"] .icon-container {border:0!important;box-shadow:none!important;
      background:url("${lightButtons}") 0% 0 / 600% 100% no-repeat!important;}
    @media (prefers-color-scheme:dark) {
      [class*="MacWindowControlContainer_"] .icon-container {background-image:url("${darkButtons}")!important;}}
    [class*="MacWindowControlContainer_"].focused > .icon-container:nth-child(2) {background-position-x:20%!important;}
    [class*="MacWindowControlContainer_"].focused > .icon-container:nth-child(3) {background-position-x:40%!important;}
    [class*="MacWindowControlContainer_"]:not(.focused) > .icon-container:nth-child(1) {background-position-x:60%!important;}
    [class*="MacWindowControlContainer_"]:not(.focused) > .icon-container:nth-child(2) {background-position-x:80%!important;}
    [class*="MacWindowControlContainer_"]:not(.focused) > .icon-container:nth-child(3) {background-position-x:100%!important;}` : `
    [class*="MacWindowControlContainer_"] .icon-container {
      background-image:radial-gradient(circle at 50% 22%,rgba(255,255,255,.42),rgba(255,255,255,.08) 48%,transparent 70%);
      box-shadow:inset 0 .5px .5px rgba(255,255,255,.55),inset 0 -1px 1.5px rgba(0,0,0,.1),0 .5px 1px rgba(0,0,0,.08);}
    [class*="MacWindowControlContainer_"]:not(.focused) .icon-container {
      background-color:rgba(128,128,136,.2)!important;border-color:rgba(0,0,0,.1)!important;
      -webkit-backdrop-filter:blur(6px) saturate(1.4);backdrop-filter:blur(6px) saturate(1.4);}`;
  const miniStyle=miniIcon ? `
    [class^="MiniModeIconBar_"] [title="mini"] svg { visibility:hidden; }
    [class^="MiniModeIconBar_"] [title="mini"] {
      background:currentColor; -webkit-mask:url("${miniIcon}") center / contain no-repeat;
    }
    ` : '';
  const transportStyle=transport ? `
    [class^="VinylPageContainer_"][data-hl-player] .middle :is([data-testid="tid_playbar_prev_btn"],.play-btn,[data-testid="tid_playbar_next_btn"]) svg {opacity:0;}
    [class^="VinylPageContainer_"][data-hl-player] .middle :is([data-testid="tid_playbar_prev_btn"],.play-btn,[data-testid="tid_playbar_next_btn"])::after {
      content:"";position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);pointer-events:none;
      width:clamp(26px,4.9vh,40px);height:clamp(26px,4.9vh,40px);background:rgba(255,255,255,.8);}
    [data-hl-player] .middle :is([data-testid="tid_playbar_prev_btn"],.play-btn,[data-testid="tid_playbar_next_btn"])::after,
    .hl-song-actions :is(summary,.hl-favorite)::after,.hl-mode::after,.hl-view-glass button::after {
      -webkit-mask-image:url("${transport}");-webkit-mask-size:1300% 100%;-webkit-mask-repeat:no-repeat;
      -webkit-mask-position:calc(var(--hl-symbol,0) * 100% / 12) center;}
    [class^="VinylPageContainer_"][data-hl-player] .middle .play-btn::after {
      --hl-symbol:1;width:clamp(25px,4.15vh,36px);height:clamp(25px,4.15vh,36px);background:rgba(255,255,255,.92);}
    [data-hl-player] .middle .play-btn${windows ? '[data-hl-pausing]' : ':has([aria-label="pause"])'}::after {--hl-symbol:2;}
    [data-hl-player] .middle [data-testid="tid_playbar_next_btn"]::after {--hl-symbol:3;}
    ` : '';
  const transportFallback=(transport || iconsCss) ? '' : `
    .hl-song-actions :is(summary,.hl-favorite)::after,.hl-mode::after,.hl-view-glass button::after {
      background:none;width:auto;height:auto;font:600 12px/1 ${uiFont};white-space:nowrap;}
    .hl-actions summary::after {content:"⋯";}
    .hl-favorite::after {content:"☆";}
    .hl-favorite[aria-pressed="true"]::after {content:"★";}
    .hl-mode::after {content:"随机";}
    .hl-mode.hl-repeat::after {content:"循环";width:auto;height:auto;}
    .hl-mode.hl-repeat[data-single]::after {content:"单曲";}
    .hl-view-glass .hl-view-lyrics::after {content:"词";width:auto;height:auto;}
    .hl-view-glass .hl-view-queue::after {content:"队列";width:auto;height:auto;}
    .hl-view-glass .hl-translation::after {content:"译";width:auto;height:auto;}
    `;
  const speakerStyle=iconsCss ? '' : speakers ? `
    .hl-volume button::after {-webkit-mask-image:url("${speakers}");-webkit-mask-size:300% 100%;
      -webkit-mask-repeat:no-repeat;-webkit-mask-position:left center;}
    ` : `
    .hl-volume button::after,.hl-volume button:last-child::after {
      background:none;width:auto;height:auto;font:600 10px/1 ${uiFont};white-space:nowrap;}
    .hl-volume button:first-child::after {content:"静音";}
    .hl-volume button[aria-pressed="true"]::after {content:"恢复";}
    .hl-volume button:last-child::after {content:"最大";}
    `;
  return `
    @property --hl-shift {syntax:'<length>';inherits:true;initial-value:0px;}
    ${miniStyle}
    ${slider} {--hl-rail-height:6.25px;top:0!important;bottom:auto!important;
      height:var(--hl-rail-height)!important;background:transparent!important;}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .slider-vinyl {--hl-rail-height:10px;}
    ${slider}::before,${slider}::after {
      position:absolute;display:block!important;top:100%;width:auto!important;height:auto!important;background:none!important;margin-top:4px;color:#ffffff60;font:500 10px/1.2 ${uiFont};pointer-events:none;}
    ${slider}::before {left:0;content:attr(data-hl-elapsed);}
    ${slider}::after {right:0;content:attr(data-hl-remaining);}
    ${slider} .track {position:absolute;top:50%;left:0;width:100%!important;height:100%!important;
      transform:translateY(-50%);overflow:hidden;border-radius:999px;background:#ffffff3b!important;opacity:1!important;
      transition:height .32s cubic-bezier(.22,.72,.28,1),background-color .32s ease-out;}
    ${slider} .track::before {content:"";display:block;height:100%;width:100%;transform:translateX(calc(var(--hl-seek-progress,var(--track-precent,0%)) - 100%));
      background:#ffffffa8;transition:background-color .32s ease-out;}
    ${slider}:is(:active,.dragging) .track::before {transform:translateX(calc(var(--track-precent,0%) - 100%))!important;}
    ${slider}:is(:hover,.dragging,${focus}) .track {height:200%!important;background:#ffffff73!important;}
    ${slider}:is(:hover,.dragging,${focus}) .track::before {background:white;}
    ${slider} :is(.cache,.dots,.thumb,input[type="range"]) {opacity:0!important;}
    ${slider} .dots {position:absolute;inset:-6px 0;}
    @media (prefers-reduced-motion:reduce) {
      ${slider} .track,${slider} .track::before {transition:none;}
    }
    .hl-layout-select { font:inherit; color:inherit; background:transparent; border:0;
      height:26px; cursor:pointer; margin-inline-start:8px; -webkit-app-region:no-drag; }
    ${windows ? `
    .hl-layout-select {
      color:#ffffff!important;background-color:rgba(32,30,32,.78)!important;
      border:1px solid rgba(255,255,255,.22)!important;border-radius:999px!important;
      padding:0 10px!important;height:28px!important;font-size:13px!important;font-weight:500!important;
      color-scheme:dark;outline:none;
    }
    .hl-layout-select:hover,.hl-layout-select:focus-visible {
      background-color:rgba(48,45,48,.92)!important;border-color:rgba(255,255,255,.4)!important;
    }
    .hl-layout-select option {
      background-color:#2b292b!important;color:#ffffff!important;
    }
    ` : ''}
    [class^="VinylPageContainer_"][data-hl-player] {
      --hl-top:9.66vh; --hl-art:min(56.7vh,44vw); --hl-left:calc(25vw - var(--hl-art)/2);
      --hl-meta:calc(var(--hl-top) + var(--hl-art) + 4.95vh);
      --hl-footer-top:calc(var(--hl-meta) + 5.62vh); --hl-footer-left:var(--hl-left); --hl-footer-width:var(--hl-art);
      --hl-title-size:clamp(12px,2.3vh,32px); --hl-artist-size:clamp(12px,2.22vh,31px);
      --hl-action-size:clamp(24px,3.67vh,32px);--hl-action-gap:clamp(5px,1.1vh,9px);
    }
    [class^="VinylPageContainer_"][data-hl-player="portrait"] {
      --hl-art:min(16vh,clamp(80px,10vw,100px)); --hl-left:8vw; --hl-top:max(48px,10vh);
      --hl-footer-top:70.26vh; --hl-footer-left:10vw; --hl-footer-width:80vw;
    }
    @media(max-height:600px) {
      [class^="VinylPageContainer_"][data-hl-player="portrait"] {
        --hl-top:max(38px,8vh);--hl-art:min(10vh,clamp(50px,10vw,70px));}
    }
    [data-hl-layout] { display:grid!important; isolation:isolate; overflow:hidden; width:100%;height:100vh;
      box-sizing:border-box; padding:0; gap:0; color:white; }
    [data-hl-layout] > :is(.side,.center) { display:none!important; }
    [class^="VinylPageContainer_"][data-hl-player][data-hl-covered][data-hl-scene="song"]
      [data-hl-layout] + [class^="CommentTabContainer_"] {content-visibility:hidden;}
    [data-hl-layout] > .vinyl { position:absolute!important;visibility:hidden;content-visibility:hidden;pointer-events:none; }
    [data-hl-layout] > .hl-artwork { display:block; width:100%; height:100%; min-height:0;
      background:var(--hl-art-image) center/contain no-repeat; pointer-events:none; }
    [data-hl-layout="wide"] > .hl-artwork[data-hl-paused] {transform:scale(.73);}
    [data-hl-layout] > .display { box-sizing:border-box; width:100%!important; min-width:0;
      min-height:0; height:100%!important; align-self:stretch!important; padding:0!important; }
    [data-hl-layout="wide"] {grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:minmax(0,1fr);}
    [data-hl-layout] > .hl-artwork {width:var(--hl-art);height:var(--hl-art);align-self:start;
      background-size:cover;border-radius:2%;box-shadow:0 14px 32px #0003;}
    [data-hl-layout="wide"] > .hl-artwork {justify-self:center;margin-top:var(--hl-top);}
    [data-hl-layout="wide"] > .display {padding:72px min(5vw,5.37vh) 2vh max(0px,calc(2.2vh - 8px))!important;}
    [data-hl-layout="portrait"] {grid-template-columns:minmax(0,1fr);grid-template-rows:var(--hl-art) minmax(0,1fr);
      padding:var(--hl-top) var(--hl-left) calc(100vh - var(--hl-footer-top) + 2vh);row-gap:clamp(2px,.6vh,6px);}
    [data-hl-layout="portrait"] > .display {overflow:visible;}
    [data-hl-layout="portrait"] > .hl-artwork {justify-self:start;border-radius:7%;box-shadow:0 3px 12px #0003;}
    [class^="VinylPageContainer_"][data-hl-player] .page-footer {
      position:absolute!important;inset:var(--hl-footer-top) auto auto var(--hl-footer-left)!important;
      width:var(--hl-footer-width)!important;height:auto!important;background:transparent!important;z-index:4;
      transform:var(--hl-page-transform,none);transition:var(--hl-page-transition,none)!important;
      transition-property:transform!important; }
    [data-hl-player] .page-footer[data-hl-offstage] {visibility:hidden;pointer-events:none;}
    [class^="VinylPageContainer_"][data-hl-player] .vinyl-page-bar-wrapper {
      background:transparent!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important;padding:0!important;min-width:0!important;width:100%!important;height:auto!important;justify-content:center!important; }
    [class^="VinylPageContainer_"][data-hl-player] .vinyl-page-bar-wrapper>.side {display:none;}
    [class^="VinylPageContainer_"][data-hl-player] .vinyl-page-bar-wrapper>.middle {
      width:100%;display:grid!important;grid-template-columns:8% 36% 12% 36% 8%;align-items:center;justify-items:center;
      justify-content:stretch!important;gap:0!important;position:static;transform:none;margin:0; }
    [class^="VinylPageContainer_"][data-hl-player] .play-btn {background:transparent!important;}
    [data-hl-layout] > .display > [class^="TrackTitleContainer_"] {position:absolute;box-sizing:border-box;
      display:flex!important;flex-direction:column;gap:1px!important;padding-right:calc(2 * var(--hl-action-size) + var(--hl-action-gap) + 8px);min-width:0;}
    [data-hl-layout="wide"] > .display > [class^="TrackTitleContainer_"] {top:var(--hl-meta);left:var(--hl-left);width:var(--hl-art);}
    [data-hl-layout="portrait"] > .display > [class^="TrackTitleContainer_"] {
      top:var(--hl-top);left:calc(var(--hl-left) + var(--hl-art) + 2.5vh);right:4vw;width:auto;
      height:var(--hl-art);justify-content:center;}
    [data-hl-layout] [class^="TrackTitleContainer_"] :is(.alias,.label,.album,.src) {display:none!important;}
    [data-hl-layout] [class^="TrackTitleContainer_"] .artist {font-size:0!important;width:100%!important;text-overflow:ellipsis;overflow:hidden;}
    [data-hl-layout] [class^="TrackTitleContainer_"] .artist>span {font-size:var(--hl-artist-size);}
    [data-hl-layout] [class^="TrackTitleContainer_"] :is(.one-line,.two-line,.info-line,.info.artist,.title) {
      margin:0!important;padding:0!important;min-height:0!important;height:auto!important;line-height:1.08!important;}
    [data-hl-layout] [class^="TrackTitleContainer_"] .title {font-size:var(--hl-title-size)!important;font-weight:600;
      display:block!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
    [class^="VinylPageContainer_"][data-hl-player] .page-footer {
      border:0!important;box-shadow:none!important;backdrop-filter:none!important;}
    [class^="VinylPageContainer_"][data-hl-player] .middle button {
      background:transparent!important;box-shadow:none!important;border:0!important;outline-offset:2px;
      color:#fff!important;transition:opacity .18s,transform .2s;}
    [class^="VinylPageContainer_"][data-hl-player] .middle button:active {transform:scale(.88);}
    [class^="VinylPageContainer_"][data-hl-player] .middle button::before {background:transparent!important;}
    [class^="VinylPageContainer_"][data-hl-player] .middle button[data-testid] svg {width:clamp(18px,2.4vw,32px);height:auto;}
    [class^="VinylPageContainer_"][data-hl-player] .middle .play-btn svg {width:clamp(25px,3.1vw,41px);}
    [class^="VinylPageContainer_"][data-hl-player] .middle {height:clamp(54px,11vh,96px)!important;}
    [class^="VinylPageContainer_"][data-hl-player] .middle :is([data-testid="tid_playbar_prev_btn"],.play-btn,[data-testid="tid_playbar_next_btn"]) {
      position:relative;width:44px!important;height:44px!important;min-width:0!important;overflow:visible;}
    ${iconsCss || transportStyle}
    .hl-mode,.hl-song-actions {display:none;}
    [data-hl-layout] .hl-song-actions {position:absolute;right:0;top:50%;transform:translateY(-50%);display:flex;
      align-items:center;gap:var(--hl-action-gap);z-index:5;-webkit-app-region:no-drag;}
    .hl-song-actions :is(summary,.hl-favorite) {list-style:none;cursor:pointer;width:var(--hl-action-size);height:var(--hl-action-size);
      box-sizing:border-box;padding:0;border:0;display:grid;place-items:center;border-radius:50%;color:#ffffffe0;background:#ffffff26;
      transition:background-color .16s;}
    .hl-song-actions :is(summary,.hl-favorite):is(:hover,:focus-visible) {background:#ffffff40;}
    .hl-song-actions .hl-favorite:disabled {opacity:.4;cursor:default;}
    .hl-actions summary::-webkit-details-marker {display:none;}
    .hl-song-actions :is(summary,.hl-favorite)::after,.hl-mode::after {content:"";display:block;background:currentColor;}
    .hl-song-actions :is(summary,.hl-favorite)::after {width:56%;height:56%;}
    .hl-actions summary::after {--hl-symbol:7;}
    .hl-favorite::after {--hl-symbol:8;}
    .hl-favorite[aria-pressed="true"]::after {--hl-symbol:9;}
    /* 后备菜单仿 macOS 26 系统菜单：半透明材质、细亮边、内缩分隔线。所有项共用一条文字列，勾选标记位于左侧槽。 */
    .hl-actions section {position:absolute;right:0;bottom:calc(100% + 6px);width:max-content;min-width:150px;padding:5px;border-radius:12px;
      background:rgba(40,36,38,.55);-webkit-backdrop-filter:blur(40px) saturate(1.8);backdrop-filter:blur(40px) saturate(1.8);
      box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),0 10px 30px rgba(0,0,0,.3);}
    .hl-actions section button {display:block;position:relative;padding:4px 16px 4px 26px;width:100%;border:0;color:white;text-align:left;
      background:transparent;font:400 13px/16px ${uiFont};border-radius:6px;cursor:pointer;}
    .hl-actions section button:is(:hover,:focus-visible) {background:#ffffff22;}
    .hl-actions section button:disabled {opacity:.55;background:none;cursor:default;}
    .hl-actions section hr {border:0;height:1px;margin:5px 10px;background:#ffffff26;}
    .hl-actions section [aria-checked="true"]::before {content:"✓";position:absolute;left:10px;}
    /* 歌词布局改在「更多」菜单中选择。原版布局没有该菜单，下拉框只在原版布局中显示，供切回。 */
    [data-hl-layout] .hl-layout-select {display:none!important;}
    [class^="VinylPageContainer_"][data-hl-player] .middle[data-hl-modes] > [data-testid="tid_playmode_btn"] {display:none;}
    /* 「已添加至播放列表」气泡锚定原生队列按钮。按钮保持布局但不可见，alignQueueAnchor 把它平移到玻璃队列键上。 */
    [class^="VinylPageContainer_"][data-hl-player] .middle[data-hl-modes] > [data-testid="tid_playbar_playlist_btn"] {
      position:fixed!important;left:0!important;top:0!important;
      width:var(--hl-view-size)!important;height:var(--hl-view-size)!important;min-width:0!important;margin:0!important;
      visibility:hidden;pointer-events:none;}
    [class^="VinylPageContainer_"][data-hl-player] .middle .hl-mode {display:grid;place-items:center;
      width:34px;height:40px;cursor:pointer;opacity:.68;}
    .middle .hl-mode[aria-pressed="true"] {opacity:1!important;}
    .hl-mode::after {--hl-symbol:4;width:clamp(17px,3vh,25px);height:clamp(17px,3vh,25px);}
    .hl-mode.hl-repeat::after {--hl-symbol:5;width:clamp(17px,2.8vh,24px);height:clamp(17px,2.8vh,24px);}
    .hl-mode.hl-repeat[data-single]::after {--hl-symbol:6;}
    /* 定制布局由「更多」菜单切换歌词布局，不用网易云的播放器模式键与 mini 键。两键连同分隔线一律隐藏，靠近与全屏都不显示。
       只隐藏这三项，右上角的其他宿主控件保留。macOS 全屏时顶栏换成 .full-right，模式键随之移入。 */
    [class^="VinylPageContainer_"][data-hl-player] .page-header .right.draggable > :is([data-testid="tid_displaymode_entry_btn"],.vertical-line),
    [class^="VinylPageContainer_"][data-hl-player] .page-header .full-right [data-testid="tid_displaymode_entry_btn"],
    [class^="VinylPageContainer_"][data-hl-player] .page-header .right.draggable [aria-label="mini"] {display:none!important;}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .vinyl-page-bar-wrapper>.middle {
      grid-template-columns:repeat(3,minmax(0,1fr));width:min(100%,42.5vh);height:25.2vh!important;align-items:center; }
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .middle :is(.hl-mode,[data-testid="tid_playmode_btn"]) {display:none!important;}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .middle :is([data-testid="tid_playbar_prev_btn"],[data-testid="tid_playbar_next_btn"])::after {
      width:clamp(24px,5.55vh,52px);height:clamp(24px,5.55vh,52px);}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .middle .play-btn::after {
      width:clamp(28px,6.5vh,60px);height:clamp(28px,6vh,56px);}
    ${windows ? `
    [class^="VinylPageContainer_"][data-hl-player] .middle :is([data-hl-win-role="prev"],[data-hl-win-role="play"],[data-hl-win-role="next"]) {
      position:relative;width:44px!important;height:44px!important;min-width:0!important;overflow:visible;}
    [class^="VinylPageContainer_"][data-hl-player] .middle[data-hl-modes] > [data-hl-win-role="hidden"] {display:none!important;}
    [class^="VinylPageContainer_"][data-hl-player] .middle[data-hl-modes] > [data-hl-win-role="playlist"] {
      position:fixed!important;left:0!important;top:0!important;
      width:var(--hl-view-size)!important;height:var(--hl-view-size)!important;min-width:0!important;margin:0!important;
      visibility:hidden;pointer-events:none;}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .middle [data-hl-win-role="hidden"] {display:none!important;}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .middle :is([data-hl-win-role="prev"],[data-hl-win-role="next"])::after {
      width:clamp(24px,5.55vh,52px);height:clamp(24px,5.55vh,52px);}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .middle [data-hl-win-role="play"]::after {
      width:clamp(28px,6.5vh,60px);height:clamp(28px,6vh,56px);}
    [class^="VinylPageContainer_"][data-hl-player] .page-header .right.draggable > [class*="DidplayModeEntryStyle"] {display:none!important;}
    ` : ''}
    .hl-volume {display:none;}
    [class^="VinylPageContainer_"][data-hl-player] .page-footer > .hl-volume {
      --hl-volume-gap:clamp(4px,.8vh,9px);
      display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:var(--hl-volume-gap);
      /* 两侧图标外缘与进度条两端对齐。placeVolume 写入左右边距与纵向位置：播放键到音量条等于播放键到进度条。 */
      position:absolute;left:var(--hl-volume-left,0px);right:var(--hl-volume-right,0px);
      top:var(--hl-volume-top,min(calc(100% + 2.4vh),calc(100vh - var(--hl-footer-top) - 16px)));
      transform:translateY(-50%);height:28px;color:rgba(255,255,255,.72);-webkit-app-region:no-drag;}
    [class^="VinylPageContainer_"][data-hl-player="portrait"] .page-footer > .hl-volume {
      top:calc(min(94vh,100vh - var(--hl-view-bottom) - var(--hl-view-size) - 20px) - var(--hl-footer-top));}
    .hl-volume button {appearance:none;display:grid;place-items:center;width:28px;height:28px;
      color:inherit;background:transparent;border:0;padding:0;cursor:pointer;}
    .hl-volume button::after {content:"";background:currentColor;width:16px;height:16px;}
    .hl-volume button[aria-pressed="true"]::after {-webkit-mask-position:center;}
    .hl-volume button:first-child {justify-items:start;}
    .hl-volume button:last-child {justify-items:end;}
    .hl-volume button:last-child::after {width:22px;height:22px;-webkit-mask-position:right center;}
    ${speakerStyle}
    .hl-volume input {appearance:none;margin:0;border:0;padding:0;background:transparent;
      width:100%;min-width:0;height:28px;cursor:pointer;touch-action:none;}
    /* 悬停与拖动时滑轨加粗一倍并提亮，曲线与进度条一致。 */
    .hl-volume input::-webkit-slider-runnable-track {height:clamp(4px,.7vh,7px);border-radius:99px;
      background:linear-gradient(to right,var(--hl-volume-fill,#ffffffa8) var(--hl-volume),var(--hl-volume-rest,#ffffff3b) var(--hl-volume));
      transition:height .32s cubic-bezier(.22,.72,.28,1);}
    .hl-volume input:is(:hover,:active,:focus-visible) {--hl-volume-fill:#fff;--hl-volume-rest:#ffffff73;}
    .hl-volume input:is(:hover,:active,:focus-visible)::-webkit-slider-runnable-track {height:calc(2 * clamp(4px,.7vh,7px));}
    ${windows ? '.hl-volume:hover' : '.hl-volume:has(input:is(:hover,:active))'} button {color:#fff;}
    .hl-volume button {transition:color .32s ease-out;}
    .hl-volume input::-webkit-slider-thumb {appearance:none;width:1px;height:100%;opacity:0;}
    .hl-volume :is(input,button):focus-visible {outline:2px solid currentColor;outline-offset:1px;border-radius:6px;}
    .hl-artwork { display:none; }

    /* ============ 窗口按钮 ============ */
    /* 位置对齐 macOS 主窗：14 点按钮，中心距 23 点，首键中心距窗角约 (27, 23.5)。 */
    [class*="MacWindowControlContainer_"] {left:20px!important;top:16.5px!important;width:auto!important;height:14px!important;}
    [class*="MacWindowControlContainer_"] > :not(:last-child) {margin-right:9px!important;}
    [class*="MacWindowControlContainer_"] .icon-container {position:relative;box-sizing:border-box;width:14px!important;height:14px!important;}
    ${windowStyle}
    ${windows ? '' : '[class^="VinylPageContainer_"] .page-header .left > .close {transform:translate(24px,8.5px);}'}

    /* ============ 玻璃视图键 ============ */
    :root {--hl-view-size:36px;--hl-view-right:10px;--hl-view-bottom:11px;--hl-view-gap:6px;}
    .hl-view-controls {display:none;}
    [data-hl-layout] > .hl-view-controls {
      display:flex;gap:var(--hl-view-gap);position:absolute;right:var(--hl-view-right);bottom:var(--hl-view-bottom);z-index:6;}
    .hl-view-glass,[data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group {position:relative;display:flex;
      border-radius:var(--hl-view-size);contain:layout paint;-webkit-app-region:no-drag;
      background:radial-gradient(ellipse 44% 3px at 60% 100%,#ffffff46,transparent),
        radial-gradient(ellipse 43% 3px at 40% 0%,#ffffff32,transparent),
        linear-gradient(180deg,#ffffff2c,#ffffff25 40%,#ffffff25 72%,#ffffff30);
      -webkit-backdrop-filter:blur(16px) saturate(1.2);backdrop-filter:blur(16px) saturate(1.2);
      box-shadow:0 0 0 .5px #0004,0 .5px 1px #0002;
    }
    /* 上缘偏左、下缘偏右的反光只占玻璃轮廓。 */
    .hl-view-glass::before,[data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group::before {
      content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;padding:.75px;
      background:conic-gradient(from -30deg,#fffa,#fff8 35deg,#ffffff28 78deg,#0005 118deg,
        #fff6 167deg,#fffd 202deg,#fff9 233deg,#ffffff38 272deg,#fff5 310deg,#fffa);
      -webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);
      mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);
      -webkit-mask-composite:xor;mask-composite:exclude;
    }
    /* 两个视图键共用选中圆。连续点击从当前位移接续。 */
    .hl-views::after {
      content:"";position:absolute;pointer-events:none;top:3px;bottom:3px;left:3px;width:calc(var(--hl-view-size) - 6px);
      background:#dbdbdb;border-radius:50%;opacity:0;transform:translateX(0);
      transition:transform .32s cubic-bezier(.22,.78,.2,1),opacity .17s;}
    [data-hl-view="queue"] .hl-views::after {transform:translateX(var(--hl-view-size));}
    :is([data-hl-view="lyrics"],[data-hl-view="queue"]) .hl-views::after {opacity:1;}
    .hl-view-glass button {position:relative;z-index:1;
      appearance:none;display:grid;place-items:center;box-sizing:border-box;
      width:var(--hl-view-size);height:var(--hl-view-size);margin:0;padding:0;
      border:3px solid transparent;border-radius:50%;background:transparent padding-box;color:#fff;cursor:pointer;
      transition:background-color .22s,color .22s,transform .18s;
    }
    .hl-view-glass button:enabled:hover:not([aria-pressed="true"]) {background-color:#ffffff1f;}
    .hl-view-glass button:active {transform:scale(.92);}
    .hl-view-glass button:focus-visible {outline:2px solid #fff;outline-offset:-2px;}
    .hl-view-glass button[aria-pressed="true"] {color:#494949;}
    .hl-view-glass .hl-translation[aria-pressed="true"] {background-color:#dbdbdb;}
    .hl-view-glass button:disabled {cursor:default;opacity:.42;}
    .hl-translation::after {--hl-symbol:12;width:18px;height:18px;}
    @media(prefers-reduced-motion:reduce) {.hl-views::after,.hl-view-glass button {transition:none;}}
    .hl-view-glass button::after {content:"";display:block;background:currentColor;${windows ? "transform:translateY(.5px)" : "translate:0 .5px"};}
    .hl-views .hl-view-lyrics::after {--hl-symbol:10;width:18px;height:18px;}
    .hl-views .hl-view-queue::after {--hl-symbol:11;width:16.5px;height:16.5px;}
    /* 外壳覆盖整窗。只保留列表矩形接收点击：左栏控件、标题栏和右下胶囊直接可用，点击列表外不关闭队列。 */
    ${queueHost} {
      -webkit-app-region:initial;
      clip-path:inset(var(--hl-queue-top) calc(100% - var(--hl-queue-left) - var(--hl-queue-width))
        calc(100% - var(--hl-queue-top) - var(--hl-queue-height)) var(--hl-queue-left));}
    ${queueHost} .cmd-sidesheet-inner {
      -webkit-app-region:no-drag;}
    /* 只在标签矩形处让标题栏放行，保留其余区域的拖动与双击。 */
    [data-hl-player][data-hl-view="lyrics"]:not([data-hl-scene="comment"]) .page-header.draggable {
      --hl-gap-top:clamp(0px,var(--hl-tabs-top,0px),100%);
      --hl-gap-bottom:clamp(0px,var(--hl-tabs-bottom,0px),100%);
      clip-path:polygon(0 0,100% 0,100% var(--hl-gap-top),var(--hl-tabs-left,0px) var(--hl-gap-top),
        var(--hl-tabs-left,0px) var(--hl-gap-bottom),var(--hl-tabs-right,0px) var(--hl-gap-bottom),
        var(--hl-tabs-right,0px) var(--hl-gap-top),100% var(--hl-gap-top),100% 100%,0 100%);}
    /* 标签直接占用网易云的顶行。playback.mjs 在指针靠近时写入 data-hl-near，离开 0.7 秒后淡出。 */
    [data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group {
      grid-column:1;grid-row:1;justify-self:start;max-width:100%;box-sizing:border-box;align-items:center;
      z-index:2;top:-38px;gap:0;margin:0;padding:3px;list-style:none;opacity:0;
      transition:opacity .16s ease .7s;}
    [data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group:is([data-hl-near],:hover,${focus}) {
      opacity:1;transition:opacity .22s ease;}
    [data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group::after {
      content:"";pointer-events:none;position:absolute;top:3px;bottom:3px;left:0;width:var(--hl-tab-width,0);
      transform:translateX(var(--hl-tab-x,0));transition:width .3s ease,transform .32s cubic-bezier(.22,.78,.2,1);
      background:#dbdbdb;border-radius:999px;}
    [data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group > .tab {
      position:relative;z-index:1;box-sizing:border-box;display:grid;place-items:center;min-width:0;
      height:28px;margin:0;padding:0 15px;border:0;border-radius:999px;background:transparent;
      color:#fff;font:600 13px/1 ${uiFont};white-space:nowrap;cursor:pointer;}
    [data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group > .tab.active {background:transparent;color:#494949;}
    [data-hl-layout] .tab-group > .tab:focus-visible {outline:2px solid white;outline-offset:-2px;}
    @media(max-width:680px) {[data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group > .tab {padding:0 8px;}}
    /* 纵向窗口的标签位于封面下方。菜单从歌名右侧向下展开。 */
    [data-hl-layout="portrait"] [class^="TrackDisplayContainer_"] > .tab-group {top:0;}
    [data-hl-layout="portrait"] .hl-actions section {top:calc(100% + 6px);bottom:auto;}
    [data-hl-player="portrait"] .page-footer {pointer-events:none;}
    [data-hl-player="portrait"] .page-footer :is(button,.slider-vinyl,.hl-volume) {pointer-events:auto;}
    @media(prefers-reduced-motion:reduce) {
      [data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group,
      [data-hl-layout] [class^="TrackDisplayContainer_"] > .tab-group::after}

    /* ============ 右栏视图 ============ */
    /* data-hl-view：lyrics 显示歌词，queue 在右栏显示播放列表，none 时左栏整体滑到中央。 */
    /* 歌词与队列不重叠：先淡出旧视图 0.18 秒，新视图再淡入。歌词显示时延迟 0.16 秒。 */
    [data-hl-layout] [class^="TrackDisplayContainer_"] {transition:opacity .3s ease .16s,visibility 0s .16s;}
    [data-hl-view]:not([data-hl-view="lyrics"]) [data-hl-layout] [class^="TrackDisplayContainer_"] {transition:opacity .18s ease,visibility 0s .18s;}
    [data-hl-view]:not([data-hl-view="lyrics"]) [data-hl-layout] [class^="TrackDisplayContainer_"] {opacity:0;visibility:hidden;}
    /* 左栏中心在 25vw，平移 25vw 后到窗口中线。只在页面根节点过渡一个已注册变量，
       封面、歌名、按钮与页脚读取同一个插值，逐帧同步。页脚自带的 transition 不再参与。 */
    [class^="VinylPageContainer_"][data-hl-player="wide"] {transition:--hl-shift .62s cubic-bezier(.32,.72,0,1);}
    [class^="VinylPageContainer_"][data-hl-player="wide"][data-hl-view="none"] {--hl-shift:25vw;}
    ${windows ? `
    [data-hl-player="wide"] {--hl-win-offset:0px;--hl-win-slide:left .62s cubic-bezier(.32,.72,0,1);}
    [data-hl-player="wide"][data-hl-view="none"] {--hl-win-offset:25vw;}
    [data-hl-player="wide"] [data-hl-layout] > .hl-artwork {
      position:relative;left:var(--hl-win-offset);transition:var(--hl-win-slide);}
    [data-hl-player="wide"] [data-hl-layout] > .display > [class^="TrackTitleContainer_"] {
      left:calc(var(--hl-left) + var(--hl-win-offset));transition:var(--hl-win-slide);}
    [class^="VinylPageContainer_"][data-hl-player="wide"] .page-footer {
      left:calc(var(--hl-footer-left) + var(--hl-win-offset))!important;
      transition:var(--hl-win-slide),var(--hl-win-pane-transition,transform 0s)!important;}
    @media(prefers-reduced-motion:reduce) {[data-hl-player="wide"] {--hl-win-slide:left 0s;}}
    ` : `
    [data-hl-player="wide"] [data-hl-layout] > .hl-artwork,
    [data-hl-player="wide"] [data-hl-layout] > .display > [class^="TrackTitleContainer_"],
    [data-hl-player="wide"] .page-footer {translate:var(--hl-shift) 0;}`}

    /* ============ 右栏播放列表 ============ */
    /* 网易云侧栏改放到右栏：透明底、淡入上移，遮罩不拦截点击。几何由 refreshViews 写入 body。
       队列内容挂载后才定位侧栏。队列打开期间的空壳整体隐藏：
       透明底仍会绘制宿主的 160px 背景模糊和阴影，约 100 毫秒的毛玻璃会从右侧滑入。 */
    /* 已嵌入的队列不露出时不拦截点击，也不回落成网易云原样侧栏。滑向评论区时淡出，滚回淡入。
       播放页收起时嵌入几何已撤，立即藏起。 */
    ${queueHost} {transition:opacity .16s ease;}
    .cmd-sidesheet[data-hl-queue-held] {opacity:0!important;visibility:hidden!important;transition:opacity .16s ease,visibility 0s .16s!important;}
    .cmd-sidesheet[data-hl-queue-held="close"] {transition:none!important;}
    .cmd-sidesheet[data-hl-queue-held],.cmd-sidesheet[data-hl-queue-held] * {pointer-events:none!important;}
    @media(prefers-reduced-motion:reduce) {${queueHost},.cmd-sidesheet[data-hl-queue-held] {transition:none!important;}}
    ${queueScope} .cmd-sidesheet-right[data-hl-queue-shell] > .cmd-sidesheet-inner {
      visibility:hidden!important;}
    ${queueSheet} .cmd-sidesheet-mask {
      background:transparent!important;pointer-events:none!important;}
    ${queueSheet} .cmd-sidesheet-inner {
      left:var(--hl-queue-left)!important;top:var(--hl-queue-top)!important;right:auto!important;bottom:auto!important;
      width:var(--hl-queue-width)!important;height:var(--hl-queue-height)!important;transform:none!important;
      background:transparent!important;box-shadow:none!important;border-radius:18px!important;
      -webkit-backdrop-filter:none!important;backdrop-filter:none!important;
      animation:hl-queue-in .4s cubic-bezier(.32,.72,0,1) .16s both!important;}
    /* 选择器与淡入规则同级，否则淡入动画一直生效，关闭时侧栏突然消失。 */
    ${queueSheet} .cmd-sidesheet-inner[class*="content_hide"] {
      animation:hl-queue-out .18s ease-in both!important;}
    /* 原侧栏自带 160px 背景模糊，留下硬边矩形。去掉后列表直接叠在网格渐变上，上下缘渐隐。 */
    ${queueScope} #page_pc_playlist [data-testid="tid_playlistcontent_scroll"] {
      -webkit-mask-image:linear-gradient(to bottom,transparent,#000 16px,#000 calc(100% - 40px),transparent);}
    ${queueScope} #page_pc_playlist {background:transparent!important;
      --colorBlack1:#fff;--colorBlack2:#ffffffe6;--colorBlack3:#fffc;--colorBlack4:#ffffffb3;--colorBlack5:#fff9;
      --colorBlack6:#ffffff80;--colorBlack7:#fff6;--colorBlack8:#ffffff4d;--colorBlack9:#ffffff40;
      --colorBlack10:#ffffff1a;--colorBlack11:#ffffff0f;--colorBlack12:#ffffff08;}
    /* 排版参照 Apple Music 队列：粗体分节标题，右侧红色「清空」；行内只留封面、歌名、歌手。
       去掉音质与 VIP 标签、时长和标题旁的图标。行高由网易云的虚拟列表固定为 64px，只调整行内。 */
    ${queueScope} #page_pc_playlist [class^="HeaderWrapper_"] {padding:0 8px!important;height:52px!important;align-items:center;}
    ${queueScope} #page_pc_playlist [class^="HeaderWrapper_"] .left {
      font:700 15px/1.2 ${uiFont}!important;color:#fff!important;display:flex;align-items:baseline;gap:6px;padding:0!important;}
    ${queueScope} #page_pc_playlist [data-testid="tid_playlist_count"] {position:static!important;transform:none!important;
      font:500 12px/1 ${uiFont}!important;color:#ffffff73!important;}
    ${queueScope} #page_pc_playlist [class^="HeaderWrapper_"] .right {gap:14px;}
    ${queueScope} #page_pc_playlist [class^="HeaderWrapper_"] .right button {display:none!important;}
    ${queueScope} #page_pc_playlist [class^="HeaderWrapper_"] .right [class*="ActionText_"] {
      font:500 13px/1 ${uiFont}!important;color:#ffffff8c!important;margin:0!important;cursor:pointer;}
    ${queueScope} #page_pc_playlist [class^="HeaderWrapper_"] .right [data-testid="tid_playlist_clear_btn"] [class*="ActionText_"] {color:#fa2d48!important;}
    ${queueScope} #page_pc_playlist [class^="HeaderWrapper_"] .right .icon:hover [class*="ActionText_"] {filter:brightness(1.25);}
    ${queueScope} #page_pc_playlist :is(.tag,.playing-list-item-duration,.title-flex-wrapper > :not(h4),.alias) {display:none!important;}
    /* 悬停时只在封面上显示播放图标：去掉整行高亮与行尾的操作键。 */
    ${queueScope} #page_pc_playlist [data-testid="tid_table_viewer_row"],
    ${queueScope} #page_pc_playlist [data-testid="tid_table_viewer_row"] * {background-color:transparent!important;}
    ${queueScope} #page_pc_playlist .cmd-metacard-extra {display:none!important;}
    ${queueScope} #page_pc_playlist .cover {width:42px!important;height:42px!important;margin:3px 0;border-radius:5px;overflow:hidden;
      box-shadow:0 1px 3px #0003;}
    ${queueScope} #page_pc_playlist .cover img {width:100%!important;height:100%!important;border-radius:5px!important;}
    ${queueScope} #page_pc_playlist h4.title {font:600 13px/1.35 ${uiFont}!important;color:#fff!important;}
    ${queueScope} #page_pc_playlist .sub-title, ${queueScope} #page_pc_playlist .artists,
    ${queueScope} #page_pc_playlist .artists a {font:400 12px/1.35 ${uiFont}!important;color:#ffffff8c!important;}
    ${queueScope} #page_pc_playlist .title-content-container {width:auto!important;flex:1;min-width:0;}
    @keyframes hl-queue-in {from {opacity:0;${windows ? "transform:translateY(10px)" : "translate:0 10px"};} to {opacity:1;${windows ? "transform:translateY(0)" : "translate:0 0"};}}
    @keyframes hl-queue-out {from {opacity:1;} to {opacity:0;}}
    ${transportFallback}
    ${radiusCss || ''}
  `;
}
