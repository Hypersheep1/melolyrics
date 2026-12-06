/**
 * [INPUT]: 网易云音乐的页面结构、React 节点和播放状态接口。
 * [OUTPUT]: createHostAdapter 提供页面定位、状态读取、播放与播放页更新操作名、YRC 时间表解析与署名行标签白名单。
 * [POS]: 注入入口将同一份适配表传给播放控件、歌词和背景。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function createHostAdapter() {
  function fiber(node) {
    if (!node) return;
    const key = Object.keys(node).find(k => k.startsWith('__reactFiber') || k.startsWith('__reactInternal'));
    return node[key];
  }
  function storeOf(node) {
    for (let f = fiber(node); f; f = f.return) {
      const store = f.memoizedProps?.store || f.memoizedProps?.value?.store;
      if (store?.dispatch && store.getState) return store;
    }
  }
  function lyricTimings(data,normalize) {
    const credits=new Set(), lines=new Map();
    for(const source of [data.yrc?.lyric,data.lrc?.lyric]) {
      for(const record of (source||'').split('\n')) {
        if(record[0]!=='{') continue;
        try {
          const segments=JSON.parse(record).c;
          if(!Array.isArray(segments)) continue;
          const key=normalize(segments.map(segment=>segment.tx||'').join(''));
          if(key) credits.add(key);
        } catch { /* 忽略未完成的署名记录。 */ }
      }
    }
    for (const line of (data.yrc?.lyric || '').split('\n')) {
      const start = /^\[(\d+),\d+\]/.exec(line);
      if (!start) continue;
      const parts = [...line.matchAll(/\((\d+),(\d+),\d+\)([\s\S]*?)(?=\(\d+,\d+,\d+\)|$)/g)]
        .map(m=>({at:Number(m[1]),duration:Number(m[2]),text:m[3]}));
      if(!parts.length) continue;
      const key=normalize(parts.map(part=>part.text).join(''));
      if(!lines.has(key)) lines.set(key,[]);
      lines.get(key).push({start:Number(start[1]),parts});
    }
    return {credits,lines};
  }
  return {
    fiber, storeOf, lyricTimings, page:'[class^="VinylPageContainer_"]', layout:'[class^="VinylPageLayoutContainer_"]',
    cover:'[data-testid="tid_vinylcover_cover"] img', panel:'[class^="ScrollableLyricDisplayContainer_"]',
    list:'.area.lyric-mode ul.lyric', rail:'.slider-vinyl:not([data-hl-ghost])',
    lyrics:'async:lyric', seek:'playing/setPlayingPosition', resume:'playing/resume',
    volume:'playing/setVolume', mute:'playing/switchMute', mode:'playing/switchPlayingMode', translate:'setting/changeLyricMode',
    updateVinylPage:'page:vinylPage/onUpdate',
    resizeDelay:110,
    // 署名行的标签白名单。歌词舞台据此略去首尾署名，播放控件据此识别只有署名的歌词。
    creditLabel:/^\s*(?:作[词詞曲]|[词詞]曲|[编編][曲词詞]|制作人?|制作团队|制作统筹|混音(?:工程师)?|母带(?:工程师)?|录音(?:工程师)?|监制|出品人|演唱|人声|vocal(?:s)?|lyrics(?:\s+by)?|written\s+by|compos(?:er|ed\s+by)|produc(?:er|ed\s+by)|arrang(?:er|ed\s+by)|mixed\s+by|mastered\s+by)\s*[:：]/i,
  };
}
