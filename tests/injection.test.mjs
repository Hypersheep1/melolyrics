/**
 * [INPUT]: page-source.mjs 生成的正式注入源码和可延迟挂载的页面。
 * [OUTPUT]: 验证模块启动失败后其余模块照常加载，同一错误只报告一次。验证等长替换、嵌套字体更新、分批读取与可见性恢复，以及 JS 与 CSS 来源。
 * [POS]: 覆盖已打开的页面和新文档的两条启动路径。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { documentSource } from '../src/page-source.mjs';

const source = documentSource('');
for (const delayed of [false,true]) {
  test((delayed ? '新文档' : '已打开的页面')+'按模块隔离错误，重入只报告一次', () => {
    const messages = [], visited = [], mounted = [];
    const window = {__neteaseTypography:true,__hlResizeGuard:true,hlModuleFailed:m=>messages.push(m)};
    const document = {
      head:{},body:delayed ? null : {},
      // 版本行模块在文档上监听点击。这里只记录延迟挂载的回调。
      addEventListener(type,cb) { if (type === 'DOMContentLoaded') mounted.push(cb); },
      getElementById(id) {
        visited.push(id);
        if (id === 'hl-playback-style') throw Error('test');
        return {};
      },
    };
    const context = {location:{protocol:'orpheus:'},window,document};
    runInNewContext(source,context);
    if (delayed) {
      assert.equal(visited.length,0);
      document.body = {};
      for (const start of mounted) start();
    }
    runInNewContext(source,context);
    assert.deepEqual(messages,['playback: Error: test']);
    assert.deepEqual([...window.__hlFailures],messages);
    assert.deepEqual(visited,['hl-playback-style','hl-motion-style','hl-backdrop-style',
      'hl-playback-style','hl-motion-style','hl-backdrop-style']);
  });
}

test('样式表等长替换后重新应用字体', () => {
  let scan;
  function rule(fontFamily) {
    const style={fontFamily,getPropertyPriority:()=>'',setProperty(_,value){this.fontFamily=value;}};
    return {type:1,selectorText:'.title',style,get cssText(){return '.title{font-family:'+style.fontFamily+'}';}};
  }
  const sheet={cssRules:[rule('Arial')]};
  const window={__hlResizeGuard:true};
  const context={window,location:{protocol:'orpheus:'},CSSRule:{STYLE_RULE:1},Element:class {},
    document:{body:{style:{}},head:{},styleSheets:[sheet],getElementById:()=>({}),addEventListener(){}},
    MutationObserver:class {observe(){}},setInterval(fn){scan=fn;}};
  runInNewContext(source,context);
  assert.match(sheet.cssRules[0].style.fontFamily,/system-ui/);
  sheet.cssRules[0]=rule('Helvetica');
  scan();
  assert.match(sheet.cssRules[0].style.fontFamily,/system-ui/);
  sheet.cssRules[0].style.fontFamily='Arial';
  scan();
  assert.match(sheet.cssRules[0].style.fontFamily,/system-ui/);
});

test('等长替换中间规则并修改嵌套声明时，定时扫描重新应用字体', () => {
  let scan;
  const style=fontFamily=>({fontFamily,getPropertyPriority:()=>'',setProperty(_,value){this.fontFamily=value;}});
  const rule=font=>({type:1,selectorText:'.title',style:style(font)});
  const nested=rule('monospace');
  const first={cssRules:[nested]}, last=rule('dolphin');
  const sheet={cssRules:[first,rule('Arial'),last]};
  const window={__hlResizeGuard:true};
  runInNewContext(source,{window,location:{protocol:'orpheus:'},CSSRule:{STYLE_RULE:1},Element:class {},
    document:{body:{style:{}},head:{},styleSheets:[sheet],getElementById:()=>({}),addEventListener(){}},
    MutationObserver:class {observe(){}},setInterval(fn){scan=fn;}});
  assert.match(sheet.cssRules[1].style.fontFamily,/system-ui/);
  sheet.cssRules.splice(1,1,rule('Helvetica'));
  nested.style.fontFamily='MiSans';
  scan();
  assert.deepEqual(sheet.cssRules.map(entry=>entry.style?.fontFamily ?? nested.style.fontFamily),
    ['system-ui, "PingFang SC", sans-serif','system-ui, "PingFang SC", sans-serif','dolphin']);
  assert.equal(sheet.cssRules[0],first);
  assert.equal(sheet.cssRules.at(-1),last);
});

function provenancePage({ late = false, legacy = false } = {}) {
  const sheets = new Map();
  const window = { addEventListener() {}, ...(legacy ? { __hlResizeGuard: true } : {}) };
  const ready = [];
  const body = { style: {} };
  if (legacy) sheets.set('hl-playback-style', { dataset: { controlsVersion: '5' }, textContent: '旧 CSS' });
  const document = { body: late ? null : body, readyState: late ? 'loading' : 'complete', styleSheets: [],
    head: { append: style => sheets.set(style.id, style) },
    getElementById: id => sheets.get(id),
    createElement: () => ({ dataset: {}, getContext: () => null }),
    addEventListener: (name, listener) => { if (name === 'DOMContentLoaded') ready.push(listener); },
    querySelectorAll: () => [],
  };
  const context = { window, document, location: { protocol: 'orpheus:' }, performance, Element: class {},
    MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} }, matchMedia: () => ({ addEventListener() {} }),
    setInterval() {}, requestAnimationFrame() {},
  };
  return {
    window, sheets,
    inject: (css, version) => runInNewContext(documentSource(css, version), context),
    ready() { document.body = body; for (const listener of ready.splice(0)) listener(); },
  };
}

test('首次注入记录各模块 JS 和样式来源，重注入只标记实际换过的 CSS', () => {
  for (const late of [false, true]) {
    const { inject, ready, window, sheets } = provenancePage({ late });
    inject('A', '1.0.5');
    ready();
    assert.deepEqual([...window.__hlFailures], []);
    assert.deepEqual({ ...window.__hlJsVersions }, {
      'resize-guard': '1.0.5', typography: '1.0.5', playback: '1.0.5',
      'update-notice': '1.0.5', 'lyric-motion': '1.0.5', backdrop: '1.0.5', 'whats-new': '1.0.5',
    });
    const playback = sheets.get('hl-playback-style');
    inject('B', '1.0.6');
    assert.equal(sheets.get('hl-playback-style'), playback);
    assert.equal(playback.textContent, 'B');
    assert.equal(playback.dataset.hlCssVersion, '1.0.6');
    assert.equal(sheets.get('hl-motion-style').dataset.hlCssVersion, '1.0.5');
    assert.equal(sheets.get('hl-backdrop-style').dataset.hlCssVersion, '1.0.5');
    assert(Object.values(window.__hlJsVersions).every(version => version === '1.0.5'));
    inject('B', '1.0.7');
    assert.equal(playback.dataset.hlCssVersion, '1.0.6');
    inject('来源缺失');
    assert.equal(playback.dataset.hlCssVersion, undefined);
    assert.equal(window.__hlJsVersions.playback, '1.0.5');
  }
});

test('旧页面混存时保留未知 JS，只追踪新安装的模块和实际换过的样式', () => {
  const { inject, window, sheets } = provenancePage({ legacy: true });
  const playback = sheets.get('hl-playback-style');
  inject('旧 CSS', '1.0.6');
  assert.equal(playback.dataset.hlCssVersion, undefined);
  assert.equal(window.__hlJsVersions?.playback, null);
  assert.equal(window.__hlJsVersions?.['resize-guard'], null);
  assert.equal(window.__hlJsVersions?.['lyric-motion'], '1.0.6');
  inject('新 CSS', '1.0.7');
  assert.equal(playback.dataset.hlCssVersion, '1.0.7');
  assert.equal(window.__hlJsVersions.playback, null);
  assert.equal(window.__hlJsVersions['lyric-motion'], '1.0.6');
});

test('样式先写入而模块初始化失败时，只标记 CSS 来源', () => {
  const { inject, window, sheets } = provenancePage();
  window.hlMenuRequest = () => { throw new Error('页面桥失败'); };
  inject('A', '1.0.6');
  assert.match(window.__hlFailures[0], /playback.*页面桥失败/);
  assert.equal(window.__hlJsVersions.playback, undefined);
  assert.equal(sheets.get('hl-playback-style').dataset.hlCssVersion, '1.0.6');
});

test('样式表定时检查分批读取，隐藏期间不读取并在恢复后继续', () => {
  let tick, visibility, reads=0;
  function rule(initial) {
    let fontFamily=initial;
    return {type:1,selectorText:'.title',style:{
      get fontFamily(){ reads++;return fontFamily; },
      set fontFamily(value){ fontFamily=value; },
      getPropertyPriority:()=>'',setProperty(_,value){ this.fontFamily=value; },
    }};
  }
  const rules=Array.from({length:5000},()=>rule(''));
  const nested=rule('dolphin, Arial');
  rules[4999]={cssRules:[nested]};
  const window={__hlResizeGuard:true};
  const document={hidden:false,body:{style:{}},head:{},styleSheets:[{cssRules:rules}],
    getElementById:()=>({}),addEventListener(name,fn){if(name==='visibilitychange') visibility=fn;}};
  runInNewContext(source,{window,document,location:{protocol:'orpheus:'},CSSRule:{STYLE_RULE:1},Element:class {},
    MutationObserver:class {observe(){}},setInterval(fn){tick=fn;return 1;},clearInterval(){tick=undefined;}});
  assert.equal(reads,5000);
  reads=0;
  const samples=[];
  for(let i=0;i<12;i++){const start=reads;tick();samples.push(reads-start);}
  assert.ok(samples.every(count=>count<=512), '单次定时读取数 '+samples.join(','));
  assert.ok(reads>=5000,'可见时有限时间内检查完整规则');
  rules[2500]=rule('Helvetica');
  nested.style.fontFamily='Arial';
  document.hidden=true;
  visibility();
  reads=0;
  for(let i=0;i<12;i++) tick?.();
  assert.equal(reads,0);
  assert.equal(nested.style.fontFamily,'Arial');
  document.hidden=false;
  visibility();
  for(let i=0;i<12;i++) tick();
  assert.match(rules[2500].style.fontFamily,/system-ui/);
  assert.match(nested.style.fontFamily,/system-ui/);
});
