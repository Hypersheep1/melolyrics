/**
 * [INPUT]: 播放布局提供当前封面，宿主页脚提供曲目标识，播放状态提供暂停与恢复。
 * [OUTPUT]: createPlaybackArtwork 同步控件封面、高清请求和封面动画。缺图或解码失败时清除图片，忽略迟到的旧请求。当前高清图解码失败后至多重试一次。Windows 在缺少 data-testid 时回退匹配封面容器图片。
 * [POS]: playback.mjs 在布局内创建封面实例。page-modules.mjs 序列化此工厂供页面注入。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function createPlaybackArtwork(art,layout,page,host) {
  const state={};
  const fallbackCover='[class^="VinylCoverContainer_"] [class^="Cover_"] img,.vinyl [class^="Cover_"] img,[class^="VoiceCoverContainer_"] img';
  function findCover() {
    return layout.querySelector(host.cover) || (host.windows ? layout.querySelector(fallbackCover) : null);
  }
  function isCurrent(image,url) {
    return art.isConnected && layout.hasAttribute('data-hl-layout') &&
      findCover()===image && image.complete && image.naturalWidth &&
      (image.currentSrc || image.src)===url;
  }
  function reset() {
    clearTimeout(state.swap);
    clearTimeout(state.retry);
    state.turn?.cancel();
    state.swap=state.turn=state.request=state.image=state.imageUrl=state.source=state.track=null;
    art.style.removeProperty('--hl-art-image');
  }
  function loadArtwork(image,url) {
    if(state.image!==image || state.imageUrl!==url) {
      state.image=image;
      state.imageUrl=url;
      state.source='url('+JSON.stringify(url)+')';
      clearTimeout(state.retry);
      state.requestSize=0;
      state.request=null;
    }
    const pixels=Math.min(art.clientWidth,art.clientHeight)*devicePixelRatio;
    const size=Math.min(2048,Math.ceil(pixels/128)*128);
    const thumbnail=/([?&]thumbnail=)\d+y\d+(?=&|$)/;
    if(!thumbnail.test(url) || size<=Math.max(state.requestSize,image.naturalWidth)) return;
    state.requestSize=size;
    const src=url.replace(thumbnail,(_,prefix)=>prefix+size+'y'+size);
    requestArtwork(image,url,src,true);
  }
  function requestArtwork(image,url,src,mayRetry) {
    clearTimeout(state.retry);
    const request=new Image();
    state.request=request;
    request.src=src;
    request.decode().then(()=>{
      if(state.request!==request || !isCurrent(image,url) || request.naturalWidth<image.naturalWidth) return;
      state.source='url('+JSON.stringify(request.src)+')';
      if(!state.swap) art.style.setProperty('--hl-art-image',state.source);
    }).catch(()=>{
      if(!mayRetry || state.request!==request || !isCurrent(image,url)) return;
      state.retry=setTimeout(()=>{
        if(state.request===request && isCurrent(image,url)) requestArtwork(image,url,src,false);
      },800);
    });
  }
  function currentCoverScale(art) {
    const transform=getComputedStyle(art).transform;
    return transform==='none'?1:new DOMMatrixReadOnly(transform).a;
  }
  function updatePlayback(playingState) {
    // 队列切换期间会短暂进入 Stop。只有 Pause 和 Playing 改变封面尺寸。
    if(playingState!==1 && playingState!==2) return;
    const paused=playingState===1;
    if(state.paused===paused) return;
    const initial=state.paused===undefined;
    state.paused=paused;
    const end=paused ? .73 : 1;
    const start=initial?end:currentCoverScale(art);
    state.turn?.cancel();
    art.toggleAttribute('data-hl-paused',paused);
    if(start===end || art.parentElement?.dataset.hlLayout!=='wide' ||
       matchMedia('(prefers-reduced-motion:reduce)').matches) return;
    // 暂停时收拢，恢复时越过原尺寸再回稳。
    const curve=paused
      ? [[0,0],[33,.045],[67,.17],[100,.32],[133,.47],[167,.61],[200,.72],[267,.86],[333,.93],[433,.975],[533,.99],[700,1]]
      : [[0,0],[33,.075],[67,.25],[100,.49],[133,.72],[167,.88],[200,.98],[233,1.045],[267,1.08],[300,1.09],[333,1.08],[400,1.05],[467,1.012],[533,.99],[600,.985],[767,1]];
    const duration=curve[curve.length-1][0];
    state.turn=art.animate(curve.map(([time,p])=>({
      offset:time/duration,transform:'scale('+(start+(end-start)*p)+')'
    })),{id:'hl-cover-playback',duration});
  }
  function sync() {
    const image = findCover();
    if(layout.dataset.hlLayout==='portrait' && state.turn?.id==='hl-cover-playback') state.turn.cancel();
    if (!image || (!image.getAttribute('src')?.trim() && !image.srcset.trim()) ||
       (image.complete && !image.naturalWidth)) {
      reset();
      return;
    }
    if (!image.complete) return;
    const url = image.currentSrc || image.src;
    const bar=page.querySelector('.page-footer #page_pc_mini_bar');
    let track;
    try { track=JSON.parse(bar?.getAttribute('data-log')||'{}').params?.s_cid; } catch {}
    loadArtwork(image,url);
    const changed=state.track && track && track!==state.track;
    if(track) state.track=track;
    if(changed && !state.paused && !matchMedia('(prefers-reduced-motion:reduce)').matches && layout.clientWidth) {
      const start=currentCoverScale(art);
      state.turn?.cancel();
      clearTimeout(state.swap);
      // 切歌时在谷底换图。四边关于中心对称。
      const samples=[[0,1],[33,.974],[66,.933],[100,.891],[166,.821],[233,.785],[333,.749],
        [466,.734],[533,.744],[600,.820],[666,.909],[733,.986],[800,1.021],[833,1.025],
        [900,1.019],[1000,1.006],[1066,1],[1133,.998],[1333,1]];
      state.turn=art.animate(samples.map(([time,scale])=>{
        const value=time<466 ? .734+(start-.734)*(scale-.734)/.266 : scale;
        return {offset:time/1333,transform:'scale('+value+')'};
      }),{duration:1333});
      state.swap=setTimeout(()=>{
        state.swap=null;
        if(isCurrent(image,url)) art.style.setProperty('--hl-art-image',state.source);
      },516);
    } else if(!state.swap) {
      art.style.setProperty('--hl-art-image',state.source);
    }
  }
  return {sync,updatePlayback,clear() {
    reset();
    state.paused=undefined;
    art.removeAttribute('data-hl-paused');
  }};
}
