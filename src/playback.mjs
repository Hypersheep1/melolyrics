/**
 * [INPUT]: host.mjs 提供宿主适配表。playback-style.mjs 提供 CSS。封面工厂同步图片与动画。队列工厂开关原生播放列表并写入右栏几何。网易云播放详情提供封面、分页位移、原生喜欢按钮与队列按钮。播放器提供歌词状态、译文、翻译设置、音量与播放状态。
 * [OUTPUT]: 菜单连接就绪时重置未完成的请求。 导出 installPlayback。封面响应切歌和暂停。播放栏随歌曲页的当前分页层移动，星标和音量与网易云同步。巡检回读宿主音量并补回缺失的模式按钮。
 *           窗口按钮对齐 macOS 位置并使用本机系统位图。右下翻译键读写网易云歌词翻译设置。视图键以 playback-queue.mjs 的请求状态为准，切换歌词、队列与居中封面。纯音乐、暂无歌词与只有署名时停用歌词键并居中封面，不改写歌词偏好。
 *           左栏平移由页面根节点的 --hl-shift 驱动。进度条跟随原生输入并向歌词提供平滑时钟。卸下时仅保留轨道外观。
 *           原版恢复宿主标签属性与队列按钮位移。顶部沿用网易云标签。网页绘制玻璃与选中条，系统菜单按请求返回。顶部标签在指针靠近时显示。
 *           歌曲页场景（data-hl-scene）或是否占满窗口（data-hl-covered）变化时立即重算队列嵌入。
 *           定制播放页每次宿主闲置隐藏只请求恢复一次。同一 store 的订阅共用此上限。
 *           「更多」菜单提供歌词字号五档，写入 --hl-lyric-scale 与 hl-lyric-size，并派发 hl-lyric-font-change 通知歌词重排。
 * [POS]: page-source.mjs 装配进页面源码，attach-player 注入。再次接管时仅更新相同控件结构的样式。
 *           Windows 按钮图标随原生播放状态更新，并为 .middle 子控件标记后备角色以兼容旧版或缺少 data-testid 的页脚结构。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { createHostAdapter } from './host.mjs';
import { createPlaybackArtwork } from './playback-artwork.mjs';
import { createPlaybackQueue } from './playback-queue.mjs';

export function installPlayback(css, host = createHostAdapter(), createArtwork = createPlaybackArtwork, createQueue = createPlaybackQueue) {
  if (location.protocol !== 'orpheus:') return;
  if (!document.head || !document.body) {
    document.addEventListener('DOMContentLoaded', () => installPlayback(css, host, createArtwork, createQueue), { once: true });
    return;
  }
  const controlsVersion = '5';
  const existingStyle = document.getElementById('hl-playback-style');
  if (existingStyle) {
    if (existingStyle.dataset.controlsVersion === controlsVersion && existingStyle.textContent !== css) existingStyle.textContent = css;
    return;
  }
  const layoutSelector = host.layout;
  const style = document.createElement('style');
  style.id = 'hl-playback-style';
  style.dataset.controlsVersion = controlsVersion;
  style.textContent = css;
  document.head.append(style);
  const mounts = new Map();
  const playlist = createQueue(host, () => { for (const item of mounts.values()) refreshViews(item); });
  const restoringBars = new WeakSet();
  const wideWindow=matchMedia('(min-aspect-ratio:33/25)');
  let preferred;
  try { preferred = localStorage.getItem('hl-playback-layout'); } catch {}
  if (!['wide','portrait','original'].includes(preferred)) preferred = 'auto';
  // 歌词字号只缩放 --hl-size，自适应的上下限随之等比缩放。
  const lyricSizes=[['更小','smaller',.7],['小','small',.85],['标准','default',1],['大','large',1.15],['特大','huge',1.3]];
  let lyricSize;
  try { lyricSize = localStorage.getItem('hl-lyric-size'); } catch {}
  if (!lyricSizes.some(([,value])=>value===lyricSize)) lyricSize = 'default';
  const lyricScale = () => String(lyricSizes.find(([,value])=>value===lyricSize)[2]);
  let lyricsShown = true;
  try { lyricsShown = localStorage.getItem('hl-lyrics') !== 'off'; } catch {}

  function sync(layout, select) {
    const state=mounts.get(layout),page=state.page;
    select.value = preferred;
    if (preferred === 'original') {
      delete layout.dataset.hlLayout;
      page.removeAttribute('data-hl-player');
      page.removeAttribute('data-hl-view');
      playlist.restoreAnchor(state);
      state.tabTracker?.dispose();state.tabTracker=null;
      state.pageMotion?.dispose();state.pageMotion=null;
      state.railKeeper?.dispose();state.railKeeper=null;
      state.reveal.clear();
      state.artwork.clear();
      return;
    }
    const mode = preferred === 'auto' ? (wideWindow.matches ? 'wide' : 'portrait') : preferred;
    if (layout.dataset.hlLayout !== mode) layout.dataset.hlLayout = mode;
    if (page && page.dataset.hlPlayer!==mode) page.dataset.hlPlayer=mode;
    state.artwork.sync();
  }
  function mountVolume(footer,store) {
    const group=document.createElement('div');
    group.className='hl-volume';
    group.setAttribute('role','group');
    group.setAttribute('aria-label','播放器音量');
    const mute=document.createElement('button'),maximum=document.createElement('button');
    mute.type=maximum.type='button';
    const slider=document.createElement('input');
    slider.type='range';
    slider.min='0'; slider.max='100'; slider.step='1';
    slider.setAttribute('aria-label','播放音量');
    maximum.title='最大音量';
    maximum.setAttribute('aria-label',maximum.title);
    function display(percent) {
      slider.value=String(percent);
      slider.style.setProperty('--hl-volume',percent+'%');
      slider.setAttribute('aria-valuetext',percent+'%');
      mute.title=percent===0?'取消静音':'静音';
      mute.setAttribute('aria-label',mute.title);
      mute.setAttribute('aria-pressed',String(percent===0));
    }
    function set(percent) {
      display(percent);
      store.dispatch({type:host.volume,payload:{volume:percent/100}});
    }
    mute.onclick=()=>store.dispatch({type:host.mute});
    maximum.onclick=()=>set(100);
    slider.oninput=()=>set(slider.valueAsNumber);
    slider.onkeydown=e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key)) e.stopPropagation();};
    group.append(mute,slider,maximum);
    footer.append(group);
    function refresh(value) {
      if(!Number.isFinite(value) || slider.matches(':active')) return;
      const percent=Math.round(value*100);
      if(slider.valueAsNumber!==percent || slider.getAttribute('aria-valuetext')!==percent+'%') display(percent);
    }
    const finishDrag=()=>requestAnimationFrame(()=>refresh(store.getState().playing.playingVolume));
    slider.addEventListener('pointerup',finishDrag);
    slider.addEventListener('pointercancel',finishDrag);
    return {group,refresh};
  }
  function followSongPage(layout,footer,onCover) {
    const pane=layout.parentElement;
    const page=footer.closest(host.page);
    // 网易云的分页层高为一个视口。百分比必须按分页层的高度解释。
    const inViewport=value=>value.replace(/(translateY\([-+.\d]+)%\)/gi,'$1vh)');
    let source,copy,previousScroll=false,lastTab;
    function align() {
      footer.style.setProperty('--hl-page-transform',inViewport(pane.style.transform || 'none'));
      footer.style.setProperty('--hl-page-transition',pane.style.transition || 'none');
      if(host.windows) footer.style.setProperty('--hl-win-pane-transition',
        pane.style.transitionDuration && pane.style.transitionProperty !== 'none'
          ? 'transform '+pane.style.transitionDuration.split(',')[0]+' '+((pane.style.transitionTimingFunction || 'ease').split(',')[0]) : 'transform 0s');
    }
    function syncAnimation() {
      // 轻滚和回弹写入内联样式。跨页时网易云另开合成动画，共用它的时间轴与起点。
      const active=pane.getAnimations().find(a=>!(a instanceof CSSTransition) &&
        a.effect?.getKeyframes().some(frame=>frame.transform));
      if(active===source) return;
      copy?.cancel();copy=null;source=active;
      if(!active) return;
      const frames=active.effect.getKeyframes().map(f=>({
        ...(f.transform ? {transform:inViewport(f.transform)} : {}),offset:f.computedOffset,easing:f.easing
      }));
      copy=new Animation(new KeyframeEffect(footer,frames,active.effect.getTiming()),active.timeline);
      copy.playbackRate=active.playbackRate;
      copy.play();
      const alignStart=()=>{if(source===active && active.startTime!==null) copy.startTime=active.startTime;};
      if(active.startTime!==null) alignStart(); else active.ready.then(alignStart,()=>{});
    }
    const motion=new MutationObserver(()=>{align();syncAnimation();});
    motion.observe(pane,{attributes:true,attributeFilter:['style']});
    align();syncAnimation();
    const visibility=new IntersectionObserver(([entry])=>{
      const shown=entry.intersectionRect.height;
      footer.toggleAttribute('data-hl-offstage',shown<1);
      const covered=shown>0 && shown>=entry.boundingClientRect.height-.5;
      // 队列能否嵌入取决于歌曲页是否占满窗口。滚到评论区或收起时立即重算。
      if(page.hasAttribute('data-hl-covered')!==covered) {page.toggleAttribute('data-hl-covered',covered);onCover();}
    },{root:page,threshold:[0,.001,.999,1]});
    visibility.observe(layout);
    return {pane,
      refresh(scene) {
        if(!scene) return;
        if(scene.wheeling || previousScroll || lastTab!==scene.classicModeTab) syncAnimation();
        previousScroll=scene.wheeling;lastTab=scene.classicModeTab;
      },
      dispose() {
        motion.disconnect();visibility.disconnect();source=null;copy?.cancel();
        footer.style.removeProperty('--hl-page-transform');
        footer.style.removeProperty('--hl-page-transition');
        footer.style.removeProperty('--hl-win-pane-transition');
        footer.removeAttribute('data-hl-offstage');
        page.removeAttribute('data-hl-covered');
      }
    };
  }
  // 原生 range 按时长的 1/1000 取整。两次采样之间由合成动画平移已播放区域。
  function followProgress(rail, range, fill, state) {
    let animation, last, canAnimate=typeof fill.animate==='function';
    function shownTime() {
      const fraction=animation.effect.getComputedTiming().progress ?? 0;
      return last.start+(last.end-last.start)*fraction;
    }
    function playhead(id) {
      return last && last.id===id && last.time===range.valueAsNumber ? shownTime() : range.valueAsNumber;
    }
    function stop() { animation?.cancel(); animation=last=null; }
    function refresh() {
      const playing=state.store?.getState().playing;
      const time=range.valueAsNumber, total=Number(range.max), speed=Number(playing?.playingSpeed)||1;
      if(!canAnimate || preferred==='original' || playing?.playingState!==2 || playing.isLoadingFirst || playing.restoreResource || !(total>0) ||
        !Number.isFinite(time) || rail.classList.contains('dragging') || rail.style.getPropertyValue('--hl-seek-progress')) {
        stop(); return;
      }
      const id=playing.resourceTrackId, step=Number(range.step)||total/1000;
      if(last && last.id===id && last.total===total && last.time===time && last.speed===speed) return;
      const horizon=Math.max(speed,step)*1.5, end=Math.min(total,time+horizon);
      let start=time;
      if(last && last.id===id && last.total===total && time>=last.time) {
        const shown=shownTime();
        // 正常采样沿用屏上位置；定位或换歌直接落在新的原生读数。
        if(Math.abs(shown-time)<=step+speed*.25) start=shown;
      }
      stop();
      if(end<=start) return;
      const translate=t=>'translateX('+((t/total-1)*100)+'%)';
      try {
        animation=fill.animate([{transform:translate(start)},{transform:translate(end)}],{
          id:'hl-playback-progress',pseudoElement:'::before',duration:(end-time)*1000/speed,fill:'both'
        });
        last={id,total,time,speed,start,end};
      } catch {
        // 当前渲染器不支持伪元素动画时，CSS 仍显示原生取样进度。
        canAnimate=false;
      }
    }
    const samples=new MutationObserver(refresh);
    samples.observe(rail,{attributes:true,attributeFilter:['class','style']});
    samples.observe(range,{attributes:true,attributeFilter:['value','max','step']});
    range.addEventListener('input',stop);
    range.__hlPlayhead=playhead;
    refresh();
    return {range,fill,refresh,dispose(){
      samples.disconnect();range.removeEventListener('input',stop);stop();
      if(range.__hlPlayhead===playhead) delete range.__hlPlayhead;
    }};
  }
  // ============ 进度条留影 ============
  // 收起与展开播放页时，网易云卸下进度条，直到展开动画结束后约 0.3 秒才重建。
  // 卸下期间在原位放一份静止副本，真条回来后移除。副本不含 range 输入，歌词时钟读不到冻结的进度。
  function keepRail(footer,state) {
    let wrapper,lastRail,copy,progress;
    function check() {
      const rail=footer.querySelector(host.rail);
      const range=rail?.querySelector('input[type="range"]'),fill=rail?.querySelector('.track');
      if(progress?.range!==range || progress?.fill!==fill) {
        progress?.dispose();
        progress=range && fill ? followProgress(rail,range,fill,state) : null;
      }
      if(rail) {
        lastRail=rail;wrapper=rail.parentElement;
        copy?.remove();copy=null;
        return;
      }
      const stack=footer.querySelector('.vinyl-page-bar-wrapper')?.parentElement;
      if(!lastRail || copy?.isConnected || !stack) return;
      const ghost=lastRail.cloneNode(false);
      ghost.removeAttribute('id');ghost.setAttribute('data-hl-ghost','');
      ghost.append(Object.assign(document.createElement('div'),{className:'track'}));
      // 只留下滑轨的外观，避免复制网易云的输入框和播放事件节点。
      copy=wrapper.isConnected ? ghost : wrapper.cloneNode(false);
      copy.inert=true;
      copy.style.pointerEvents='none';
      copy.setAttribute('aria-hidden','true');
      if(copy!==ghost) {copy.removeAttribute('id');copy.append(ghost);}
      (wrapper.isConnected ? wrapper : stack).prepend(copy);
    }
    const observer=new MutationObserver(check);
    observer.observe(footer,{childList:true,subtree:true});
    check();
    return {refresh(){progress?.refresh();},dispose(){observer.disconnect();progress?.dispose();copy?.remove();}};
  }
  function syncFavorite(state) {
    const button=state.favorite,native=state.likeButton;
    if(!button) return;
    const liked=Boolean(native?.querySelector('.likenumber-red,[aria-label="like_red"],[title^="取消喜欢"]'));
    button.disabled=!native || native.disabled || native.getAttribute('aria-disabled')==='true';
    button.title=liked?'从我喜欢的音乐中移除':'添加到我喜欢的音乐';
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-pressed',String(liked));
  }
  function mountControls(layout,state) {
    const page=layout.closest(host.page);
    const middle=page?.querySelector('.page-footer .middle');
    const title=layout.querySelector('[class^="TrackTitleContainer_"]');
    if(title && state.actions?.parentNode!==title) {
      const actions=document.createElement('div');
      actions.className='hl-song-actions';
      const favorite=document.createElement('button');
      favorite.type='button';favorite.className='hl-favorite';
      favorite.onclick=()=>state.likeButton?.click();
      const details=document.createElement('details');
      details.className='hl-actions';
      const summary=document.createElement('summary');
      summary.title='更多歌曲操作';
      summary.setAttribute('aria-label',summary.title);
      const list=document.createElement('section');
      for(const [label,selector] of [['收藏到歌单','[data-testid="tid_playbar_collect_btn"]']]) {
        const action=document.createElement('button');
        action.type='button';action.textContent=label;
        action.onclick=()=>{
          details.open=false;
          const target=page.querySelector('.page-footer '+selector) ||
            (host.windows && page.querySelector('.page-footer [data-log*="btn_pc_add"],.page-footer [title="收藏到歌单"]'));
          target?.click();
        };
        list.append(action);
      }
      // 歌词布局：写入隐藏的下拉框并复用其 onchange，存储与同步只有一条路径。
      list.append(document.createElement('hr'));
      const layouts=[['自适应歌词','auto'],['横向歌词','wide'],['纵向歌词','portrait'],['网易云原版','original']].map(([label,value])=>{
        const option=document.createElement('button');
        option.type='button';option.textContent=label;option.setAttribute('role','menuitemradio');
        option.onclick=()=>{details.open=false;state.select.value=value;state.select.onchange();};
        list.append(option);
        return [option,value];
      });
      list.append(document.createElement('hr'));
      const sizeTitle=document.createElement('button');
      sizeTitle.type='button';sizeTitle.textContent='歌词字号';sizeTitle.disabled=true;
      list.append(sizeTitle);
      const sizes=lyricSizes.map(([label,value])=>{
        const option=document.createElement('button');
        option.type='button';option.textContent=label;option.setAttribute('role','menuitemradio');
        option.onclick=()=>{
          details.open=false;lyricSize=value;
          try { localStorage.setItem('hl-lyric-size',value); } catch {}
          for (const element of mounts.keys()) element.style.setProperty('--hl-lyric-scale',lyricScale());
          window.dispatchEvent(new Event('hl-lyric-font-change'));
        };
        list.append(option);
        return [option,value];
      });
      details.ontoggle=()=>{
        for(const [option,value] of layouts) option.setAttribute('aria-checked',String(preferred===value));
        for(const [option,value] of sizes) option.setAttribute('aria-checked',String(lyricSize===value));
      };
      details.onkeydown=e=>{if(e.key==='Escape'){details.open=false;summary.focus();}};
      details.onfocusout=e=>{if(!details.contains(e.relatedTarget)) details.open=false;};
      // 菜单助手就绪时使用系统菜单。
      summary.addEventListener('click',e=>{ if(openNativeMenu(details,summary,list)) e.preventDefault(); });
      details.append(summary,list);actions.append(favorite,details);title.append(actions);
      state.actions=actions;state.favorite=favorite;
      syncFavorite(state);
    }
    if(!middle || preferred==='original') return;
    if(host.windows) {
      const syncWindowsMiddle=()=>{
        const native=[...middle.children].filter(el=>!el.classList.contains('hl-mode'));
        const assigned=new Map();
        let play,prev,next,playlistBtn;
        for(const el of native) {
          const log=el.getAttribute('data-log') || '';
          const testId=el.getAttribute('data-testid') || '';
          const titleText=el.getAttribute('title') || '';
          if(!play && (el.classList.contains('play-btn') || el.id==='btn_pc_minibar_play' ||
            testId==='tid_playbar_play_btn' || el.querySelector('.cmd-icon-play,.cmd-icon-pause,[aria-label="play"],[aria-label="pause"]'))) {
            play=el;assigned.set(el,'play');
          } else if(!prev && (testId==='tid_playbar_prev_btn' || log.includes('btn_pc_previous') ||
            titleText.startsWith('上一首') || el.querySelector('.cmd-icon-pre,[aria-label="pre"],[title^="上一首"]'))) {
            prev=el;assigned.set(el,'prev');
          } else if(!next && (testId==='tid_playbar_next_btn' || log.includes('btn_pc_next') ||
            titleText.startsWith('下一首') || el.querySelector('.cmd-icon-next,[aria-label="next"],[title^="下一首"]'))) {
            next=el;assigned.set(el,'next');
          } else if(!playlistBtn && (testId==='tid_playbar_playlist_btn' || log.includes('btn_pc_minibar_playlist') ||
            el.querySelector('.cmd-icon-playlist,[aria-label="playlist"],[title="播放列表"]'))) {
            playlistBtn=el;assigned.set(el,'playlist');
          }
        }
        if(play) {
          const idx=native.indexOf(play);
          if(!prev && idx>0 && !assigned.has(native[idx-1]) && native[idx-1].tagName==='BUTTON') {
            prev=native[idx-1];assigned.set(prev,'prev');
          }
          if(!next && idx+1<native.length && !assigned.has(native[idx+1]) && native[idx+1].tagName==='BUTTON') {
            next=native[idx+1];assigned.set(next,'next');
          }
        }
        for(const el of native) {
          const role=assigned.get(el) || 'hidden';
          if(el.getAttribute('data-hl-win-role')!==role) el.setAttribute('data-hl-win-role',role);
        }
        if(play) {
          const pausing=play.matches('[aria-label="pause"]') || !!play.querySelector('[aria-label="pause"]');
          if(play.hasAttribute('data-hl-pausing')!==pausing) play.toggleAttribute('data-hl-pausing',pausing);
        }
      };
      if(state.iconMiddle!==middle) {
        state.iconObserver?.disconnect();
        state.iconMiddle=middle;
        state.iconObserver=new MutationObserver(syncWindowsMiddle);
        state.iconObserver.observe(middle,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-label','class','data-testid','data-log','title']});
      }
      syncWindowsMiddle();
    }
    const footer=middle.closest('.page-footer');
    if(state.footer!==footer || state.pageMotion?.pane!==layout.parentElement) {
      state.pageMotion?.dispose();
      state.pageMotion=followSongPage(layout,footer,()=>refreshViews(state));
    }
    if(state.footer!==footer || !state.railKeeper) {
      state.railKeeper?.dispose();
      state.railKeeper=keepRail(footer,state);
      state.footer=footer;
      state.artwork.updatePlayback(state.store?.getState().playing?.playingState);
    }
    const native=footer.querySelector(host.windows ? '[data-testid="tid_redstar_btn"],[data-log*="btn_pc_like"]' : '[data-testid="tid_redstar_btn"]');
    if(state.likeButton!==native) {
      state.likeObserver?.disconnect();
      state.likeButton=native;
      if(native) {
        state.likeObserver=new MutationObserver(()=>syncFavorite(state));
        state.likeObserver.observe(native,{subtree:true,childList:true,attributes:true,
          attributeFilter:['title','aria-label','aria-disabled','disabled','class']});
      }
      syncFavorite(state);
    }
    if(state.controls===middle) {
      const [shuffle,repeat]=state.modeButtons;
      if(shuffle.parentNode!==middle) middle.prepend(shuffle);
      if(repeat.parentNode!==middle) middle.append(repeat);
      if(state.volume.group.parentNode!==footer) footer.append(state.volume.group);
      state.volume.refresh(state.store.getState().playing.playingVolume);
      return;
    }
    state.unsubscribe?.();
    const store=host.storeOf(middle);
    if(!store?.dispatch) return;
    state.controls=middle;
    state.modeButtons?.forEach(button=>button.remove());
    state.store=store;
    state.volume?.group.remove();
    state.volume=mountVolume(footer,store);
    const shuffle=document.createElement('button'),repeat=document.createElement('button');
    shuffle.className='hl-mode';repeat.className='hl-mode hl-repeat';
    shuffle.type=repeat.type='button';
    const current=()=>store.getState().playing.playingMode;
    function choose(mode){store.dispatch({type:host.mode,payload:{playingMode:mode,HeartBeatFlage:false}});}
    shuffle.onclick=()=>choose(current()==='playRandom'?'playOrder':'playRandom');
    repeat.onclick=()=>choose(({playCycle:'playOneCycle',playOneCycle:'playOrder'})[current()]||'playCycle');
    let last,lastTips,lastPageState;
    function refresh() {
      const hidden=store.getState()['page:vinylPage']?.externalBarHidden;
      if(hidden!==true) restoringBars.delete(store);
      else if(preferred!=='original' && layout.isConnected && page.contains(layout) && page.dataset.hlPlayer && !restoringBars.has(store)) {
        restoringBars.add(store);
        store.dispatch({type:host.updateVinylPage,payload:{externalBarHidden:false}});
      }
      const snapshot=store.getState(),playing=snapshot.playing;
      syncTranslation(state,snapshot);
      if(state.views) syncLyricless(state,snapshot);
      const list=snapshot.playingList||{};
      const tips=[list.addTip,list.replaceTip,list.showRcmdMorePop].join();
      if(lastTips!==undefined && tips!==lastTips) {
        // 气泡在下一次渲染后挂载。连续数帧校正位置。
        let frames=20;
        const step=()=>{
          if(!page.dataset.hlPlayer) return;
          playlist.placeBubble(state);
          if(--frames>0) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }
      lastTips=tips;
      const scene=snapshot['page:vinylPage'];
      // 播放页开合时立即重算队列作用域，不等巡检。
      if(scene?.pageState!==lastPageState) { lastPageState=scene?.pageState; if(state.views) refreshViews(state); }
      state.pageMotion?.refresh(scene);
      const view=scene?.classicModeTab==='comment' || scene?.wheeling ? 'comment' : 'song';
      if(scene && page.dataset.hlScene!==view) {page.dataset.hlScene=view;refreshViews(state);}
      state.railKeeper?.refresh();
      state.volume.refresh(playing.playingVolume);
      if(page.dataset.hlPlayer) state.artwork.updatePlayback(playing.playingState);
      const mode=playing.playingMode;
      if(last===mode) return;
      last=mode;
      shuffle.title=mode==='playRandom'?'关闭随机播放':'随机播放';
      repeat.title=({playCycle:'切换为单曲循环',playOneCycle:'关闭循环'})[mode]||'列表循环';
      for(const b of [shuffle,repeat]) b.setAttribute('aria-label',b.title);
      shuffle.setAttribute('aria-pressed',String(mode==='playRandom'));
      repeat.setAttribute('aria-pressed',String(mode==='playCycle'||mode==='playOneCycle'));
      repeat.toggleAttribute('data-single',mode==='playOneCycle');
    }
    state.modeButtons=[shuffle,repeat];
    middle.prepend(shuffle);middle.append(repeat);
    middle.toggleAttribute('data-hl-modes',true);
    state.unsubscribe=store.subscribe(refresh);refresh();
  }
  function syncTranslation(state,snapshot) {
    const button=state.views?.translation;
    if(!button) return;
    const available=Boolean(snapshot?.[host.lyrics]?.tlyricLines?.length);
    const pressed=String(available && snapshot.setting?.lyricMode==='translate');
    if(button.disabled===!available && button.getAttribute('aria-pressed')===pressed) return;
    button.disabled=!available;
    button.setAttribute('aria-pressed',pressed);
    button.title=available ? (pressed==='true'?'隐藏歌词翻译':'显示歌词翻译') : '此歌曲暂无翻译';
  }
  // 纯音乐、暂无歌词与只有署名的歌曲没有可看的歌词：歌词键停用，播放页直接居中封面。
  // 网易云只在歌词恰为「纯音乐，请欣赏」且没有署名行时标记 pure，带作曲署名的纯音乐另按歌词行识别。
  // 只有署名按白名单标签逐行核对，有一句真歌词就保留歌词视图。歌词载入期间沿用上一次的判断，切歌时不闪。
  const pureNotice='纯音乐，请欣赏',creditLine=/^[^:：]{1,16}[:：]/;
  function lyricless(snapshot) {
    const lyric=snapshot?.[host.lyrics];
    if(!lyric || lyric.isLoading) return undefined;
    if(lyric.displayType==='pure' || lyric.displayType==='ask') return true;
    const lines=(lyric.lyricLines||[]).map(line=>String(line?.lyric||'').trim()).filter(Boolean);
    if(lines.length && lines.every(text=>host.creditLabel.test(text))) return true;
    return lines.some(text=>text.includes(pureNotice)) && lines.every(text=>text.includes(pureNotice) || creditLine.test(text));
  }
  function syncLyricless(state,snapshot) {
    const bare=lyricless(snapshot);
    if(bare===undefined || bare===Boolean(state.lyricless)) return;
    state.lyricless=bare;
    refreshViews(state);
  }
  function selectView(state,view) {
    const {lyrics,queue}=state.views,bare=Boolean(state.lyricless);
    if(state.page.dataset.hlView===view && lyrics.hasAttribute('aria-pressed') && lyrics.disabled===bare) return;
    state.page.dataset.hlView=view;
    lyrics.disabled=bare;
    for(const [button,selected,on,off] of [[lyrics,view==='lyrics','隐藏歌词','显示歌词'],[queue,view==='queue','关闭播放列表','播放列表']]) {
      button.setAttribute('aria-pressed',String(selected));
      button.title=selected?on:off;
      button.setAttribute('aria-label',button.title);
    }
    if(bare) {lyrics.title='此歌曲暂无歌词';lyrics.setAttribute('aria-label',lyrics.title);}
  }
  function refreshViews(state) {
    if(!state.views || !state.page.dataset.hlPlayer) return;
    playlist.sync();
    // 无歌词时只改显示，不改写用户的歌词开关。下一首有歌词时回到原来的视图。
    selectView(state,playlist.isOpen()?'queue':lyricsShown && !state.lyricless?'lyrics':'none');
    syncTranslation(state,state.store?.getState());
    // 缩放期间不读几何。停稳后 refreshSizes 再走一遍。
    if(!resizing) { playlist.place(state); placeVolume(state); }
  }
  function placeVolume(state) {
    // 播放键中心到音量条中心，等于播放键中心到进度条中心。
    const footer=state.footer,play=footer?.querySelector(host.windows ? '.middle .play-btn,.middle [data-hl-win-role="play"]' : '.middle .play-btn'),rail=footer?.querySelector('.slider-vinyl,[class*="slider"]');
    if(!play?.offsetWidth || !rail?.offsetWidth) return;
    const f=footer.getBoundingClientRect(),p=play.getBoundingClientRect(),r=rail.getBoundingClientRect();
    const playCenter=p.top+p.height/2,railCenter=r.top+r.height/2;
    // 页脚可能带平移，左右边距取相对差值。
    for(const [key,value] of [['top',2*playCenter-railCenter-f.top],['left',r.left-f.left],['right',f.right-r.right]]) {
      const text=Math.round(value)+'px';
      if(footer.style.getPropertyValue('--hl-volume-'+key)!==text) footer.style.setProperty('--hl-volume-'+key,text);
    }
  }
  // ============ 顶部标签 ============
  function bindTabs(tabs,page) {
    const controller=new AbortController();
    const original=new Map();
    let selected;
    function setLength(style,name,px) {
      const value=px+'px';
      if(style.getPropertyValue(name)!==value) style.setProperty(name,value);
    }
    function measure() {
      if(resizing || !page.dataset.hlPlayer || page.dataset.hlView!=='lyrics') return;
      const r=tabs.getBoundingClientRect(),p=page.getBoundingClientRect();
      const x=selected?.offsetLeft??0,w=selected?.offsetWidth??0;
      for(const [edge,origin] of [['left',p.left],['right',p.left],['top',p.top],['bottom',p.top]]) {
        setLength(page.style,'--hl-tabs-'+edge,r[edge]-origin);
      }
      setLength(tabs.style,'--hl-tab-x',x);
      setLength(tabs.style,'--hl-tab-width',w);
    }
    function restoreTab(tab,attributes) {
      for(const [name,value] of attributes) {
        if(value===null) tab.removeAttribute(name);
        else tab.setAttribute(name,value);
      }
    }
    function syncSelection() {
      for(const [tab,attributes] of original) if(!tabs.contains(tab)) {
        restoreTab(tab,attributes);original.delete(tab);
      }
      selected=tabs.querySelector('.tab.active');
      for(const tab of tabs.querySelectorAll('.tab')) {
        if(!original.has(tab)) original.set(tab,['role','tabindex','aria-pressed'].map(name=>[name,tab.getAttribute(name)]));
        if(tab.tagName!=='BUTTON' && tab.tabIndex!==0) tab.tabIndex=0;
        if(tab.tagName!=='BUTTON' && tab.getAttribute('role')!=='button') tab.setAttribute('role','button');
        const pressed=String(tab===selected);
        if(tab.getAttribute('aria-pressed')!==pressed) tab.setAttribute('aria-pressed',pressed);
      }
    }
    // 网易云保留标签点击与选中状态，键盘复用同一点击动作。
    tabs.addEventListener('keydown',event=>{
      if(event.target.matches('.tab:not(button)') && (event.key==='Enter' || event.key===' ')) {
        event.preventDefault();event.target.click();
      }
    },{signal:controller.signal});
    const observer=new MutationObserver(records=>{
      if(records.some(record=>record.target!==page)) syncSelection();
      measure();
    });
    observer.observe(tabs,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
    observer.observe(page,{attributes:true,attributeFilter:['data-hl-covered','data-hl-player','data-hl-view']});
    // 标签自身换宽才校准。连续窗口缩放由 refreshSizes 在停稳后统一测量。
    const size=new ResizeObserver(measure);
    size.observe(tabs);
    syncSelection();measure();
    return {measure,dispose(){
      controller.abort();observer.disconnect();size.disconnect();
      for(const [tab,attributes] of original) restoreTab(tab,attributes);
      for(const edge of ['left','right','top','bottom']) page.style.removeProperty('--hl-tabs-'+edge);
      for(const name of ['--hl-tab-x','--hl-tab-width']) tabs.style.removeProperty(name);
    }};
  }

  // ============ 靠近显示 ============
  // 顶部标签平时透明。指针进入控件外扩 12 点的范围才显示，移出外扩 32 点的范围才隐藏。
  // 两道边界之间保持原状态：指针沿边缘移动时不闪烁，伸进顶行的歌词也碰不到显示范围。
  const nearEnter=12,nearLeave=32;
  function bindReveal(page,targets) {
    const controller=new AbortController(),options={passive:true,signal:controller.signal},rects=new Map();
    // 控件矩形只在指针移动时按需读取。尺寸、视图或布局改变后作废，缩放停稳后由 refreshSizes 作废。
    const forget=()=>{for(const element of rects.keys()) rects.set(element,null);};
    const size=new ResizeObserver(entries=>{for(const {target} of entries) if(rects.has(target)) rects.set(target,null);});
    function hide(element) {rects.delete(element);size.unobserve(element);element.removeAttribute('data-hl-near');}
    function update(x,y) {
      const live=targets();
      for(const element of [...rects.keys()]) if(!live.includes(element)) hide(element);
      for(const element of live) {
        if(!rects.has(element)) size.observe(element);
        let rect=rects.get(element);
        if(!rect) rects.set(element,rect=element.getBoundingClientRect());
        const near=element.hasAttribute('data-hl-near'),pad=near?nearLeave:nearEnter;
        const inside=x>=rect.left-pad && x<=rect.right+pad && y>=rect.top-pad && y<=rect.bottom+pad;
        if(inside!==near) element.toggleAttribute('data-hl-near',inside);
      }
    }
    page.addEventListener('pointermove',event=>{if(!resizing && event.pointerType!=='touch') update(event.clientX,event.clientY);},options);
    const clear=()=>{for(const element of [...rects.keys()]) hide(element);};
    page.addEventListener('pointerleave',clear,options);
    const observer=new MutationObserver(forget);
    observer.observe(page,{attributes:true,attributeFilter:['data-hl-covered','data-hl-player','data-hl-view']});
    return {measure:forget,clear,dispose(){controller.abort();observer.disconnect();size.disconnect();clear();}};
  }

  // ============ 系统菜单 ============
  let menuReady=false,openMenu,resizing=false,resizeTimer=0;
  window.__hlMenuReady=on=>{menuReady=on;openMenu=null;};
  function openNativeMenu(details,summary,list) {
    if(!menuReady || typeof window.hlMenuRequest!=='function') return false;
    if(openMenu) return true;
    details.ontoggle?.();
    const elements=[...list.children];
    const items=elements.map(item=>item.tagName==='HR' ? {separator:true} :
      {title:item.textContent,checked:item.getAttribute('aria-checked')==='true',enabled:!item.disabled});
    openMenu={details,elements};
    const r=summary.getBoundingClientRect();
    window.hlMenuRequest(JSON.stringify({x:Math.round(r.left),y:Math.round(r.bottom+6),viewport:[innerWidth,innerHeight],items}));
    return true;
  }
  window.__hlMenuReply=({index,fallback})=>{
    const menu=openMenu;
    openMenu=null;
    if(!menu?.details.isConnected) return;
    if(fallback) menu.details.open=true;
    else menu.elements[index]?.click();
  };
  function mountViews(layout,state) {
    if(!state.views) {
      const group=document.createElement('div');
      group.className='hl-view-controls';
      group.setAttribute('role','group');
      group.setAttribute('aria-label','歌词与播放页视图');
      const single=document.createElement('div'),pair=document.createElement('div');
      single.className='hl-view-glass';pair.className='hl-view-glass hl-views';
      const translation=document.createElement('button');
      translation.className='hl-translation';translation.type='button';
      translation.setAttribute('aria-label','歌词翻译');
      // 侧栏监听外部按下事件。切换译文时保留当前视图。
      translation.onmousedown=event=>event.stopPropagation();
      translation.onclick=()=>{
        const snapshot=state.store?.getState();
        if(!snapshot?.[host.lyrics]?.tlyricLines?.length) return;
        state.store.dispatch({type:host.translate,payload:{type:'translate',checked:snapshot.setting.lyricMode!=='translate'}});
      };
      const lyrics=document.createElement('button'),queue=document.createElement('button');
      lyrics.type=queue.type='button';
      lyrics.className='hl-view-lyrics';queue.className='hl-view-queue';
      // 侧栏在 mousedown 时响应外部点击并关闭。按下前记录状态，避免关闭后又被 click 重开。
      let wasOpen=false;
      const press=()=>{wasOpen=playlist.isOpen();};
      pair.addEventListener('pointerdown',press,true);
      const hadQueue=event=>event.detail ? wasOpen : playlist.isOpen();
      pair.onmousedown=event=>event.stopPropagation();
      queue.onclick=event=>{
        playlist.request(state,!hadQueue(event));
        refreshViews(state);
      };
      // 两键互斥，逻辑同 Apple Music：队列打开时按歌词键直接切到歌词；否则歌词键开关歌词栏。
      // 队列键关闭队列后回到打开前的视图。
      lyrics.onclick=event=>{
        const closing=hadQueue(event);
        const next=closing || !lyricsShown;
        if(next!==lyricsShown) {
          lyricsShown=next;
          try { localStorage.setItem('hl-lyrics',lyricsShown?'on':'off'); } catch {}
        }
        if(closing) playlist.request(state,false);
        refreshViews(state);
      };
      single.append(translation);pair.append(lyrics,queue);
      group.append(single,pair);
      state.views={group,translation,lyrics,queue};
    }
    if(state.views.group.parentNode!==layout) layout.append(state.views.group);
    const bare=lyricless(state.store?.getState());
    if(bare!==undefined) state.lyricless=bare;
    refreshViews(state);
  }
  function mount(layout) {
    const tabs = layout.querySelector('[class^="TrackDisplayContainer_"] > .tab-group');
    const page=layout.closest(host.page);
    if (!page) return;
    let state = mounts.get(layout);
    if (state && state.page!==page) { unmount(layout,state);state=null; }
    if (!state) {
      const art = document.createElement('div');
      art.className = 'hl-artwork';
      art.setAttribute('aria-hidden','true');
      const select = document.createElement('select');
      select.className = 'hl-layout-select';
      select.setAttribute('aria-label','播放布局');
      for (const [name,value] of [['自适应歌词','auto'],['横向歌词','wide'],['纵向歌词','portrait'],['网易云原版','original']]) {
        select.add(new Option(name,value));
      }
      select.onchange = () => {
        preferred = select.value;
        try { localStorage.setItem('hl-playback-layout',preferred); } catch {}
        if(preferred==='original') playlist.reset();
        for (const element of mounts.keys()) if(element.isConnected) mount(element);
      };
      state = {art,select,page,artwork:createArtwork(art,layout,page,host)};
      // 标签只在歌词视图且歌曲页完全展开时参与。
      state.reveal=bindReveal(page,()=>{
        const tabsShown=page.dataset.hlPlayer && page.dataset.hlView==='lyrics' && page.hasAttribute('data-hl-covered') && page.dataset.hlScene!=='comment';
        return tabsShown && state.tabs ? [state.tabs] : [];
      });
      mounts.set(layout,state);
      layout.style.setProperty('--hl-lyric-scale',lyricScale());
    }
    if (state.art.parentNode !== layout) layout.insertBefore(state.art,layout.querySelector(':scope > .display'));
    if (tabs && state.select.parentNode !== tabs.parentNode) tabs.after(state.select);
    sync(layout,state.select);
    if(state.tabs!==tabs || tabs && !state.tabTracker && page.dataset.hlPlayer) {
      state.tabTracker?.dispose();
      state.tabs=tabs;state.tabTracker=tabs && page.dataset.hlPlayer ? bindTabs(tabs,page) : null;
    }
    mountControls(layout,state);
    mountViews(layout,state);
  }
  function unmount(layout,item) {
    item.unsubscribe?.();
    layout.style.removeProperty('--hl-lyric-scale');
    playlist.restoreAnchor(item);
    item.tabTracker?.dispose();
    item.reveal?.dispose();
    item.pageMotion?.dispose();
    item.railKeeper?.dispose();
    item.likeObserver?.disconnect();
    item.iconObserver?.disconnect();
    item.artwork.clear();
    for(const node of [item.art,item.select,item.actions,item.volume?.group,item.views?.group]) node?.remove();
    item.modeButtons?.forEach(button=>button.remove());
    for(const name of ['data-hl-player','data-hl-scene','data-hl-view']) item.page.removeAttribute(name);
    document.body.removeAttribute('data-hl-queue-frame');
    mounts.delete(layout);
  }
  function scan() {
    for (const [layout,item] of mounts) if (!layout.isConnected) unmount(layout,item);
    document.querySelectorAll(layoutSelector).forEach(mount);
  }
  let scheduled = false;
  const observer = new MutationObserver(records => {
    playlist.observe(records,preferred==='original');
    if (scheduled || !records.some(r => r.type === 'attributes' ? (r.target.matches(host.cover) || r.target.matches('.page-footer #page_pc_mini_bar')) :
      [...r.addedNodes,...r.removedNodes].some(n => n.nodeType === 1 &&
        (n.matches(layoutSelector + ',.tab-group,.page-footer,.middle,[class^="TrackTitleContainer_"],#page_pc_playlist,'+playlist.button) ||
         n.querySelector(layoutSelector + ',.tab-group,.page-footer,.middle,#page_pc_playlist') ||
         (r.target.closest?.(layoutSelector) && (n.matches('img') || n.querySelector('img'))))))) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; scan(); });
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['src','srcset','data-log']});
  function refreshSizes() {
    for(const [layout,state] of mounts) if(layout.isConnected) { sync(layout,state.select); refreshViews(state); state.tabTracker?.measure(); state.reveal?.measure(); }
  }
  wideWindow.addEventListener('change',refreshSizes);
  // CSS 随窗口逐帧排版。拖动期间不读几何，停稳后才重排控件并按最终尺寸申请高清封面。
  window.addEventListener('resize',()=>{
    resizing=true;
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>{resizing=false;refreshSizes();},host.resizeDelay);
  },true);
  function coverChanged(event) {
    if (!event.target.matches?.(host.cover)) return;
    const layout=event.target.closest(layoutSelector),state=mounts.get(layout);
    if(state && preferred!=='original') state.artwork.sync();
  }
  document.addEventListener('load',coverChanged,true);
  document.addEventListener('error',coverChanged,true);
  // 页脚可晚于播放详情挂载，也可在原节点内被 React 重建。
  setInterval(()=>{
    if(document.hidden || !mounts.size) return;
    for(const [layout,state] of mounts) {
      if(!resizing && layout.isConnected && layout.clientWidth) { mountControls(layout,state); refreshViews(state); }
    }
  },800);
  scan();
  // 新文档向菜单助手查询就绪状态。
  if(typeof window.hlMenuRequest==='function') window.hlMenuRequest('hello');
}
