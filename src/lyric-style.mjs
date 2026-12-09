/**
 * [INPUT]: lyric-motion.mjs 标记舞台、歌词行与逐词绘制状态。
 * [OUTPUT]: lyricStyle 返回定制歌词舞台与逐词填色的样式。舞台挂载后隐藏原生歌词与网易云的「求翻译」提示。
 *           暂无歌词、纯音乐与不能滚动的歌词沿用舞台字体与字号，隐藏网易云的歌词工具条、提示与求歌词键。
 *           逐字字形单独合成。抬升只有约 0.06em，按整像素取整会跳步。
 *           --hl-size 乘以 playback.mjs 写入的 --hl-lyric-scale，自适应字号的上下限一并缩放。
 *           --hl-defocus 注册为长度，在行上算成绝对值再继承。原句与较小的译文按同一半径模糊。
 * [POS]: 方向和动效偏好只影响对应样式。后备填色保留 Chromium 116 的裁剪前缀。
 *           Windows CEF 使用舞台属性替代 :has，并从设置读取歌词字体。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function lyricStyle(windows = false) {
  // 定制舞台已有歌词时才接管。Windows CEF 91 不支持 :has，改认 lyric-motion.mjs 写入的属性。
  const staged = windows ? '.area.lyric-mode[data-hl-lyric-stage]' : '.area.lyric-mode:has(> .hl-stage > .hl-lines > .hl-line)';
  const lyricFont = windows ? 'var(--hl-lyrics-font, system-ui, "Microsoft YaHei", sans-serif)' : 'system-ui,"PingFang SC",sans-serif';
  return `
    [data-hl-layout] {--hl-size:calc(clamp(18px,min(5.12vh,9.2vw),72px) * var(--hl-lyric-scale,1));}
    [data-hl-layout] [class^="TrackDisplayContainer_"] {
      position:relative;display:grid;min-height:0;--hl-tab-gap:clamp(4px,1.2vh,12px);grid-template-columns:minmax(0,1fr) auto;
      grid-template-rows:auto minmax(0,1fr);align-items:center;row-gap:var(--hl-tab-gap);}
    [data-hl-layout] [class^="TrackDisplayContainer_"] > .area {
      grid-column:1/-1;grid-row:2;width:100%;height:100%;min-height:0;box-sizing:border-box;}
    [data-hl-layout] .hl-layout-select {grid-column:2;grid-row:1;justify-self:end;max-width:100%;}
    [data-hl-layout="portrait"] [class^="TrackDisplayContainer_"] {row-gap:2px;}
    [dir="rtl"] {--hl-fallback-angle:270deg;}
    [dir="ltr"] {--hl-fallback-angle:90deg;}
    [data-hl-layout] .hl-words {position:relative;display:block;pointer-events:none;color:#ffffff59;}
    [data-hl-layout] .hl-words > [data-fill="lit"] {color:white;}
    [data-hl-layout] .hl-phrase[data-fill="partial"]:not([data-drawn]) {
      color:transparent;background-image:linear-gradient(var(--hl-fallback-angle,90deg),white var(--hl-front),#ffffff59 var(--hl-front));-webkit-background-clip:text;background-clip:text;}
    [data-hl-layout] .hl-word[data-fill="partial"]:not([data-drawn]) {background:linear-gradient(var(--hl-fallback-angle,90deg),white var(--lit),transparent var(--lit));-webkit-background-clip:text;background-clip:text;}
    [data-hl-layout] .hl-words > [data-drawn] {color:transparent;}
    /* 字形抬升只有约 0.06em。不单独合成时位移按整像素取整，一次抬升只走几步，看起来像低帧率。 */
    .hl-ink {position:absolute;display:block;white-space:pre;pointer-events:none;will-change:transform;}
    :not([data-drawn]) > .hl-ink {display:none;}
    .hl-ink::before {content:attr(data-ink);display:block;color:#ffffff59;
      text-shadow:0 0 var(--hl-halo,0em) rgb(255 255 255 / var(--hl-glow,0));}
    [data-fill="lit"] > .hl-ink::before {color:white;}
    [data-fill="partial"] > .hl-ink::before {color:transparent;background-image:linear-gradient(90deg,white calc(var(--hl-front) - var(--hl-feather)),
      #ffffffe6 calc(var(--hl-front) - var(--hl-feather)/2),#ffffff73 calc(var(--hl-front) + var(--hl-feather)/2),
      #ffffff59 calc(var(--hl-front) + var(--hl-feather)));background-size:var(--hl-run-width) 100%;
      background-position:var(--hl-ink-offset) 0;background-repeat:no-repeat;-webkit-background-clip:text;background-clip:text;}
    ${windows ? `
    /* GPU-composited solid-glyph sweep on Windows: animate opacity on promoted .hl-ink layers
       instead of re-rasterizing glyph color every frame. Completed frame pixels stay identical. */
    .hl-ink { will-change:transform,opacity; contain:layout style; }
    .hl-ink::before { color:white; text-shadow:none; }
    .hl-ink[data-glow]::before { text-shadow:0 0 var(--hl-halo,0em) rgb(255 255 255 / var(--hl-glow,0)); }
    [data-fill="dim"] > .hl-ink { opacity:.35; }
    [data-fill="lit"] > .hl-ink { opacity:1; }
    [data-fill="partial"] > .hl-ink::before { background:none; color:white; }
    [data-hl-layout] .hl-words > [data-fill="partial"]:not([data-drawn]) {
      background:none; color:rgba(255,255,255,var(--hl-ink-alpha,.35));
    }
    .hl-stage .hl-line { contain:layout style; }
    .hl-stage .hl-line:not(.hl-offscreen) { will-change:transform; }
    ` : ''}
    ${windows ? '[data-hl-layout] > .display' : '[data-hl-layout] > .display:has(.hl-stage)'} {overflow:visible;}
    @property --hl-line-end {syntax:'<length>';inherits:true;initial-value:0px;}
    @property --hl-defocus {syntax:'<length>';inherits:true;initial-value:0px;}
    .hl-stage {--hl-line-end:clamp(14px,2.8vh,24px);--hl-bleed:calc(var(--hl-size)*.5);position:absolute;inset:0;inset-inline:calc(0px - var(--hl-bleed));overflow:hidden;color:white;font-size:var(--hl-size);
      --hl-fade-top:clamp(12px,calc(28vh - 108px),150px);
      -webkit-mask-image:linear-gradient(to bottom,transparent,rgba(0,0,0,.03) calc(var(--hl-fade-top)*.15),
        rgba(0,0,0,.16) calc(var(--hl-fade-top)*.32),rgba(0,0,0,.54) calc(var(--hl-fade-top)*.55),
        rgba(0,0,0,.9) calc(var(--hl-fade-top)*.8),black var(--hl-fade-top) 68%,rgba(0,0,0,.9) 74%,
        rgba(0,0,0,.54) 82%,rgba(0,0,0,.16) 90%,rgba(0,0,0,.03) 95%,transparent 98% 100%);}
    [data-hl-layout="wide"] .hl-stage {top:calc(-104px - var(--hl-tab-gap));bottom:-2vh;}
    [data-hl-layout="portrait"] .hl-stage {top:calc(-28px - 3vh);bottom:-2vh;--hl-fade-top:clamp(24px,7vh,60px);}
    [data-hl-layout] ${windows ? '.area.lyric-mode[data-hl-lyric-stage]' : '.area.lyric-mode:has(.hl-stage)'} {position:relative;}
    /* 歌曲缺翻译或不能滚动时，网易云用 LyricContribuleTipContainer 包住原生歌词，并在上方插入「求翻译」提示。
       原生容器因此不再是 .area 的直接子元素。按后代匹配，提示整体移出排版。 */
    ${staged} :is([class^="LyricDisplayInnerContainer_"],[class^="ScrollableLyricDisplayContainer_"]) {
      content-visibility:hidden;visibility:hidden;}
    ${staged} ul.lyric {visibility:hidden;}
    ${staged} [class^="LyricContribuleTipContainer_"] > .tip {display:none;}
    ${windows ? '.area:not([data-hl-lyric-stage]) > .hl-stage' : '.hl-stage:has(> .hl-lines:empty)'} {display:none;}
    /* ============ 无舞台的歌词页 ============ */
    /* 暂无歌词、纯音乐和不能滚动的歌词没有逐词时标，定制舞台不接管，由网易云原生组件显示。
       这些组件改用舞台的字体、字重与字号。网易云的歌词工具条、求滚动或求翻译提示与求歌词键不显示。
       歌词加载失败时的「刷新」键保留。 */
    [data-hl-layout] :is([data-testid="tid_lyricoperator_wrap"],[class^="LyricContribuleTipContainer_"] > .tip,
      [class^="NoLyricContainer_"] :is(.op-bar,.actions)) {display:none!important;}
    ${windows ? '[data-hl-layout] .lyric-operator {display:none!important;}' : ''}
    [data-hl-layout] [class^="NoLyricContainer_"] .content {justify-content:flex-start;padding-inline:12px;
      color:white;font:700 var(--hl-size)/1.21 ${lyricFont};text-align:start;}
    [data-hl-layout] [class^="NoLyricContainer_"] .content .no-lyric {color:inherit;}
    /* 网易云在「暂 无 歌 词」的字间插入空格。负词距抵消空格宽度。 */
    [data-hl-layout] [class^="NoLyricContainer_"] .no-lyric > span {word-spacing:-.3em;}
    [data-hl-layout] [class^="LyricDisplayInnerContainer_"] .lyric .line {
      margin:0 0 .62em;padding-inline:8px;font:700 var(--hl-size)/1.21 ${lyricFont}!important;color:#ffffff94;text-align:start;}
    .hl-lines {position:relative;display:flow-root;}
    .hl-stage .hl-line {display:block;position:relative;width:100%;margin:0 0 .62em;padding:4px calc(8px + var(--hl-bleed));border:0;border-radius:10px;background:transparent;
      text-align:start;font:700 var(--hl-size)/1.21 ${lyricFont}!important;letter-spacing:normal;
      white-space:normal;color:white;cursor:pointer;transition:background-color .18s,transform var(--hl-follow,.52s cubic-bezier(.22,.76,.24,1)),opacity .4s;}
    .hl-stage[data-advance] {--hl-follow:.8s cubic-bezier(.18,.24,.07,1.14);}
    @supports (transition-timing-function:linear(0,1)) {.hl-stage[data-advance] {--hl-follow:.8s linear(0,.048 4.17%,.157 8.33%,.293 12.5%,.422 16.67%,.605 20.83%,.708 25%,.789 29.17%,.857 33.33%,.925 41.67%,.98 50%,1 58.33%,1.007 64% 82%,1 100%);}}
    .hl-stage .hl-line.hl-offscreen {visibility:hidden;}
    /* 缩放期间冻结舞台向下继承的尺寸。行内不再引用视口单位，Blink 跳过整组歌词的样式重算。 */
    .hl-stage[data-live-resize] {--hl-size:var(--hl-wrap-font);--hl-line-end:var(--hl-wrap-end);}
    .hl-stage[data-live-resize] .hl-line {
      width:var(--hl-wrap-width);font-size:var(--hl-wrap-font)!important;--hl-bleed:calc(var(--hl-wrap-font)*.5);}
    .hl-stage[data-live-resize] .hl-line.hl-offscreen {content-visibility:hidden;${windows ? 'contain-intrinsic-size:var(--hl-wrap-width) 1.21em' : 'contain-intrinsic-block-size:1.21em'};}
    .hl-stage .hl-line::before {content:"";position:absolute;inset:-5px var(--hl-hover-right,var(--hl-bleed)) -5px var(--hl-hover-left,var(--hl-bleed));background:rgba(255,255,255,.12);
      border-radius:14px;opacity:0;pointer-events:none;transition:opacity .18s ease-out;}
    .hl-stage .hl-line:is(:hover,:focus-visible) {opacity:1!important;}
    .hl-stage .hl-line:is(:hover,:focus-visible)::before {opacity:1;}
    .hl-stage .hl-line p {transition:filter .28s ease,opacity .18s ease;}
    .hl-stage .hl-line[aria-current="false"] p {opacity:.58;filter:blur(var(--hl-defocus,0px));}
    .hl-stage[data-browsing] .hl-line[aria-current="false"] p {filter:none;opacity:1;}
    @media(hover:hover){.hl-stage:hover .hl-line[aria-current="false"] p {filter:none;opacity:1;}}
    .hl-stage .hl-line[aria-current="false"]:is(:hover,:focus-visible) p {filter:none;opacity:.5;}
    .hl-stage[data-browsing] .hl-line,.hl-stage[data-snap] .hl-line {
      transition-property:background-color,filter,opacity;transition-delay:0s!important;
    }
    .hl-stage[data-seek-motion] .hl-line {transition-property:opacity;transition-delay:0s!important;}
    .hl-stage[data-snap] .hl-line:not(:hover) p {transition:none;}
    .hl-line[aria-current="true"] > p:first-child:not(.hl-singing) {color:rgb(255 255 255 / calc(.35 + .65*var(--hl-entry,1)));transform:translateY(calc(-.063em*var(--hl-entry,0)));}
    [data-hl-layout="wide"] .hl-stage .hl-line {padding-right:calc(var(--hl-line-end) + var(--hl-bleed));}
    [data-hl-layout="portrait"] .hl-stage .hl-line {padding-inline-start:var(--hl-bleed);}
    .hl-line p {position:relative;margin:0;font:inherit;overflow-wrap:break-word;}
    .hl-line p+p {font-size:.62em;margin-top:.25em;opacity:.7;}
    @media(prefers-reduced-motion:reduce){.hl-stage .hl-line,.hl-stage .hl-line p{transition:none!important;}}
    @media(prefers-reduced-motion:reduce){[data-hl-layout]::before{animation:none;}[data-hl-layout] .lyric li.line{transition:none;}}
  `;
}
