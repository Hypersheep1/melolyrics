/**
 * [INPUT]: lyric-motion.mjs 传入原文片段、逐词时标和播放位置。仅有行时标时传入行起点。
 * [OUTPUT]: createWordEmphasis 返回当前行的填色与字形绘制函数。只有慢唱段发光，实唱越久光晕越强。
 * [POS]: 原文决定换行和字距。容器有尺寸后才缓存测量。连续波前决定颜色，独立的起落曲线决定字形姿态。慢唱段相邻字重叠升起，形成连续的波。
 *        中日韩快唱的连续单字合成一段：波前在每个字的起音处加速、字中放慢，字形快起软落并轻微回弹，唱得越久抬得越高。
 *        字素取末项使用 Chromium 91 支持的数组索引。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export function createWordEmphasis(layer, parts, lineStart, solidInk=false) {
  const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
  const clamp=x=>Math.max(0,Math.min(1,x));
  function ease(x) { const t=clamp(x); return t*t*(3-2*t); }
  // 快起软落，末尾约 3% 回弹。中日韩快唱用它给每个字一个起音。
  function attack(x) { const t=clamp(x)-1; return 1+1.9*t*t*t+.9*t*t; }
  if(!parts.length) {
    // 只有行时标时，整行按真实起点渐亮。暂停、恢复和回拖使用同一个时间。
    let previous;
    return time=>{
      const entry=reduced ? 1 : ease((time-lineStart)/180);
      if(previous===entry) return;
      previous=entry;
      layer.style.setProperty('--hl-entry',entry.toFixed(3));
    };
  }
  const segmenter=!reduced && typeof Intl.Segmenter==='function' && new Intl.Segmenter();
  const runs=[];
  const cjkOnly=/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{P}\p{Z}]+$/u;

  // 录屏长音在前段展开，最后的元音或尾字留出收音时间。
  function colorPhase(i,n,stretch) {
    const reference=[.035,.145,.266,.370,.645];
    const u=i/(n-1)*4,k=Math.min(3,Math.floor(u));
    const held=reference[k]+(reference[k+1]-reference[k])*(u-k);
    const regular=(i+.4)/n+Math.min(.07,.39/n)*(.42+.58*i/(n-1));
    return regular+(held-regular)*stretch;
  }
  function brightness(node, progress, directOpacity = false) {
    const alpha=(.35+.65*ease(progress)).toFixed(3);
    if(node.__hlAlpha!==alpha) {
      node.__hlAlpha=alpha;
      if(directOpacity) node.style.opacity=alpha;
      else node.style.setProperty('--hl-ink-alpha',alpha);
    }
  }
  // kind 取 slow、flow 或 word。slow 与 flow 共用一段原文和波前，只有 slow 发光。
  function makeRun(segments,kind) {
    const slow=kind==='slow',flow=kind==='flow',wave=kind!=='word';
    const span=document.createElement('span');
    span.className=wave?'hl-phrase':'hl-word';
    span.textContent=segments.map(p=>p.text).join('');
    layer.append(span);
    const start=segments[0].at,last=segments[segments.length-1],end=last.at+Math.max(1,last.duration);
    if(reduced) return {paint(time){
      const fill=time<=start?'dim':time>=end?'lit':'partial';
      if(span.dataset.fill!==fill) span.dataset.fill=fill;
      if(fill==='partial') {
        const progress=(time-start)/(end-start);
        if(solidInk) brightness(span,progress);
        else span.style.setProperty('--lit',(progress*100).toFixed(2)+'%');
      }
    }};
    let offset=0;
    const words=segments.map((part,index)=>{
      // 连写文字保留整词塑形。其余文字按字素切分，组合符和表情始终一起移动。
      const joined=/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{N}\p{M}\p{P}\p{Z}\p{S}]/u.test(part.text);
      const pieces=joined ? part.text.match(/\s+|\S+/gu) : segmenter ?
        Array.from(segmenter.segment(part.text),v=>v.segment) : Array.from(part.text);
      const glyphs=pieces.map(text=>{
        const begin=offset;
        offset+=text.length;
        return {text,begin,end:offset};
      });
      const duration=(segments[index+1]?.at ?? end)-part.at;
      const letters=glyphs.filter(g=>g.text.trim());
      const sustained=duration>=650 && letters.length>1 && duration/letters.length>=125;
      const stretch=ease((duration-1050)/2300);
      // 连唱段每个字升起约 2.4 个字距，与相邻字重叠，整句连成一道波。独立快词保持 165 毫秒的短促起跳。
      // 中日韩快唱只重叠约 1.5 个字，每个字保留自己的起音。
      const rise=flow ? Math.max(165,Math.min(450,1.5*duration/Math.max(1,letters.length))) :
        wave ? Math.max(165,Math.min(560,2.4*duration/Math.max(1,letters.length))) : Math.min(165,duration*.45);
      letters.forEach((g,i)=>{
        const s=letters.length>1?i/(letters.length-1):0;
        const phase=sustained ? colorPhase(i,letters.length,stretch) : .78*(i+.3)/letters.length;
        g.litAt=part.at+duration*phase;
        g.riseAt=flow ? Math.max(part.at,g.litAt-rise*.35) : wave ? Math.max(part.at,g.litAt-rise/2) : g.litAt;
        const delay=.86*s+(s*(.42+.16*s)-.86*s)*stretch;
        g.liftAt=part.at+(sustained?duration*delay:0);
      });
      const rest=part.restAfter ?? Math.max(0,(segments[index+1]?.at ?? end)-part.at-part.duration);
      const accent=duration>=2350 || (duration>=800 && rest>=450);
      const growth=accent ? .10+.065*ease((duration/Math.max(1,letters.length)-180)/470) : 0;
      // 光晕只属于慢唱段，强度与实唱时长成正比：450 毫秒起亮，2450 毫秒到顶。
      const glow=slow ? clamp((part.duration-450)/2000) : 0;
      // 唱得越久抬得越高：150 毫秒取 0.8 倍，600 毫秒及以上取 1.15 倍。
      const height=flow ? .8+.35*clamp((duration-150)/450) : 1;
      return {at:part.at,duration,glyphs,letters,sustained,growth,glow,rise,height};
    });
    const finish=Math.max(end,...words.flatMap(w=>w.letters.map(g=>Math.max(g.liftAt+w.duration*.82,g.riseAt+w.rise))));
    let times=[],positions=[],speeds=[],interval=0,previous,runWidth=0,featherWidth=0;

    function measure(box,font,leading) {
      const range=document.createRange(),node=span.firstChild,placements=[];
      let total=0,complete=true;
      for(const word of words) {
        word.left=total;
        for(const g of word.glyphs) {
          range.setStart(node,g.begin);range.setEnd(node,g.end);
          const rects=[...range.getClientRects()];
          g.left=total;
          for(const r of rects) total+=r.width;
          g.width=total-g.left;
          if(!g.text.trim()) continue;
          const r=rects[0];
          if(!r || rects.length!==1 || !r.width) {complete=false;continue;}
          g.x=r.left-box.left;g.y=r.top-box.top+(r.height-leading)/2;
          placements.push(g);
        }
        word.right=total;
      }
      if(!total || !complete) return ()=>{
        speeds=[];previous=undefined;
        delete span.dataset.drawn;
      };
      const cjk=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(node.data);
      const feather=Math.min(total*.48,font*(cjk ? .9 : .24));
      runWidth=total;featherWidth=feather;
      times=[];positions=[];interval=0;previous=undefined;
      function knot(t,x) {
        if(times.length && t<=times[times.length-1]) return;
        times.push(t);positions.push(x/total);
      }
      for(const w of words) {
        knot(w.at,w===words[0]?-feather:w.left);
        if(!w.sustained) continue;
        // 每个字只在字形中心落一个时标。波前在字间连续推进，不再冲过字形后停在字距里。
        for(const g of w.letters) knot(g.litAt,g.left+g.width/2);
        if(w===words[words.length-1]) knot(Math.min(end,w.letters[w.letters.length-1].litAt+160),total+feather);
      }
      knot(end,total+feather);
      // 单调三次插值在相邻时标共用切线。换词和跨字时保持连续速度。
      speeds=positions.map((x,i)=>{
        if(!i || i===positions.length-1) return 0;
        const a=times[i]-times[i-1],b=times[i+1]-times[i];
        const left=(x-positions[i-1])/a,right=(positions[i+1]-x)/b;
        if(!(left>0 && right>0)) return 0;
        const tangent=3*(a+b)/((a+2*b)/left+(2*a+b)/right);
        // 中日韩快唱在每个字的起音处加速 1.5 倍，字中放慢。上限 3 倍邻段斜率，保持单调不回退。
        return flow ? Math.min(1.5*tangent,3*Math.min(left,right)) : tangent;
      });
      return ()=>{
        span.style.setProperty('--hl-run-width',total+'px');
        span.style.setProperty('--hl-feather',(feather/total*100)+'%');
        for(const g of placements) {
          if(!g.ink) {
            g.ink=document.createElement('span');g.ink.className='hl-ink';
            g.ink.setAttribute('aria-hidden','true');g.ink.dataset.ink=g.text;
            span.append(g.ink);
          }
          g.ink.style.left=g.x+'px';g.ink.style.top=g.y+'px';
          g.ink.style.setProperty('--hl-ink-offset',-g.left+'px');
        }
        for(const w of words) {
          const lines=new Map();
          for(const g of w.letters) {
            g.line=Math.round(g.y/leading);
            const run=lines.get(g.line);
            if(run) {run.left=Math.min(run.left,g.x);run.right=Math.max(run.right,g.x+g.width);}
            else lines.set(g.line,{left:g.x,right:g.x+g.width});
          }
          for(const g of w.letters) {
            // 词首和词尾轻轻向外展开。实际换行后的两个片段各自保留中心。
            const line=lines.get(g.line),center=(line.left+line.right)/2;
            const pivot=g.width/2+.45*(center-g.x-g.width/2);
            g.ink.style.transformOrigin=pivot+'px 50%';
          }
        }
        span.dataset.drawn='';
      };
    }

    function paint(time) {
      const fill=time<=start?'dim':time>=end?'lit':'partial';
      if(span.dataset.fill!==fill) span.dataset.fill=fill;
      time=Math.max(start,Math.min(time,finish));
      if(previous===time) return;
      previous=time;
      if(!speeds.length) {
        if(fill==='partial') {
          if(solidInk) {brightness(span,(time-start)/(end-start));return;}
          const value=((time-start)/(end-start)*100)+'%';
          span.style.setProperty('--hl-front',value);span.style.setProperty('--lit',value);
        }
        return;
      }
      if(fill==='partial') {
        while(interval>0 && time<times[interval]) interval--;
        while(interval<times.length-2 && time>=times[interval+1]) interval++;
        const dt=times[interval+1]-times[interval],t=clamp((time-times[interval])/dt),u=1-t;
        const x=positions[interval]+(positions[interval+1]-positions[interval])*ease(t)
          +dt*t*u*(u*speeds[interval]-t*speeds[interval+1]);
        if(solidInk) {
          const front=x*runWidth;
          for(const w of words) for(const g of w.letters)
            brightness(g.ink,(front-g.left+featherWidth)/(g.width+2*featherWidth),true);
        } else span.style.setProperty('--hl-front',(x*100).toFixed(3)+'%');
      } else if(solidInk) {
        for(const w of words) for(const g of w.letters) {
          if(g.ink.__hlAlpha!==undefined) {
            g.ink.__hlAlpha=undefined;
            g.ink.style.opacity='';
          }
        }
      }
      for(const w of words) for(const g of w.letters) {
        // 放大与光晕共用一条起落包络。放大只给重音，光晕只给慢唱，两者各自取幅度。
        const age=(time-g.liftAt)/w.duration;
        const envelope=w.growth || w.glow ? ease(age/.40)*(1-ease((age-.43)/.39)) : 0;
        const swell=w.growth ? envelope : 0;
        const lifted=(flow ? attack : ease)((time-g.riseAt)/w.rise);
        if(g.lift===lifted && g.envelope===envelope) continue;
        g.lift=lifted;g.envelope=envelope;
        const y=-(.063*w.height*lifted+.016*swell),scale=1+w.growth*swell;
        const transform='translateY('+y.toFixed(4)+'em) scale('+scale.toFixed(4)+')';
        if(g.pose!==transform) {g.pose=transform;g.ink.style.transform=transform;}
        if(!w.glow) continue;
        const shine=(.24*w.glow*envelope*lifted).toFixed(3);
        if(g.shine===shine) continue;
        g.shine=shine;
        const litGlow=Number(shine)>0;
        if(solidInk) g.ink.toggleAttribute('data-glow',litGlow);
        g.ink.style.setProperty('--hl-halo',(envelope*(.08+.16*w.glow)).toFixed(3)+'em');
        g.ink.style.setProperty('--hl-glow',shine);
      }
    }
    return {measure,paint};
  }

  for(let start=0;start<parts.length;) {
    let end=start+1;
    while(end<parts.length) {
      const prev=parts[end-1],next=parts[end],gap=next.at-prev.at-prev.duration;
      const articulation=Math.max(80,Math.min(240,.35*Math.min(prev.duration,next.duration)));
      if(Math.abs(gap)>articulation || next.at<=prev.at) break;
      end++;
    }
    const phrase=parts.slice(start,end);
    const slow=!reduced && phrase.some((p,i)=>p.duration>=650 ||
      (i>0 && Math.min(p.duration,phrase[i-1].duration)>=300 && p.at+p.duration-phrase[i-1].at>=800));
    // 中日韩歌词通常一字一个时标。快唱的连续单字合成一段，否则每个字各自起跳，读起来一字一蹦。
    const flow=!slow && !reduced && phrase.length>1 && phrase.every(p=>cjkOnly.test(p.text));
    if(slow || flow) runs.push(makeRun(phrase,slow?'slow':'flow'));
    else for(const part of phrase) runs.push(makeRun([part],'word'));
    start=end;
  }
  let measuredWidth,measuredHeight,measuredFonts;
  return (time,width,height,fonts)=>{
    if(!reduced && (width!==measuredWidth || height!==measuredHeight || fonts!==measuredFonts)) {
      const box=layer.getBoundingClientRect();
      if(box.width && box.height) {
        const style=getComputedStyle(layer),font=parseFloat(style.fontSize),leading=parseFloat(style.lineHeight)||font*1.2;
        const placements=runs.map(run=>run.measure(box,font,leading));
        for(const place of placements) place();
        measuredWidth=width;measuredHeight=height;measuredFonts=fonts;
      }
    }
    for(const run of runs) run.paint(time);
  };
}
