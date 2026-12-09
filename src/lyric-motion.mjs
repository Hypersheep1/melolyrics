/**
 * [INPUT]: lyric-style.mjs 提供舞台样式。host.mjs 提供宿主适配表。网易云提供歌词、播放时钟、载入状态和 YRC 字词时间戳。word-emphasis.mjs 提供整行填色。
 * [OUTPUT]: installLyricMotion 接收逐词工厂、宿主适配表、样式函数与失败上报。帧异常上报，重复失败按半秒重试。挂载逐词填色与错峰抬升的歌词。前奏保留键盘入口。焦点离开舞台时开始回位。点击即定位，停滚 1.5 秒后自动跟随当前行。向背景提供逐曲节拍所用的播放时钟。恢复播放时重设外推起点。暂停时容许滑块量化误差，主动拖动直接读取滑块。
 * [POS]: 播放页按帧绘制，歌词淡出后在暂停时跳过逐词绘制，离开后每半秒探测一次，窗口隐藏期间照常探测。逐词记录按原文与最近的原生行配对。希腊语两种小写 sigma 使用同一匹配键。播放时钟决定选中行。仅排版时读取舞台高度。点击与双向回位共用弹簧曲线。
 *           收到 hl-lyric-font-change 时重新测量字形，来源为 Windows 字体设置与歌词字号菜单。Windows 记录舞台是否有歌词。点击歌词不保留焦点，换行时移走舞台内的焦点，避免 CEF 91 显示焦点框。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { createHostAdapter } from './host.mjs';
import { lyricStyle } from './lyric-style.mjs';

export function installLyricMotion(createWordEmphasis, host = createHostAdapter(), style = lyricStyle, report = console.error) {
  if (location.protocol !== 'orpheus:' || document.getElementById('hl-motion-style')) return;
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', ()=>installLyricMotion(createWordEmphasis, host, style, report), {once:true});
    return;
  }
  const sheet = document.createElement('style');
  sheet.id = 'hl-motion-style';
  sheet.textContent = style(host.windows);
  document.head.append(sheet);
  const normalize = s => s.toLowerCase().replaceAll('ς','σ').replace(/[^\p{L}\p{N}\p{M}]/gu,'');
  const creditLabel=host.creditLabel;
  let creditText=new Set(), timedLines=new Map();
  let track = '', controller, subscription, clockNode, store, clock = NaN, sample = 0, resumedAt = 0, running = false;
  let row, overlay, paintWords, lastCheck = -Infinity, pendingSeek;
  const isPlaying=state=>state?.playingState===2 && !state.isLoadingFirst && !state.restoreResource;
  function clearWords() {
    const paragraph=overlay?.parentElement;
    if(paragraph) {
      paragraph.classList.remove('hl-singing');
      paragraph.replaceChildren(overlay.textContent);
      geometryDirty=true;
    }
    overlay = null;
    paintWords = null;
  }
  async function changeTrack(id) {
    track = id;
    cancelReturn();
    manualUntil=0;
    clock = NaN;
    seekingRange = null;
    releaseSeek();
    controller?.abort();
    setActiveRow();
    timedLines.clear();
    creditText.clear();
    dirty=true;
    if (!/^\d+$/.test(id)) return;
    const request = controller = new AbortController();
    try {
      const response = await fetch('https://music.163.com/api/song/lyric/v1?id='+id+'&yv=-1&lv=-1',
        {credentials:'omit',signal:request.signal});
      const data = await response.json();
      if (controller !== request || request.signal.aborted) return;
      ({lines:timedLines,credits:creditText}=host.lyricTimings(data,normalize));
      dirty=true;
    } catch { /* 无逐词数据时沿用行级高亮。 */ }
  }
  function connect(node,footer) {
    subscription?.unsubscribe();
    subscription = store = null;
    clockNode = node;
    // 重建面板后保留同曲读数，等待新订阅推送。
    if (!node) return;
    for(let f=host.fiber(node);f;f=f.return) {
      const p=f.memoizedProps;
      const candidate=p?.store || p?.value?.store;
      if(candidate?.getState) store ||= candidate;
      for(let h=f.memoizedState;h;h=h.next) {
        for(const dep of h.memoizedState?.deps || []) {
          if(dep?.getState) store ||= dep;
          if (!subscription && dep?.source && typeof dep.subscribe==='function' && p?.lyricLines) {
            subscription=dep.subscribe(value=>{
              const seconds = Number(value?.current);
              if (value?.current == null || !Number.isFinite(seconds)) return;
              clock=seconds*1000;
              sample=performance.now();
              seekingRange=null;
              running=isPlaying(store?.getState().playing);
            });
          }
        }
      }
    }
    if(!store?.dispatch) store=host.storeOf(footer) || store;
  }
  function attachWords(paragraph,line) {
    const text=paragraph.textContent;
    let pos=0;
    const layer=document.createElement('span');
    layer.className='hl-words';
    const entries=[];
    const parts=line.parts.filter(part=>normalize(part.text));
    // 原文决定字形和断行。时间戳以外的标点、空格随前一个词一起着色。
    const chars=Array.from(text);
    const tail=line.parts[line.parts.length-1];
    for(const [i,part] of parts.entries()) {
      const target=normalize(part.text);
      const start=pos;
      let consumed='';
      while(pos<chars.length && consumed.length<target.length) consumed+=normalize(chars[pos++]);
      if(consumed!==target) return;
      if(i===parts.length-1) pos=chars.length;
      else while(pos<chars.length && !normalize(chars[pos]) && !/[（(“‘「『【]/u.test(chars[pos])) pos++;
      const next=parts[i+1]?.at ?? tail.at+tail.duration;
      entries.push({...part,restAfter:Math.max(0,next-part.at-part.duration),text:chars.slice(start,pos).join('')});
    }
    if(!entries.length) return;
    const paint=createWordEmphasis(layer,entries,undefined,host.windows);
    paragraph.classList.add('hl-singing');
    paragraph.replaceChildren(layer);
    overlay=layer;
    geometryDirty=true;
    return paint;
  }
  function setActiveRow(active) {
    if(active===row && (!overlay || overlay.isConnected)) return;
    clearWords();
    row=active;
    const paragraph=active?.button.firstElementChild;
    if(paragraph && createWordEmphasis)
      paintWords=(active.match && attachWords(paragraph,active.match)) || createWordEmphasis(paragraph,[],active.time);
  }
  let stage, strip, returning, sourceList, entries=[], timeline=[], index=-2, width=0, height=0, dirty=true, observer, manualUntil=0, offset=0, anchor=0;
  let visible=new Set(), geometryDirty=false, resizeObserver, resizeTimer, pendingSize, wrapWidth=0,wrapHeight=0,wrapMode;
  const reducedMotion=matchMedia('(prefers-reduced-motion:reduce)');
  const seekMotions=new Map();
  const seekDuration=720;
  const browseIdleMs=1500;
  // 点击和浏览回位共用临界阻尼曲线。
  const springRate=.0115;
  const spring=Array.from({length:37},(_,i)=>{
    const t=springRate*seekDuration*i/36;
    return i===36 ? 1 : Number((1-(1+t)*Math.exp(-t)).toFixed(5));
  });
  const seekEasing='linear('+spring.join(',')+')';
  const supportsSpring=typeof CSS!=='undefined' && CSS.supports('animation-timing-function',seekEasing);
  function stopSeekMotion() {
    for(const animation of seekMotions.values()) animation.cancel();
    seekMotions.clear();
    stage?.removeAttribute('data-seek-motion');
  }
  reducedMotion.addEventListener('change',event=>{
    clearWords();row=null;
    if(!event.matches) return;
    stopSeekMotion();
    if(returning) {cancelReturn();show(index,{snap:true});}
  });
  function animateSeek(button,from,to,delay,startTime) {
    if(Math.abs(from-to)<.5) return;
    const move=y=>'translateY('+y+'px)';
    // Older Chromium accepts the same curve as equally spaced transform keyframes.
    const frames=supportsSpring ? [{transform:move(from)},{transform:move(to)}] :
      spring.map(progress=>({transform:move(from+(to-from)*progress)}));
    const animation=button.animate(frames,
      {id:'hl-lyric-seek',duration:seekDuration,easing:supportsSpring?seekEasing:'linear',delay,fill:'backwards'});
    if(startTime!=null) animation.startTime=startTime;
    seekMotions.set(button,animation);
    animation.onfinish=()=>{
      if(seekMotions.get(button)!==animation) return;
      seekMotions.delete(button);
      if(!seekMotions.size) stage?.removeAttribute('data-seek-motion');
    };
  }
  const center=entry=>entry.button.offsetTop+entry.button.offsetHeight/2;
  // ============ 滚轮回位 ============
  function cancelReturn(reveal=false) {
    if(!returning) return;
    const opacity=Number(stage.style.opacity || 1);
    returning=null;
    strip.style.removeProperty('transform');
    stage.style.removeProperty('opacity');
    if(reveal && opacity<1 && !reducedMotion.matches) {
      stage.animate([{opacity},{opacity:1}],{duration:140,easing:'ease-out'});
    }
  }
  function followCurrent(next,now) {
    manualUntil=0;
    const target=entries[Math.max(0,next)];
    if(target && !reducedMotion.matches && Math.abs(center(target)-offset)>.5)
      returning={mode:'slide',velocity:0,lastFrame:now};
    show(next,{snap:!returning});
  }
  function advanceReturn(now) {
    const motion=returning;
    if(!motion) return;
    if(motion.mode==='fade-out') {
      const opacity=motion.fromOpacity*Math.max(0,1-(now-motion.fadeStart)/150);
      stage.style.opacity=String(opacity);
      if(opacity===0) {
        // 整列完全透明的这一帧才换可见行。中间段落不经过视口。
        const remaining=motion.targetOffset-offset;
        offset=motion.targetOffset-Math.sign(remaining)*Math.min(height*.32,Math.abs(remaining)/2);
        motion.mode='fade-in';motion.lastFrame=motion.fadeStart=now;motion.velocity=0;
        show(index);return;
      }
    } else if(motion.mode==='fade-in') {
      const opacity=Math.min(1,(now-motion.fadeStart)/180);
      stage.style.opacity=String(opacity);
      if(opacity===1) motion.mode='slide';
    }
    // 临界阻尼弹簧保留速度。播放跨行时只更新目标，每帧只移动歌词列。
    const target=motion.mode==='fade-out'?motion.edgeOffset:motion.targetOffset;
    const dt=Math.max(0,Math.min(now-motion.lastFrame,48)),distance=offset-target;
    const rate=motion.velocity+springRate*distance,decay=Math.exp(-springRate*dt);
    offset=target+(distance+rate*dt)*decay;
    motion.velocity=(motion.velocity-springRate*rate*dt)*decay;
    motion.lastFrame=now;
    if(motion.mode==='slide' && Math.abs(offset-motion.targetOffset)<.4 && Math.abs(motion.velocity)<.01) {
      cancelReturn();show(index,{snap:true});return;
    }
    strip.style.transform='translateY('+(motion.baseOffset-offset)+'px)';
  }
  const metrics=document.createElement('canvas').getContext('2d');
  function fitHighlight(button) {
    if(!button || !metrics || !button.firstElementChild || stage?.hasAttribute('data-live-resize')) return;
    const bounds=button.getBoundingClientRect(),range=document.createRange();
    let left=Infinity,right=-Infinity,top=Infinity;
    function measure(node,start,text) {
      range.setStart(node,start);range.setEnd(node,start+text.length);
      const rects=range.getClientRects();
      // 一个词跨行时，逐字读取排版位置。保留连续西文字形的字距。
      if(rects.length>1 && Array.from(text).length>1) {
        for(const char of text) {measure(node,start,char);start+=char.length;}
        return;
      }
      const ink=metrics.measureText(text);
      for(const rect of rects) {
        if(!rect.width) continue;
        left=Math.min(left,rect.left-ink.actualBoundingBoxLeft);
        right=Math.max(right,rect.left+ink.actualBoundingBoxRight);
        top=Math.min(top,rect.top+ink.fontBoundingBoxAscent-ink.actualBoundingBoxAscent);
      }
    }
    for(const paragraph of button.children) {
      const font=getComputedStyle(paragraph);
      metrics.font=font.fontWeight+' '+font.fontSize+' '+font.fontFamily;
      const walker=document.createTreeWalker(paragraph,NodeFilter.SHOW_TEXT);
      for(let node=walker.nextNode();node;node=walker.nextNode()) {
        for(const match of node.data.matchAll(/\S+/gu)) measure(node,match.index,match[0]);
      }
    }
    if(!Number.isFinite(left)) return;
    const inset=Number.parseFloat(getComputedStyle(button,'::before').top);
    const gap=Math.max(0,top-bounds.top-inset);
    button.style.setProperty('--hl-hover-left',(left-bounds.left-gap)+'px');
    button.style.setProperty('--hl-hover-right',(bounds.right-right-gap)+'px');
  }
  function fitVisibleHighlight() {
    stage?.querySelectorAll('.hl-line:is(:hover,:focus-visible)').forEach(fitHighlight);
  }
  let inkRevision=0;
  document.fonts?.addEventListener('loadingdone',()=>{inkRevision++;geometryDirty=true;fitVisibleHighlight();});
  // Windows 换用下载的字体、用户调整歌词字号时，重新测量字形与行高。
  window.addEventListener('hl-lyric-font-change',()=>{
    inkRevision++;
    geometryDirty=true;
    fitVisibleHighlight();
  });
  function leaveKeyboardBrowse(event) {
    if(manualUntil===Infinity && !event.currentTarget.contains(event.relatedTarget)) manualUntil=performance.now();
  }
  function resetStage() {
    observer?.disconnect();
    resizeObserver?.disconnect();
    clearTimeout(resizeTimer);
    pendingSize=null;
    stopSeekMotion();
    cancelReturn();
    stage?.removeEventListener('focusout',leaveKeyboardBrowse);
    if(host.windows) stage?.parentElement?.removeAttribute('data-hl-lyric-stage');
    stage?.remove();
    stage=strip=sourceList=null;
    entries=[];timeline=[];visible.clear();
    index=-2;
    releaseSeek();
    manualUntil=0;offset=0;
  }
  function releaseSeek() {
    const rail=pendingSeek?.rail;
    rail?.style.removeProperty('--hl-seek-progress');
    rail?.removeEventListener('pointerdown',releaseSeek,true);
    rail?.removeEventListener('input',releaseSeek,true);
    pendingSeek=null;
  }
  function seekLine(button) {
    const next=entries.findIndex(item=>item.button===button);
    const entry=entries[next];
    if(!entry) return;
    store=host.storeOf(button.closest('[data-hl-player]')?.querySelector('.page-footer .middle')) || store;
    if(!store?.dispatch) return;
    const state=store.getState().playing;
    const seconds=entry.time/1000;
    const start=Number(state.freeTrialInfo?.start)||0;
    const end=Number(state.freeTrialInfo?.end);
    if(!Number.isFinite(seconds) || seconds<start || (end>start && seconds>end)) return;
    const startTime=document.timeline.currentTime;
    const browsing=Boolean(manualUntil || returning);
    manualUntil=0;
    releaseSeek();
    const rail=range?.closest('.slider-vinyl');
    pendingSeek={time:entry.time,issued:performance.now(),rail,trackId:state.resourceTrackId,
      loading:Boolean(state.restoreResource || state.isLoadingFirst)};
    rail?.addEventListener('pointerdown',releaseSeek,true);
    rail?.addEventListener('input',releaseSeek,true);
    store.dispatch({type:host.seek,payload:{duration:seconds-start}});
    if(state.playingState!==2) store.dispatch({type:host.resume,payload:{triggerScene:'unknown'}});
    const duration=Number(range?.max)||Number(state.resourceDuration);
    if(rail && duration>0) rail.style.setProperty('--hl-seek-progress',Math.min(100,100*seconds/duration)+'%');
    updateTimes(seconds,duration);
    let seekFrom;
    if((next!==index || browsing) && !reducedMotion.matches && !stage.hasAttribute('data-live-resize')) {
      // 连点时读取当前屏上位置。新进入缓冲区的行沿用触点所在行的位移。
      const top=stage.getBoundingClientRect().top;
      seekFrom=new Map(Array.from(visible,entry=>[entry,entry.button.getBoundingClientRect().top-top]));
    }
    cancelReturn(true);
    setActiveRow(entry);
    show(next,{seekFrom,startTime});
    lastCheck=-Infinity;
  }
  function boundary(count,before) {
    let lo=0,hi=count;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(before(mid)) lo=mid+1; else hi=mid;
    }
    return lo;
  }
  function stageRow(layout,time,now) {
    const list=layout?.querySelector(host.list);
    if(list!==sourceList || (list && !stage?.isConnected)) {
      resetStage();
      if(!list) return;
      sourceList=list;
      stage=document.createElement('div');
      stage.className='hl-stage';
      strip=document.createElement('div');
      strip.className='hl-lines';
      stage.append(strip);
      list.closest('.area').append(stage);
      let hidden=true;
      resizeObserver=new ResizeObserver(([size])=>{
        const w=Math.round(size.contentRect.width),h=Math.round(size.contentRect.height);
        // 播放页收起后舞台为 0×0。跳过这次排版，展开时尺寸未变，歌词原位出现。
        if(!w || !h) {hidden=true;pendingSize=null;return;}
        if(hidden) {inkRevision++;hidden=false;}
        if(stage && index!==-2 && (pendingSize || width!==w || height!==h)) {
          pendingSize={currentWidth:w,currentHeight:h,observed:true};
          settleSize();
        }
      });
      resizeObserver.observe(stage);
      let pressedButton;
      stage.onclick=event=>{
        const button=event.target.closest('.hl-line');
        const sentOnPress=event.detail>0 && button===pressedButton;
        pressedButton=null;
        if(!sentOnPress && event.detail<=1) seekLine(button);
        if(host.windows && event.detail>0 && button && document.activeElement===button) button.blur();
      };
      stage.onpointerdown=event=>{
        const button=event.target.closest('.hl-line');
        pressedButton=null;
        if(!button || event.button!==0 || event.pointerType!=='mouse') return;
        // 鼠标按下即定位；触屏滚动和键盘保留按钮的点击语义。
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        pressedButton=button;
        seekLine(button);
        if(!host.windows) button.focus({preventScroll:true});
        else if(document.activeElement && stage.contains(document.activeElement)) document.activeElement.blur();
      };
      stage.onpointercancel=()=>{pressedButton=null;};
      observer=new MutationObserver(records=>{
        if(records.some(r=>r.type!=='attributes' || r.attributeName==='data-time')) dirty=true;
      });
      observer.observe(list,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['data-time']});
      stage.onwheel=e=>{
        if(!entries.length || !e.deltaY || e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        const delta=e.deltaY*(e.deltaMode===1?18:e.deltaMode===2?stage.clientHeight:1);
        if(!manualUntil && !returning) {
          const touched=e.target.closest('.hl-line') || entries[Math.max(0,index)].button;
          offset=anchor+touched.offsetTop-(touched.getBoundingClientRect().top-stage.getBoundingClientRect().top);
        }
        cancelReturn(true);
        manualUntil=performance.now()+browseIdleMs;
        offset=Math.min(center(entries[entries.length-1]),Math.max(center(entries[0]),offset+delta));
        show(index);
      };
      stage.onkeydown=e=>{
        const at=entries.findIndex(entry=>entry.button===e.target);
        if(at<0) return;
        if(e.key==='Escape') {
          cancelReturn(true);
          manualUntil=0;
          show(index,{snap:true});
          entries[Math.max(index,0)]?.button.focus({preventScroll:true});
          return;
        }
        if(e.key!=='ArrowDown' && e.key!=='ArrowUp') return;
        e.preventDefault();
        const next=Math.min(entries.length-1,Math.max(0,at+(e.key==='ArrowDown'?1:-1)));
        cancelReturn(true);
        manualUntil=Infinity;
        offset=center(entries[next]);
        show(index);
        entries[next].button.focus({preventScroll:true});
      };
      stage.addEventListener('focusout',leaveKeyboardBrowse);
      dirty=true;
    }
    if(!stage) return;
    if(dirty) {
      const rows=Array.from(list.querySelectorAll('li.line[data-time]'));
      function isCredit(native) {
        const text=native.querySelector('p')?.textContent||'';
        const key=normalize(text);
        return (creditLabel.test(text)||creditText.has(key)) && !timedLines.has(key);
      }
      let first=0,end=rows.length;
      while(first<end && isCredit(rows[first])) first++;
      while(end>first && isCredit(rows[end-1])) end--;
      const previous=entries;
      const byText=new Map(), matches=new Map();
      entries=rows.slice(first,end).map((native,i)=>{
        const text=Array.from(native.querySelectorAll('p'),para=>para.textContent);
        const stamp=native.dataset.time;
        let entry=previous[i];
        if(!entry || entry.button.dataset.time!==stamp ||
          entry.text.length!==text.length || text.some((line,j)=>line!==entry.text[j])) {
          const button=document.createElement('button');
          button.type='button';
          button.className='hl-line';
          button.dataset.time=stamp;
          button.onpointerenter=()=>fitHighlight(button);
          button.onfocus=()=>{if(!button.matches(':hover')) fitHighlight(button);};
          button.classList.add('hl-offscreen');
          button.tabIndex=-1;
          for(const line of text) {
            const p=document.createElement('p');
            if(host.windows && /\p{Script=Han}/u.test(line)) p.setAttribute('data-hl-han','');
            p.textContent=line;button.append(p);
          }
          entry={button,text};
        }
        const key=normalize(text[0]||'');
        entry.nativeTime=Number(stamp)*1000;
        entry.native=native;
        if(timedLines.has(key) && Number.isFinite(entry.nativeTime)) {
          if(!byText.has(key)) byText.set(key,[]);
          byText.get(key).push(entry);
        }
        return entry;
      });
      // 每条逐词记录只归属同文最近的一行。缺失的副歌保留原生时标。
      for(const [key, candidates] of byText) for(const line of timedLines.get(key)) {
        const distance=entry=>Math.abs(entry.nativeTime-line.start);
        const nearest=candidates.reduce((a,b)=>distance(b)<distance(a)?b:a);
        if(distance(nearest)<=2000 && distance(nearest)<Math.abs(nearest.nativeTime-(matches.get(nearest)?.start??Infinity)))
          matches.set(nearest,line);
      }
      timeline=[];
      entries.forEach((entry,i)=>{
        const match=matches.get(entry);
        if(entry===row && entry.match!==match) row=null;
        entry.match=match;
        entry.time=match?.start??entry.nativeTime;
        if(Number.isFinite(entry.time)) timeline.push(i);
      });
      timeline.sort((a,b)=>entries[a].time-entries[b].time);
      if(previous.length!==entries.length || entries.some((entry,i)=>entry!==previous[i])) {
        for(let i=0;i<entries.length;i++) {
          const button=entries[i].button;
          const old=strip.children[i];
          if(!old) strip.append(button);
          else if(old!==button) old.replaceWith(button);
        }
        while(strip.children.length>entries.length) strip.lastElementChild.remove();
        if(host.windows) stage.parentElement.toggleAttribute('data-hl-lyric-stage',entries.length>0);
        index=-2;width=0;
      }
      dirty=false;
    }
    let next=Number.isFinite(time) ? timeline[boundary(timeline.length,i=>entries[timeline[i]].time<=time)-1]??-1
      : entries.findIndex(e=>e.native.classList.contains('current'));
    // 时钟与原生选中行都缺席时保持当前行，不回到首行。
    if(next<0 && index>=0 && !Number.isFinite(time)) next=index;
    // 收起时舞台无尺寸，等展开后按实际尺寸排版。
    if(manualUntil===Infinity && !stage.contains(document.activeElement)) manualUntil=now;
    const resume=manualUntil && now>=manualUntil;
    if((resume || geometryDirty || next!==index) && stage.clientHeight) {
      if(resume) followCurrent(next,now); else show(next);
    }
    return entries[next];
  }
  function settleSize() {
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>{pendingSize=null;if(stage) show(index,{settled:true});},host.resizeDelay);
  }
  function show(next,{settled=false,snap=false,observed=false,currentWidth=stage.clientWidth,currentHeight=stage.clientHeight,seekFrom,startTime}={}) {
    const old=index;
    index=next;
    const resizing=width!==currentWidth || height!==currentHeight;
    width=currentWidth;
    height=currentHeight;
    if(returning && (resizing || settled || !entries.length)) cancelReturn();
    const layout=stage.closest('[data-hl-layout]');
    const wasResizing=stage.hasAttribute('data-live-resize');
    const interrupted=seekMotions.size>0;
    if(interrupted && (seekFrom || resizing || settled || manualUntil || old!==next)) stopSeekMotion();
    if(resizing && old!==-2 && !settled) {
      if(!observed) settleSize();
      // 拖动期间复用最近一次文字换行。跨布局或列宽发生可见变化时重新断行。
      const mode=layout?.dataset.hlLayout;
      if(wasResizing && !geometryDirty && !manualUntil && old===next && mode===wrapMode &&
        Math.abs(width-wrapWidth)<Math.min(48,wrapWidth*.08) &&
        Math.abs(height-wrapHeight)<Math.min(32,wrapHeight*.06)) return;
      wrapWidth=width;wrapHeight=height;wrapMode=mode;
      stage.style.setProperty('--hl-wrap-width',width+'px');
      // 冻结期间读到的是旧尺寸。重新断行时先解冻，读取当前视口下的字号与行尾留白。
      stage.removeAttribute('data-live-resize');
      const computed=getComputedStyle(stage);
      stage.style.setProperty('--hl-wrap-font',computed.fontSize);
      stage.style.setProperty('--hl-wrap-end',computed.getPropertyValue('--hl-line-end'));
      stage.setAttribute('data-live-resize','');
    } else if(settled) stage.removeAttribute('data-live-resize');
    const art=layout?.matches('[data-hl-layout="wide"]') && layout.querySelector(':scope > .hl-artwork');
    const stageTop=stage.getBoundingClientRect().top;
    anchor=layout?.matches('[data-hl-layout="portrait"]')
      ? layout.getBoundingClientRect().top+window.innerHeight*.328-stageTop : height*.337;
    if(art) {
      const rect=art.getBoundingClientRect();
      if(rect.height) anchor=rect.top+rect.height/2-stageTop;
    }
    // 浏览器负责整首歌词换行。只为视区和前后缓冲区设置动画与模糊。
    const lowerBound=top=>boundary(entries.length,i=>entries[i].button.offsetTop<top);
    // 拖动窗口期间，远处歌词仅保留一行高度。用浏览位置所在行维持滚轮锚点。
    const browsing=Boolean(manualUntil || returning);
    if(old!==next || browsing || seekFrom || snap || resizing || settled)
      stage.toggleAttribute('data-advance',old>=0 && next===old+1 && !browsing && !seekFrom && !pendingSeek && !resizing && !snap && !settled && store?.getState().playing?.playingState===2);
    const pivot=browsing ? entries[Math.max(0,lowerBound(offset)-1)] : null;
    const rowOffset=pivot ? offset-pivot.button.offsetTop : 0;
    const placeholderHeight=pivot && wasResizing && !visible.has(pivot) ? pivot.button.offsetHeight : 0;
    function align() {
      if(pivot) offset=pivot.button.offsetTop+(placeholderHeight?rowOffset*pivot.button.offsetHeight/placeholderHeight:rowOffset);
      else offset=entries.length ? center(entries[Math.max(0,next)]) : 0;
      return Math.round((anchor-offset)*devicePixelRatio)/devicePixelRatio;
    }
    const liveResize=stage.hasAttribute('data-live-resize');
    let y=align();
    let travel=0;
    if(returning) {
      returning.baseOffset=offset;
      returning.targetOffset=center(entries[Math.max(0,next)]);
      if(returning.mode!=='fade-out' && Math.abs(returning.targetOffset-offset)>height) {
        returning.mode='fade-out';returning.fadeStart=performance.now();
        returning.edgeOffset=offset+Math.sign(returning.targetOffset-offset)*height*.32;
        returning.fromOpacity=Number(stage.style.opacity || 1);
      }
      travel=(returning.mode==='fade-out'?returning.edgeOffset:returning.targetOffset)-offset;
      strip.style.removeProperty('transform');
    }
    // 近处回位同时保留起点和终点的可见行。
    const start=Math.max(0,lowerBound(-y+Math.min(0,travel)-height*.65)-1);
    const end=Math.min(entries.length,lowerBound(height*1.65-y+Math.max(0,travel))+1);
    const visibleNow=new Set(entries.slice(start,end));
    let rangeChanged=false;
    for(const entry of visible) if(!visibleNow.has(entry)) {
      entry.button.classList.add('hl-offscreen');
      rangeChanged=true;
    }
    for(const entry of visibleNow) if(!visible.has(entry)) {
      entry.button.classList.remove('hl-offscreen');
      rangeChanged=true;
    }
    if(liveResize && rangeChanged) y=align();
    const tops=Array.from(visibleNow,entry=>entry.button.offsetTop);
    const centers=Array.from(visibleNow,(entry,i)=>tops[i]+entry.button.offsetHeight/2+y);
    geometryDirty=false;
    stage.toggleAttribute('data-browsing',browsing);
    const animate=seekFrom && !liveResize && !resizing && old!==-2;
    stage.toggleAttribute('data-snap',snap || settled || liveResize || resizing || old===-2 || (!animate && !browsing && Math.abs(old-next)>2));
    let origin,lead,direction;
    if(animate) {
      stage.setAttribute('data-seek-motion','');
      const target=entries[next];
      direction=Math.sign(next-old);
      origin=seekFrom.has(target)?seekFrom.get(target)-tops[next-start]:y+direction*height*.65;
      direction=Math.sign(origin-y) || direction;
      lead=next-direction*Math.min(interrupted?1:3,Math.abs(next-old));
    }
    for(const entry of visible) if(!visibleNow.has(entry) && entry.button.tabIndex===0) {
      entry.button.tabIndex=-1;
      entry.button.setAttribute('aria-current','false');
    }
    for(let i=start;i<end;i++){
      const entry=entries[i],button=entry.button;
      const distance=Math.abs(i-next);
      button.style.transitionProperty=visible.has(entry)?'':'none';
      button.style.transitionDelay=Math.min(distance*26,104)+'ms';
      button.style.transform='translateY('+y+'px)';
      if(animate) {
        const from=seekFrom.has(entry)?seekFrom.get(entry)-tops[i-start]:origin;
        const delta=Math.max(-height,Math.min(height,from-y));
        const delay=Math.max(0,Math.min(4,(i-lead)*direction-1))*50;
        animateSeek(button,y+delta,y,delay,startTime);
      }
      const active=i===next;
      if(button.getAttribute('aria-current')!==String(active)) button.setAttribute('aria-current',String(active));
      const tabIndex=i===(next<0?start:next)?0:-1;
      if(button.tabIndex!==tabIndex) button.tabIndex=tabIndex;
      button.style.opacity=distance?'0.44':'1';
      const rowY=centers[i-start];
      const edgeDistance=Math.min(rowY,height-rowY)/Math.max(1,height*.25);
      const edge=Math.max(0,Math.min(1,1-edgeDistance));
      const blur=Math.min(.15,.04+.022*distance+(i<next?.015:0))+.17*edge*edge*(3-2*edge);
      button.style.setProperty('--hl-defocus',distance?'calc('+blur.toFixed(4)+' * var(--hl-size))':'0px');
    }
    visible=visibleNow;
    if(host.windows && old!==next && manualUntil!==Infinity && document.activeElement && stage.contains(document.activeElement) &&
      document.activeElement!==entries[next]?.button) {
      document.activeElement.blur();
    }
    if(animate && !seekMotions.size) stage.removeAttribute('data-seek-motion');
    if(settled) fitVisibleHighlight();
  }
  function updateTimes(seconds,duration) {
    const slider=range?.closest('.slider-vinyl');
    if(!slider) return;
    const elapsed=Math.floor(Number.isFinite(seconds)?seconds:Number(range?.value));
    const total=Math.floor(Number(duration)||Number(range?.max));
    if(!Number.isFinite(elapsed)||!Number.isFinite(total)) return;
    const format=n=>Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
    const a=format(Math.max(0,elapsed)),b='−'+format(Math.max(0,total-elapsed));
    if(slider.dataset.hlElapsed!==a) slider.dataset.hlElapsed=a;
    if(slider.dataset.hlRemaining!==b) slider.dataset.hlRemaining=b;
  }
  let range, seekingRange, lastConnect=-Infinity;
  document.addEventListener('input',event=>{if(event.target===range) seekingRange=range;},true);
  function waitForAudio(request,state,now) {
    if(!request.loading) return false;
    if(now-request.issued>10000) {request.loading=false;return false;}
    if(state.restoreResource || state.isLoadingFirst) return true;
    const queued=Number(state.loadingSeekDuration);
    const actual=queued>0 ? queued*1000 : sample>=request.issued ? clock : NaN;
    if(!Number.isFinite(actual)) return true;
    // 新会话先恢复旧定位。只在引擎取得的时间与最后一次点击不符时补交。
    const start=Number(state.freeTrialInfo?.start)||0,end=Number(state.freeTrialInfo?.end);
    const target=request.time-start*1000;
    if(target<0 || (end>start && request.time>end*1000)) {releaseSeek();return false;}
    const advance=queued>0 ? 0 : (now-request.issued)*(state.playingSpeed||1);
    request.loading=false;
    request.issued=now;
    if(actual<target-80 || actual>target+advance+150) {
      store.dispatch({type:host.seek,payload:{duration:target/1000}});
    }
    return true;
  }
  function mediaPosition(now,state) {
    const playing=isPlaying(state);
    if(playing && !running) resumedAt=performance.now();
    running=playing;
    const advance=running?Math.max(0,Math.min(now-Math.max(sample,resumedAt),1000))*(state.playingSpeed||1):0;
    const position=clock+advance+(state?.freeTrialInfo?.start||0)*1000, slider=range?.valueAsNumber*1000;
    if(!Number.isFinite(slider)) return position;
    if(range===seekingRange || range.closest(host.rail)?.classList.contains('dragging')) return slider;
    const tolerance=running?1250:Math.max(180,(Number(range.step||1)||0)*1000);
    if(Math.abs(position-slider)<=tolerance) return position;
    return running && range.__hlPlayhead ? range.__hlPlayhead(state.resourceTrackId)*1000 : slider;
  }
  function positionAt(now,state) {
    return pendingSeek && state && pendingSeek.trackId===state.resourceTrackId ? pendingSeek.time : mediaPosition(now,state);
  }
  function settleSeek(now,state) {
    const request=pendingSeek;
    if(!request) return;
    if(!state || request.trackId!==state.resourceTrackId) {releaseSeek();return;}
    if(waitForAudio(request,state,now) || !pendingSeek) return;
    const elapsed=now-request.issued, position=mediaPosition(now,state);
    const max=request.time+Math.max(0,elapsed)*(state.playingSpeed||1)+200;
    if(elapsed>=2000 || (position>=request.time && position<=max)) releaseSeek();
  }
  // 背景复用同一份播放时钟。逐行歌词及播放列表也可从页脚取得 store 与 range。
  window.__hlBeatClock = now => {
    const snapshot = store?.getState(), playing = snapshot?.playing;
    if (!playing) return;
    const id = String(playing.resourceTrackId || '');
    const fromRange = !Number.isFinite(clock);
    const step = Number(range?.step) || Number(range?.max) / 1000;
    return { track:id, position:fromRange ? range?.valueAsNumber * 1000 : positionAt(now,playing),
      rangeStep:fromRange && step > 0 ? step * 1000 : 0, speed:playing.playingSpeed || 1,
      playing:isPlaying(playing),
      feature:snapshot.playingList?.resourcedownBeat?.[id] };
  };
  let layout, idleTimer, hiddenStage, shown=true, rafId=0, storeWakeUnsub, cachedPanel, cachedFooter, cachedMiddle;
  const viewport=new ResizeObserver(([entry])=>{
    if(entry.target!==layout) return;
    shown=entry.contentRect.width>0 && entry.contentRect.height>0;
    if(shown && idleTimer) wake();
  });
  function wake() {
    clearTimeout(idleTimer);idleTimer=0;
    // 窗口隐藏时继续半秒探测。只清计时器不排帧，帧循环就此停止，展开播放页也唤不醒。
    if(document.hidden) idleTimer=setTimeout(wake,500);
    else if(!rafId) rafId=requestAnimationFrame(tick);
  }
  if(host.windows) {
    document.addEventListener('visibilitychange',()=>{if(!document.hidden) wake();});
    for(const evt of ['wheel','pointerdown','keydown','input'])
      document.addEventListener(evt,()=>{if(idleTimer) wake();},{capture:true,passive:true});
  }
  new MutationObserver(()=>{hiddenStage=null;if(idleTimer) wake();})
    .observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-hl-layout','data-hl-view']});
  let frameFailed=false;
  function tick(now) {
    rafId=0;
    try {
      frame(now);
      frameFailed=false;
    } catch(error) {
      lastCheck=-Infinity;
      if(frameFailed) {
        setTimeout(wake,500);
        return;
      }
      frameFailed=true;
      rafId=requestAnimationFrame(tick);
      report('lyric-motion',error);
    }
  }
  function frame(now) {
    if(idleTimer) return;
    if(host.windows && document.hidden) return;
    if(pendingSize && stage) {const size=pendingSize;pendingSize=null;show(index,size);}
    const inspect=now-lastCheck>=32 || (lastCheck<manualUntil && now>=manualUntil);
    if(inspect) {
      lastCheck=now;
      const layouts=document.querySelectorAll('[data-hl-layout]');
      const next=layouts.length<2?layouts[0]:Array.from(layouts).reverse().find(el=>el.clientWidth && el.clientHeight);
      if(next!==layout) {
        viewport.disconnect();
        layout=next;shown=!layout || Boolean(layout.clientWidth && layout.clientHeight);
        cachedPanel=cachedFooter=cachedMiddle=null;
        if(layout) viewport.observe(layout);
      }
      if(layout && !shown) {idleTimer=setTimeout(wake,500);return;}
      if(!cachedPanel?.isConnected) cachedPanel=layout?.querySelector(host.panel) || layout?.querySelector(host.list);
      if(!cachedFooter?.isConnected) { cachedFooter=layout?.closest(host.page)?.querySelector('.page-footer'); cachedMiddle=null; }
      if(!cachedMiddle?.isConnected) cachedMiddle=cachedFooter?.querySelector('.middle');
      const panel=cachedPanel, footer=cachedFooter;
      const source=panel || cachedMiddle;
      if(source!==clockNode || (source && (!store || (panel && !subscription)) && now-lastConnect>=1000)) {
        lastConnect=now;
        connect(source,cachedMiddle);
        if(host.windows) {
          storeWakeUnsub?.();storeWakeUnsub=null;
          if(store?.subscribe) storeWakeUnsub=store.subscribe(()=>{if(idleTimer) wake();});
        }
      }
      if(!range?.isConnected) range=footer?.querySelector(host.rail+' input[type="range"]');
    }
    const playing=store?.getState?.().playing;
    if(inspect && String(playing?.resourceTrackId||'')!==track) changeTrack(String(playing?.resourceTrackId||''));
    settleSeek(now,playing);
    const time=positionAt(now,playing);
    if(inspect) {
      updateTimes(time/1000,playing?.resourceDuration);
      setActiveRow(stageRow(layout,time,now));
      layout?.toggleAttribute('data-hl-playing',playing?.playingState===2);
    }
    if(!layout) {idleTimer=setTimeout(wake,500);return;}
    advanceReturn(now);
    if(inspect && hiddenStage!==stage && stage?.closest('[data-hl-view]:not([data-hl-view="lyrics"])') && getComputedStyle(stage).visibility==='hidden') hiddenStage=stage;
    if(Number.isFinite(time) && paintWords && (stage!==hiddenStage || playing?.playingState===2)) {
      const frozen=stage?.hasAttribute('data-live-resize');
      paintWords(time,frozen?wrapWidth:width,frozen?wrapHeight:height,inkRevision);
    }
    if(host.windows && playing?.playingState!==2 && !returning && !pendingSeek && !manualUntil && !seekMotions.size && !dirty && !geometryDirty && !pendingSize) {
      idleTimer=setTimeout(wake,250);
      return;
    }
    rafId=requestAnimationFrame(tick);
  }
  rafId=requestAnimationFrame(tick);
}
