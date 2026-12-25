// dark. A local viewer. No file data or filenames are stored.
const by=id=>document.getElementById(id);
const el=Object.fromEntries([...document.querySelectorAll('[id]')].map(n=>[n.id,n]));
const root=document.documentElement;
const label=(b,s)=>{b.title=s;b.setAttribute('aria-label',s)};
const icon=(b,s)=>b.querySelector('use').setAttribute('href','#'+s);
const clamp=(n,a,b)=>Math.min(Math.max(n,a),b);
// Shortcut hints are written with Mac symbols. Show Ctrl and Shift on other systems.
const isMac=/Mac|iPhone|iPad/.test(navigator.platform);
const keys=s=>isMac?s:s.replace(/⇧ ?⌘ ?/g,'Ctrl+Shift+').replace(/⌘ ?/g,'Ctrl+');
if(!isMac){
  for(const n of document.querySelectorAll('kbd,small'))n.textContent=keys(n.textContent);
  for(const n of document.querySelectorAll('[title*="⌘"],[aria-label*="⌘"]'))
    for(const a of ['title','aria-label'])if(n.hasAttribute(a))n.setAttribute(a,keys(n.getAttribute(a)));
}
let timer;
function note(message='',ms=3200){
  clearTimeout(timer);
  el.toast.textContent=message;
  el.toast.hidden=!message;
  if(message&&ms)timer=setTimeout(()=>note(),ms);
}
function readSetting(id,alt){
  try{return JSON.parse(localStorage.getItem('dark.'+id))??alt}catch{return alt}
}
function saveSetting(id,value){
  try{localStorage.setItem('dark.'+id,JSON.stringify(value))}catch{}
}
// Earlier copies stored settings under a misspelled prefix. Carry them over once.
try{
  for(const key of Object.keys(localStorage).filter(k=>k.startsWith('drak.'))){
    const next='dark.'+key.slice(5);
    if(localStorage.getItem(next)===null)localStorage.setItem(next,localStorage.getItem(key));
    localStorage.removeItem(key);
  }
}catch{}
function setLight(n,save=true){
  n=clamp(Math.round(n),20,100);
  el.brightness.value=n;
  el.brightness.setAttribute('aria-valuetext',n+'%');
  el.brightness.style.setProperty('--level',((n-20)*1.25)+'%');
  el.value.textContent=n+'%';
  root.style.setProperty('--paper',n/100);
  if(save)saveSetting('light',n);
}
setLight(+readSetting('light',100)||100,false);
el.brightness.oninput=()=>setLight(+el.brightness.value);
el.value.onclick=()=>setLight(100);

const res=JSON.parse(el.resources.textContent);
function bytes(encoded){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(encoded);
  const str=atob(encoded), data=new Uint8Array(str.length);
  for(let i=0;i<str.length;i++)data[i]=str.charCodeAt(i);
  return data;
}
class BundledData{
  async fetch({filename}){
    if(!Object.hasOwn(res,filename))throw new Error('Unavailable PDF resource');
    return bytes(res[filename]);
  }
}
let codeURL,classicURL;
async function getWorkerURL(){
  if(!el.decoder)return new URL('pdf.worker.js',location.href).href; // Browser extension build
  if(!codeURL){
    const stream=new Blob([bytes(el.decoder.textContent)]).stream().pipeThrough(new DecompressionStream('gzip'));
    const js=await new Response(stream).text();
    const script=code=>URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
    // Browsers refuse module workers on file:// pages, so the worker itself runs as a classic script.
    classicURL=script('"use strict";'+js.replaceAll('import.meta.url','self.location.href').replace(/export\s*\{[^{}]*\};?\s*$/,''));
    codeURL=script(js);
  }
  return codeURL;
}
// PDF.js cannot start its own worker from a file:// page. Without this it parses on the main thread and freezes the page.
async function startWorker(item){
  const url=await getWorkerURL();
  lib.GlobalWorkerOptions.workerSrc=url;
  let port,limit;
  try{
    port=classicURL?new Worker(classicURL):new Worker(url,{type:'module'});
    await new Promise((resolve,reject)=>{
      port.onmessage=resolve;port.onerror=reject;limit=setTimeout(reject,10000);
    });
    port.onmessage=port.onerror=null;
    item.port=port;item.worker=new lib.PDFWorker({port});
  }catch{port?.terminate()}
  finally{clearTimeout(limit)}
}
function stopWorker(item){
  item.worker?.destroy();item.port?.terminate();
  item.worker=item.port=null;
}
let bus,links,reader,lib,pdfReader;
let active=null,pending=null,ready=false;
function initialize(){
  if(pdfReader)return;
  lib=window.pdfjsLib;
  const {EventBus,PDFLinkService,PDFFindController,PDFViewer,LinkTarget}=window.pdfjsViewer;
  bus=new EventBus();
  links=new PDFLinkService({eventBus:bus,externalLinkTarget:LinkTarget.BLANK,externalLinkRel:'noopener noreferrer nofollow'});
  const findController=new PDFFindController({eventBus:bus,linkService:links});
  pdfReader=new PDFViewer({
    container:el.container,viewer:el.viewer,eventBus:bus,linkService:links,findController,
    downloadManager:new window.pdfjsViewer.DownloadManager(),
    annotationMode:lib.AnnotationMode.ENABLE_FORMS,annotationEditorMode:lib.AnnotationEditorType.DISABLE,
    enableAutoLinking:false,removePageBorders:true,enableDetailCanvas:true,maxCanvasPixels:12582912
  });
  links.setViewer(pdfReader);
  bus.on('pagesinit',()=>{
    if(!active||active.office)return;
    const n=active.resume;
    reader.currentScaleValue='auto';
    if(reader.currentScale>1)reader.currentScaleValue='1';
    if(n>1)reader.currentPageNumber=n;
    ready=true; refreshPage();refreshZoom();
    el.container.focus({preventScroll:true});
    reader.update();readyUI();
  });
  bus.on('pagechanging',refreshPage);
  bus.on('scalechanging',refreshZoom);
  bus.on('pagerendered',ev=>{
    if(ready&&!active?.office&&!ev.error)overlay(ev.pageNumber);
    if(ev.error)note('This page could not be displayed. Try another page.');
  });
  bus.on('updatefindmatchescount',ev=>matches(ev.matchesCount));
  bus.on('updatefindcontrolstate',ev=>{
    if(!el.query.value)el.count.textContent='';
    else if(ev.state===window.pdfjsViewer.FindState.NOT_FOUND)el.count.textContent='No matches';
    else if(ev.state===window.pdfjsViewer.FindState.PENDING)el.count.textContent='…';
    else matches(ev.matchesCount);
  });
}
function remember(){
  if(!active||!active.id||!ready)return;
  const recent=readSetting('pages',[]);
  const entries=Array.isArray(recent)?recent.filter(a=>a[0]!==active.id).slice(0,24):[];
  entries.unshift([active.id,reader.currentPageNumber]);
  saveSetting('pages',entries);
}
function refreshPage(){
  if(!reader?.pdfDocument)return;
  const n=reader.currentPageNumber;
  if(document.activeElement!==el.page)el.page.value=n;
  el.prev.disabled=rowStep(n,-1,reader.pagesCount)===rowStart(n);
  el.next.disabled=rowStep(n,1,reader.pagesCount)===rowStart(n);
  remember();highlightPage(true);
}
function refreshZoom(){
  el.selectHighlight.hidden=true;
  if(!reader?.pdfDocument)return;
  const zoom=Math.round(reader.currentScale*100);
  if(document.activeElement!==el.zoom)el.zoom.value=zoom+'%';
  el.smaller.disabled=zoom<=10;el.larger.disabled=zoom>=600;
  const wide=(paired?pairFit:reader.currentScaleValue)==='page-fit';
  icon(el.adjust,wide?'width':'fit');
  label(el.adjust,(wide?'Fit width':'Fit page')+' (W)');
}
function changePage(n){
  if(!ready)return;
  el.container.focus({preventScroll:true});
  if(Number.isInteger(n)){
    n=clamp(n,1,reader.pagesCount);
    if(paired&&pairFit)resizeSpread(n,true);
    else {reader.currentPageNumber=n;snapTo(n)}
  }
  refreshPage();
}
function step(dir){
  if(!ready)return;
  if(window.getSelection()?.isCollapsed===false)window.getSelection().removeAllRanges();
  changePage(rowStep(reader.currentPageNumber,dir,reader.pagesCount));
}
function scale(factor,origin){
  if(!ready||!Number.isFinite(factor))return;
  if(paired)pairFit='';
  const current=reader.currentScale;
  const target=clamp(current*factor,0.1,6);
  if(Math.abs(target-current)<.00001)return;
  reader.updateScale({scaleFactor:target/current,drawingDelay:180,origin:origin||null});
  refreshZoom();
}
function fit(){
  if(!ready)return;
  if(paired){
    pairFit=pairFit==='page-fit'?'page-width':'page-fit';resizeSpread(reader.currentPageNumber,true);return;
  }
  reader.currentScaleValue=reader.currentScaleValue==='page-fit'?'page-width':'page-fit';
  refreshZoom();
}
function rotate(dir=1){
  if(!ready)return;
  const n=reader.currentPageNumber;
  reader.pagesRotation=(reader.pagesRotation+360+dir*90)%360;
  if(paired)resizeSpread(n,true);
  refreshZoom();redraw();
  if(!el.rail.hidden&&tabName==='pages')populate(tabName);
}
function reflow(){
  el.selectHighlight.hidden=true;
  if(!ready)return;
  if(presenting){showSlide(returnView.n);return}
  if(paired){resizeSpread();reader.update();refreshZoom();return}
  const preset=reader.currentScaleValue;
  if(['auto','page-fit','page-width'].includes(preset))reader.currentScaleValue=preset;
  reader.update();refreshZoom();
}
window.addEventListener('resize',reflow);
el.prev.onclick=()=>step(-1);el.next.onclick=()=>step(1);
el.page.onfocus=()=>el.page.select();
el.page.onkeydown=ev=>{
  if(ev.key==='Enter'){
    const n=Number(el.page.value);
    changePage(Number.isInteger(n)&&n>0?n:reader.currentPageNumber);
  } else if(ev.key==='Escape')el.page.blur();
};
el.page.onblur=()=>{if(ready)el.page.value=reader.currentPageNumber};
el.smaller.onclick=()=>scale(1/1.2);
el.larger.onclick=()=>scale(1.2);
el.adjust.onclick=fit;
el.turn.onclick=()=>rotate();
el.container.addEventListener('wheel',ev=>{
  if(!ev.ctrlKey&&!ev.metaKey)return;
  ev.preventDefault();
  if(ev.deltaY)scale(Math.exp(-clamp(ev.deltaY,-28,28)/100),[ev.clientX,ev.clientY]);
},{passive:false});

function matches(m){
  el.count.textContent=m?.total&&el.query.value?(m.current+' / '+m.total):'';
}
function runSearch(again=false,previous=false){
  if(!ready)return;
  if(active.office){reader.find(again,previous);return}
  if(!el.query.value)el.count.textContent='';
  bus.dispatch('find',{source:el.findbar,type:again?'again':'',query:el.query.value,caseSensitive:false,entireWord:false,highlightAll:true,findPrevious:previous,matchDiacritics:false});
}
function openSearch(){
  if(!ready)return;
  el.findbar.hidden=false;el.query.focus();el.query.select();
  if(el.query.value)runSearch();
}
function closeSearch(clear=false){
  if(!el.findbar.hidden){
    el.findbar.hidden=true;
    if(reader instanceof OfficeView)reader.clear();
    else bus?.dispatch('findbarclose',{source:el.findbar});
    if(ready)el.container.focus({preventScroll:true});
  }
  if(clear){el.query.value='';el.count.textContent=''}
}
el.find.onclick=()=>el.findbar.hidden?openSearch():closeSearch();
el.dismiss.onclick=()=>closeSearch();
el.query.oninput=()=>runSearch();
el.query.onkeydown=ev=>{if(ev.key==='Enter')runSearch(true,ev.shiftKey)};
el.earlier.onclick=()=>runSearch(true,true);
el.later.onclick=()=>runSearch(true);

async function dispose(doc){
  if(!doc||doc.disposed)return;
  doc.disposed=true;
  clearTimeout(doc.slow);
  for(const url of doc.urls||[])URL.revokeObjectURL(url);
  try{await doc.task?.destroy()}catch{}
  stopWorker(doc);
}
function cancelPending(){
  if(!pending)return;
  const item=pending;pending=null;
  if(el.password.open)el.password.close('cancel');
  dispose(item);
}
function askPassword(item,callback,reason){
  if(item!==pending)return;
  note();
  el.password.querySelector('label').textContent=reason===lib.PasswordResponses.INCORRECT_PASSWORD?'Incorrect password. Try again.':'Enter the document password.';
  el.key.value='';
  clearTimeout(item.slow);
  el.password.returnValue='cancel';
  el.password.onclose=()=>{
    const key=el.key.value;el.key.value='';
    if(item!==pending)return;
    if(el.password.returnValue==='ok'){note('Opening PDF…',0);callback(key)}
    else cancelPending();
  };
  el.password.showModal();
}
el.cancel.onclick=()=>el.password.close('cancel');
function closeFile(){guard(closeNow)}
function closeNow(){
  cancelPending();remember();closeSearch(true);ready=false;resetUI();
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  const old=active;active=null;
  detach();
  dispose(old);
  el.bar.hidden=el.container.hidden=true;el.welcome.hidden=false;
  document.title='dark · Document reader';
  el.filename.textContent=el.filename.title='';
  note();
}
el.close.onclick=closeFile;
function choose(){el.picker.value='';el.picker.click()}
el.change.onclick=el.open.onclick=choose;
el.picker.onchange=()=>loadFile(el.picker.files[0]);
for(const kind of ['dragenter','dragover'])window.addEventListener(kind,e=>{
  if(!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();e.dataTransfer.dropEffect='copy';el.drop.hidden=false;
});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)el.drop.hidden=true});
window.addEventListener('drop',e=>{
  e.preventDefault();el.drop.hidden=true;
  if(document.querySelector('dialog[open]')||presenting)return;
  loadFiles(Array.from(e.dataTransfer.files));
});
// Extra files each get a new tab. The new tab says when it is ready, then receives its file.
const waiting=new Map();
let receiving=location.hash==='#receive'&&!!window.opener;
const tabOrigin=location.origin==='null'||location.protocol==='file:'?'*':location.origin;
function loadFiles(files){
  const list=files.filter(f=>formats.test(f.name)||f.type==='application/pdf');
  if(list.length<2){loadFile(list[0]||files[0]);return}
  if(!active&&!pending)loadFile(list.shift());
  let blocked=0;
  for(const file of list){
    const tab=window.open(location.href.split(/[?#]/)[0]+'#receive');
    if(tab)waiting.set(tab,file);else blocked++;
  }
  if(blocked)note('Allow pop-ups for this page to open '+blocked+' more '+(blocked===1?'file.':'files.'),0);
}
window.addEventListener('message',e=>{
  if(e.data==='dark:ready'&&waiting.has(e.source)){
    e.source.postMessage({darkFile:waiting.get(e.source)},tabOrigin);waiting.delete(e.source);
  }else if(receiving&&e.source===window.opener&&e.data?.darkFile instanceof File){
    receiving=false;window.opener=null;loadFile(e.data.darkFile);
  }
});
if(location.hash==='#receive')history.replaceState(null,'',location.href.split('#')[0]);
window.addEventListener('pagehide',remember);

let idle;
function showControls(){
  root.classList.remove('hide');clearTimeout(idle);
  if(document.fullscreenElement)idle=setTimeout(()=>root.classList.add('hide'),1700);
}
async function fullscreen(){
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await root.requestFullscreen();
  }catch{note('Full screen is unavailable in this window.')}
}
el.fullscreen.onclick=fullscreen;
document.addEventListener('fullscreenchange',()=>{
  const on=!!document.fullscreenElement;
  if(presenting&&!on)endShow();
  if(presenting){el.stage.focus({preventScroll:true});requestAnimationFrame(reflow);return}
  el.container.focus({preventScroll:true});
  icon(el.fullscreen,on?'collapse':'expand');
  label(el.fullscreen,on?'Exit full screen (Esc)':'Full screen (F)');
  showControls();requestAnimationFrame(reflow);
});
window.addEventListener('pointermove',e=>{
  if(document.fullscreenElement&&e.clientY<70)showControls();
});
el.bar.addEventListener('click',e=>{
  if(e.target.closest('button')&&document.fullscreenElement&&ready&&el.findbar.hidden)el.container.focus({preventScroll:true});
});
el.brightness.addEventListener('pointerup',()=>{
  if(ready)el.container.focus({preventScroll:true});
});
el.shortcuts.onclick=()=>el.help.showModal();
el.done.onclick=()=>el.help.close();
el.help.addEventListener('click',e=>{if(e.target===el.help){
 const r=el.help.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)el.help.close();
}});

// Bounded, read-only access to Office Compound File streams (MS-CFB).
const u16=(b,i)=>{if(i<0||i+2>b.length)throw new RangeError('Incomplete record');return b[i]+b[i+1]*256};
const u32=(b,i)=>u16(b,i)+65536*u16(b,i+2);
const utf16=b=>new TextDecoder('utf-16le').decode(b);
const utf8=b=>new TextDecoder().decode(b);
const western=b=>new TextDecoder('windows-1252').decode(b);
class FormatError extends Error {}
function rejectDoc(reason='This file is incomplete or uses an unsupported version.'){throw new FormatError(reason)}
function compound(b){
  if(b.length<512||u32(b,0)!==0xe011cfd0||u32(b,4)!==0xe11ab1a1)rejectDoc();
  const size=2**u16(b,30),limit=Math.floor(b.length/size)-1;
  if(![512,4096].includes(size)||u16(b,32)!==6||u32(b,44)>limit)rejectDoc();
  const sector=id=>{
    if(id>=limit)rejectDoc();
    return b.subarray((id+1)*size,(id+2)*size)
  };
  const fat=[],used=new Set();
  function eat(data,n){
    for(let i=0;i<n&&fat.length<u32(b,44);i+=4){
      const id=u32(data,i);
      if(id===0xffffffff)continue;
      if(used.has(id))rejectDoc();used.add(id);fat.push(sector(id));
    }
  }
  eat(b.subarray(76,512),436);
  for(let id=u32(b,68),n=0;n<u32(b,72)&&fat.length<u32(b,44)&&n<limit;n++){
    if(used.has(id))rejectDoc();used.add(id);
    const sec=sector(id);eat(sec,size-4);id=u32(sec,size-4);
  }
  let mini,small;
  function chain(first,bytes,short=false){
    const cap=short?64:size;
    const parts=[];let sum=0,id=first;
    if(bytes>b.length)rejectDoc();
    while(id<0xfffffffa&&sum<bytes){
      if(sum>b.length)rejectDoc();
      const block=short?small.subarray(id*64,(id+1)*64):sector(id);
      if(block.length!==cap)rejectDoc();
      parts.push(block);sum+=cap;
      id=short?u32(mini,id*4):u32(fat[Math.floor(id*4/size)],id*4%size);
    }
    const out=new Uint8Array(Math.min(bytes,sum));
    for(let i=0;i<parts.length;i++)out.set(parts[i].subarray(0,Math.min(cap,out.length-i*cap)),i*cap);
    return out;
  }
  const dir=chain(u32(b,48),b.length);
  if(dir.length<128||dir[66]!==5)rejectDoc();
  const streams=new Map(),queue=[u32(dir,76)],seen=new Set();
  while(queue.length){
    const idx=queue.pop(),i=idx*128;
    if(i+128>dir.length||seen.has(idx))continue;seen.add(idx);
    queue.push(u32(dir,i+68),u32(dir,i+72));
    if(dir[i+66]!==2)continue;
    const name=utf16(dir.subarray(i,i+Math.max(0,Math.min(64,u16(dir,i+64))-2)));
    streams.set(name,[u32(dir,i+116),u32(dir,i+120)]);
  }
  if(streams.has('EncryptedPackage')||streams.has('EncryptionInfo'))rejectDoc('Password-protected Office files cannot be opened here.');
  return name=>{
    if(!streams.has(name))return null;
    const [s,len]=streams.get(name),short=len<u32(b,56);
    if(short&&!mini){
      mini=chain(u32(b,60),u32(b,64)*size);
      small=chain(u32(dir,116),u32(dir,120));
    }
    return chain(s,len,short);
  };
}
function classicWord(get){
  const w=get('WordDocument');
  if(!w||w.length<128)rejectDoc();
  const flags=u16(w,10);
  if(flags&0x8100)rejectDoc('This Word document is password protected.');
  const tab=get(flags&512?'1Table':'0Table');
  const body=u32(w,76);
  let txt='';
  if(tab&&w.length>=426&&u16(w,2)>=193){
    const base=34+u16(w,32)*2, pairs=base+4+u16(w,base)*4;
    let p=u32(w,pairs+33*8);
    if(u32(w,pairs+33*8+4)>0){
      while(tab[p]===1)p+=3+u16(tab,p+1);
      if(tab[p]===2){
        const len=u32(tab,p+1),n=(len-4)/12;
        p+=5;
        if(!Number.isInteger(n)||p+len>tab.length||n>500000||body>20000000)rejectDoc();
        const pieces=[];
        for(let i=0;i<n;i++){
          const start=u32(tab,p+i*4),end=Math.min(body,u32(tab,p+(i+1)*4));
          if(start>=body)break;
          if(end<=start)continue;
          const fc=u32(tab,p+(n+1)*4+i*8+2),compressed=!!(fc&0x40000000);
          const off=(fc&0x3fffffff)/(compressed?2:1);
          const part=w.subarray(off,off+(end-start)*(compressed?1:2));
          pieces.push(compressed?western(part):utf16(part));
        }
        txt=pieces.join('');
      }
    }
  }
  if(!txt){
    const a=u32(w,24),end=u32(w,28);
    if(end<=a||end>w.length)rejectDoc();
    const s=w.subarray(a,end);
    txt=(body&&s.length===body*2)||s[1]===0&&s[3]===0?utf16(s):western(s);
  }
  // Fields nest: \x13 instruction \x14 result \x15. Only text outside every instruction is shown.
  const out=[],fields=[];
  for(const c of txt){
    if(c==='\x13')fields.push(true);
    else if(c==='\x14'){if(fields.length)fields[fields.length-1]=false}
    else if(c==='\x15')fields.pop();
    else if(!fields.includes(true))out.push(c);
  }
  return out.join('').replace(/\x07/g,'\t').replace(/\x0b/g,'\n').replace(/\x1e/g,'-').replace(/[\x00-\x06\x08\x0e-\x1f]/g,'').replace(/\r\n?/g,'\n');
}
// Rebuild the current slide sequence, skipping notes, deleted slides and master text.
function classicDeck(get){
  const data=get('PowerPoint Document'),user=get('Current User');
  if(!data)rejectDoc();
  if(user&&u32(user,12)===0xf3d1c4df)rejectDoc('This presentation is password protected.');
  let reads=0;
  function rec(i,end=data.length){
    if(i+8>end||++reads>600000)return null;
    const a=u16(data,i),b=i+8,e=b+u32(data,i+4);
    return e>end?null:{i,b,e,ver:a&15,instance:a>>4,type:u16(data,i+2)};
  }
  function list(t){
    const out=[];
    if(t)for(let p=t.b;p<t.e;){const r=rec(p,t.e);if(!r)break;out.push(r);p=r.e}
    return out;
  }
  function flatten(r,depth=0,arr=[]){
    if(depth>24)return arr;
    for(const x of list(r)){
      arr.push(x);
      if(x.ver===15||x.type===0xf00d)flatten(x,depth+1,arr);
    }
    return arr;
  }
  const refs=new Map();let docId=1;
  const checked=new Set();
  for(let off=user?.length>=20?u32(user,16):0;off&&off<data.length&&!checked.has(off);){
    checked.add(off);const ed=rec(off);
    if(!ed||ed.type!==4085||ed.e-ed.b<24)break;
    if(checked.size===1)docId=u32(data,ed.b+16);
    const d=rec(u32(data,ed.b+12));
    if(!d)break;
    for(let p=d.b;p+4<=d.e;){
      const code=u32(data,p),id=code&0xfffff,count=code>>>20;p+=4;
      for(let j=0;j<count&&p+4<=d.e;j++,p+=4)if(!refs.has(id+j))refs.set(id+j,u32(data,p));
    }
    off=u32(data,ed.b+8);
  }
  const top=list({b:0,e:data.length});
  const doc=refs.has(docId)?rec(refs.get(docId)):top.findLast(x=>x.type===1000);
  const outlines=list(doc).find(x=>x.type===4080&&x.instance===0);
  const decode=r=>(r.type===4000?utf16:western)(data.subarray(r.b,r.e)).replace(/[\r\v]/g,'\n').replace(/[\x00-\x08\x0e-\x1f]/g,'').trim();
  const isText=r=>r.type===4000||r.type===4008;
  const slides=[];let slide;
  for(const r of list(outlines)){
    if(r.type===1011){
      const id=u32(data,r.b);
      slide={record:refs.has(id)?rec(refs.get(id)):null,strings:[],images:[]};
      slides.push(slide);
    }else if(slide&&isText(r))slide.strings.push(decode(r));
  }
  const available=top.filter(r=>r.type===1006);
  if(!slides.length)for(const record of available)slides.push({record,strings:[],images:[]});
  if(!slides.length||slides.length>3000)rejectDoc();
  const pics=get('Pictures'),catalog=[];
  if(pics&&doc){
    const bstore=flatten(doc).find(r=>r.type===0xf001);
    for(const r of list(bstore)){
      if(r.type!==0xf007||r.e-r.b<36)continue;
      const off=u32(data,r.b+28);
      let img=null;
      if(off+8<pics.length){
        const end=Math.min(pics.length,off+8+u32(pics,off+4));
        for(let p=off+8;p<Math.min(off+56,end-4);p++){
          if(u32(pics,p)===0x474e5089||u16(pics,p)===0xd8ff){
            img=pics.subarray(p,end);break;
          }
        }
      }
      catalog.push(img);
    }
  }
  for(let i=0;i<slides.length;i++){
    const s=slides[i],r=s.record||(!refs.size?available[i]:null);
    const parts=flatten(r);
    for(const x of parts){
      if(isText(x))s.strings.push(decode(x));
      if(x.type===0xf00b)for(let j=0;j<x.instance&&x.b+6*j+6<=x.e;j++){
        const p=x.b+6*j;
        if((u16(data,p)&0x3fff)===260){
          const image=catalog[u32(data,p+2)-1];
          if(image&&!s.images.includes(image))s.images.push(image);
        }
      }
    }
    s.strings=[...new Set(s.strings.filter(Boolean))];
    delete s.record;
  }
  return slides;
}

// Office Open XML, read in memory. Only embedded resources are resolved.
const qAll=(node,tag)=>node?[...node.getElementsByTagNameNS('*',tag)]:[];
const first=(node,tag)=>node?.getElementsByTagNameNS('*',tag)[0];
const kids=(node,t)=>node?[...node.children].filter(x=>!t||x.localName===t):[];
const child=(n,t)=>kids(n,t)[0];
const attr=(n,key='val')=>n?.getAttribute(key)??n?.getAttribute('w:'+key)??undefined;
const rid=(n,key='id')=>n?.getAttribute('r:'+key)||[...(n?.attributes||[])].find(a=>a.localName===key&&a.namespaceURI?.includes('relationships'))?.value;
// Office writes some content twice: a modern version and a fallback. Use exactly one of them.
function altBranch(n){
  const choice=child(n,'Choice'),fallback=child(n,'Fallback');
  const hasImage=x=>first(x,'blip')||first(x,'imagedata');
  return !choice||hasImage(fallback)&&!hasImage(choice)?fallback:choice;
}
const expandAlt=list=>list.flatMap(n=>n.localName==='AlternateContent'?expandAlt(kids(altBranch(n))):[n]);
function unusedAlt(n){
  for(let a=n.closest('AlternateContent');a;a=a.parentElement?.closest('AlternateContent')){
    if(!altBranch(a)?.contains(n))return true;
  }
  return false;
}
const num=(x,d=0)=>x!=null&&Number.isFinite(+x)?+x:d;
const px=n=>n+'px', emu=n=>num(n)/9525, tw=n=>num(n)/15;
const truth=n=>n&&!['false','0','off','none'].includes(attr(n));
function tag(t,css={},text){
  const a=document.createElement(t);Object.assign(a.style,css);if(text!=null)a.textContent=text;return a;
}
function hex(v,alt=''){return /^[\da-f]{6}$/i.test(v||'')?'#'+v:alt}
function fontName(s){
  const n=String(s||'').replace(/[^\w \-\u0080-\uFFFF]/g,'').slice(0,80);
  return n?'"'+n+'", '+(/cambria|times|garamond|georgia/i.test(n)?'Georgia, serif':'Calibri, Arial, sans-serif'):'';
}
function parseXML(bytes){
  if(!bytes)return null;
  const src=bytes[0]===255?utf16(bytes):utf8(bytes);
  if(/<!DOCTYPE/i.test(src))rejectDoc();
  const d=new DOMParser().parseFromString(src,'application/xml');
  if(d.getElementsByTagName('parsererror').length)rejectDoc('This Office file contains unreadable XML.');
  return d.documentElement;
}
function resolvePart(from,path){
  if(!path||/^[a-z]+:|^\/\//i.test(path))return '';
  const parts=path.startsWith('/')?[]:from.split('/').slice(0,-1);
  for(const part of path.split('/')){
    if(part==='..')parts.pop();
    else if(part&&part!=='.')parts.push(part);
  }
  const s=parts.join('/');
  try{return decodeURIComponent(s)}catch{return s}
}
function bookArchive(b,owner){
  let end=b.length-22;
  while(end>=0&&end>=b.length-65558&&u32(b,end)!==0x06054b50)end--;
  if(end<0||end<b.length-65558)rejectDoc();
  const n=u16(b,end+10),entries=new Map(),xmls=new Map(),media=new Map(),relsCache=new Map();
  if(n>30000)rejectDoc('This Office file has too many components to preview.');
  let p=u32(b,end+16),total=0;
  for(let i=0;i<n;i++){
    if(u32(b,p)!==0x02014b50)rejectDoc();
    const name=utf8(b.subarray(p+46,p+46+u16(b,p+28)));
    entries.set(name,{at:u32(b,p+42),size:u32(b,p+24),packed:u32(b,p+20),method:u16(b,p+10)});
    if(u16(b,p+8)&1)rejectDoc('Password-protected Office files cannot be opened here.');
    p+=46+u16(b,p+28)+u16(b,p+30)+u16(b,p+32);
  }
  async function read(name){
    if(owner.disposed)throw new Error('Cancelled');
    const ent=entries.get(name);if(!ent)return null;
    const {at,size,packed,method}=ent;
    if(size>60000000||(total+=size)>400000000)rejectDoc('This file is too large for the offline reader.');
    if(u32(b,at)!==0x04034b50)rejectDoc();
    const off=at+30+u16(b,at+26)+u16(b,at+28);
    if(off+packed>b.length)rejectDoc();
    const entry=b.subarray(off,off+packed);
    if(method===0)return entry;
    if(method!==8)rejectDoc('This Office file uses unsupported compression.');
    const stream=new Blob([entry]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const out=new Uint8Array(size);let pos=0;
    const source=stream.getReader();
    for(let part=await source.read();!part.done;part=await source.read()){out.set(part.value,pos);pos+=part.value.length}
    if(pos!==size)rejectDoc();
    return out;
  }
  const xml=async name=>{
    if(!xmls.has(name))xmls.set(name,read(name).then(parseXML));
    return xmls.get(name);
  };
  async function rels(name){
    if(relsCache.has(name))return relsCache.get(name);
    const path=name.replace(/([^/]+)$/,'_rels/$1.rels');
    const links=new Map();
    for(const x of kids(await xml(path),'Relationship')){
      if(attr(x,'TargetMode')==='External')continue;
      const ref=resolvePart(name,attr(x,'Target'));
      if(ref&&entries.has(ref))links.set(attr(x,'Id'),ref);
    }
    relsCache.set(name,links);
    return links;
  }
  async function image(path){
    if(!path)return '';
    if(!media.has(path)){
      const mime=({png:'png',jpg:'jpeg',jpeg:'jpeg',gif:'gif',bmp:'bmp',svg:'svg+xml',webp:'webp',avif:'avif'})[path.split('.').pop().toLowerCase()];
      if(!mime){owner.omitted=true;return ''}
      media.set(path,read(path).then(b=>b?imageURL(owner,b,mime):''));
    }
    return media.get(path);
  }
  return {xml,rels,image,entries};
}
function imageURL(item,b,type){
  if(item.disposed)throw new Error('Cancelled');
  const url=URL.createObjectURL(new Blob([b],{type:'image/'+type}));item.urls.push(url);return url;
}
function surface(w,h){
  const paper=tag('article',{width:px(w),height:px(h)});
  paper.className='paper';
  return {paper,w,h};
}
function simpleText(text){
  if(!text.trim())rejectDoc('No readable text was found in this document.');
  if(text.length>12000000)rejectDoc('This document is too large to preview.');
  const blocks=[];
  for(const [i,page] of text.split('\f').entries()){
    if(i)blocks.push(null);
    for(const line of page.split('\n')){
      const title=blocks.length===0&&line.length<120;
      blocks.push(tag('p',{font:title?'600 28px/1.35 Arial':'18px/1.48 Georgia',marginBottom:title?'15px':'4px'},line||'\u00a0'));
      if(blocks.length>70000)rejectDoc('This document is too large to preview.');
    }
  }
  return blocks;
}
async function paginate(blocks,settings={}){
  const {w=816,h=1056,m=[80,80,80,80]}=settings;
  const rack=tag('div');rack.className='rack';document.body.append(rack);
  const pages=[];
  const room=h-m[0]-m[2];
  let flow;
  function nextPage(){
    if(pages.length>3500)rejectDoc('This document has too many pages to preview.');
    const page=surface(w,h);pages.push(page);
    const p=page.paper;p.classList.add('wordPage');
    p.style.padding=m.map(px).join(' ');
    flow=tag('div',{display:'flow-root'});p.append(flow);rack.append(p);
  }
  const overflow=()=>flow.offsetHeight>room+1;
  function insert(node,depth=0){
    if(!node||node.dataset.break==='before'){
      if(flow.childNodes.length)nextPage();
      if(!node)return;
    }
    flow.append(node);
    if(!overflow())return;
    if(flow.childNodes.length>1){node.remove();nextPage();flow.append(node)}
    if(!overflow())return;
    if(node.tagName==='TABLE'&&node.rows.length>1){
      const rows=[...node.rows];node.replaceChildren();let current=node;
      for(const row of rows){
        current.append(row);
        if(overflow()&&current.rows.length>1){
          row.remove();nextPage();current=node.cloneNode(false);flow.append(current);current.append(row);
        }
        if(overflow())grow();
      }
      return;
    }
    if(depth<160&&node.tagName==='P'&&node.textContent.length>32&&!node.querySelector('img')){
      const original=node.textContent,prev=node.cloneNode(true);
      let lo=0,hi=original.length;
      while(lo+1<hi){
        const mid=(lo+hi)>>1;node.textContent=original.slice(0,mid);
        if(overflow())hi=mid;else lo=mid;
      }
      const sp=original.lastIndexOf(' ',lo),cut=sp>lo*.7?sp+1:lo;
      if(cut>0){
        node.textContent=original.slice(0,cut);
        prev.textContent=original.slice(cut);nextPage();insert(prev,depth+1);return;
      }
      node.textContent=original;
    }
    grow();
  }
  function grow(){
    const last=pages.at(-1);
    last.h=flow.offsetHeight+m[0]+m[2]+2;last.paper.style.height=px(last.h);
  }
  try{
    nextPage();
    let i=0;
    for(const block of blocks){
      insert(block);
      if(++i%300===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(pages.length>1&&!flow.childNodes.length)pages.pop();
    return pages;
  }finally{rack.remove()}
}
function wordTextStyle(r){
  const s={};if(!r)return s;
  const f=child(r,'rFonts'),sz=attr(child(r,'sz')),color=hex(attr(child(r,'color')));
  if(f&&(attr(f,'ascii')||attr(f,'hAnsi')))s.fontFamily=fontName(attr(f,'ascii')||attr(f,'hAnsi'));
  if(sz)s.fontSize=px(clamp(num(sz)*2/3,5,220));
  if(color)s.color=color;
  for(const [n,prop,on,off] of [['b','fontWeight','700','400'],['i','fontStyle','italic','normal'],['u','textDecoration','underline','none'],['strike','textDecoration','line-through','none'],['caps','textTransform','uppercase','none']]){
    const f=child(r,n);if(f)s[prop]=truth(f)?on:off;
  }
  const shift=attr(child(r,'vertAlign'));
  if(shift&&shift!=='baseline'){s.verticalAlign=shift==='superscript'?'super':'sub';s.fontSize='0.75em'}
  const bg=attr(child(r,'highlight'));if(bg&&/^[a-z]+$/i.test(bg))s.backgroundColor=bg;
  if(truth(child(r,'vanish')))s.display='none';
  return s;
}
function wordParaStyle(r){
  const s={};if(!r)return s;
  const a=attr(child(r,'jc')),space=child(r,'spacing'),ind=child(r,'ind');
  if(a)s.textAlign=a==='both'?'justify':a;
  const bg=hex(attr(child(r,'shd'),'fill'));if(bg)s.backgroundColor=bg;
  if(space){
    if(attr(space,'before'))s.paddingTop=px(tw(attr(space,'before')));
    if(attr(space,'after'))s.paddingBottom=px(tw(attr(space,'after')));
    if(attr(space,'line'))s.lineHeight=attr(space,'lineRule')==='exact'?px(tw(attr(space,'line'))):String(clamp(num(attr(space,'line'))/200,1,4));
  }
  if(ind){
    // Set only what is given, so the rest is inherited from the paragraph style.
    const left=attr(ind,'left')??attr(ind,'start'),right=attr(ind,'right')??attr(ind,'end');
    const firstLine=attr(ind,'firstLine'),hanging=attr(ind,'hanging');
    if(left!==undefined)s.paddingLeft=px(tw(left));
    if(right!==undefined)s.paddingRight=px(tw(right));
    if(firstLine!==undefined||hanging!==undefined)s.textIndent=px(tw(firstLine)-tw(hanging));
  }
  return s;
}
function listNumber(n,format){
  let s=String(n);
  if(/Letter$/.test(format)&&n>0)s=String.fromCharCode(97+(n-1)%26).repeat(Math.ceil(n/26));
  else if(/Roman$/.test(format)&&n>0&&n<4000){
    s='';
    for(const [v,r] of [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']])
      while(n>=v){s+=r;n-=v}
  }else return s;
  return format.startsWith('upper')?s.toUpperCase():s;
}
async function modernWord(z,owner){
  const doc=await z.xml('word/document.xml'),body=first(doc,'body'),rels=await z.rels('word/document.xml');
  if(!body)rejectDoc();
  const sect=qAll(body,'sectPr').at(-1),pg=child(sect,'pgSz'),mar=child(sect,'pgMar');
  const w=clamp(tw(attr(pg,'w'))||816,360,2400),h=clamp(tw(attr(pg,'h'))||1056,400,3200);
  const m=['top','right','bottom','left'].map((x,i)=>clamp(tw(attr(mar,x)??1200),12,(i%2?w:h)*.35));
  const styleDoc=await z.xml('word/styles.xml'),styles=new Map(kids(styleDoc,'style').map(n=>[attr(n,'styleId'),n]));
  const def=first(styleDoc,'docDefaults'),base={...wordTextStyle(first(def,'rPr')),...wordParaStyle(first(def,'pPr'))};
  const styleCache=new Map();
  function style(id,depth=0){
    if(styleCache.has(id))return styleCache.get(id);
    const root=styles.get(id);if(!root||depth>12)return {};
    const value={...style(attr(child(root,'basedOn')),depth+1),...wordTextStyle(child(root,'rPr')),...wordParaStyle(child(root,'pPr'))};
    styleCache.set(id,value);return value;
  }
  const nums=await z.xml('word/numbering.xml'),numTypes=new Map(),patterns=new Map(),running=new Map();
  for(const n of kids(nums,'num'))numTypes.set(attr(n,'numId'),attr(child(n,'abstractNumId')));
  for(const a of kids(nums,'abstractNum'))for(const n of kids(a,'lvl'))patterns.set(attr(a,'abstractNumId')+'/'+attr(n,'ilvl'),n);
  function marker(n){
    const id=attr(child(n,'numId')),level=num(attr(child(n,'ilvl'))),lvl=patterns.get(numTypes.get(id)+'/'+level);
    if(!id||id==='0')return '';
    const counts=running.get(id)||[];if(level>12||level<0)return '•  ';
    counts.length=level+1;counts[level]=(counts[level]??(num(attr(child(lvl,'start')),1)-1))+1;
    running.set(id,counts);
    if(!lvl||attr(child(lvl,'numFmt'))==='bullet')return '•  ';
    return (attr(child(lvl,'lvlText'))||'%1.').replace(/%(\d)/g,(_,k)=>
      listNumber(counts[+k-1]??1,attr(child(patterns.get(numTypes.get(id)+'/'+(k-1)),'numFmt'))))+'  ';
  }
  const loads=[];
  async function paragraph(node){
    const pr=child(node,'pPr'),id=attr(child(pr,'pStyle'))||'Normal';
    const heading=/^heading([1-6])$/i.exec(id);
    const s={...base,...style('Normal'),...(heading?{fontSize:px(32-2*(+heading[1])),fontWeight:'600'}:{}),...style(id),...wordParaStyle(pr)};
    let p=tag('p',s);const blocks=[p];
    if(truth(child(pr,'pageBreakBefore')))p.dataset.break='before';
    const numbering=child(pr,'numPr')||first(styles.get(id),'numPr');
    const bullet=numbering&&marker(numbering);
    if(bullet){p.append(bullet);p.style.paddingLeft=px(clamp(25+num(attr(child(numbering,'ilvl')))*24,0,280));p.style.textIndent='-18px'}
    for(const run of qAll(node,'r')){
      if(run.closest('del,moveFrom')||unusedAlt(run))continue;
      const r=child(run,'rPr');
      const rs={...style(attr(child(r,'rStyle'))),...wordTextStyle(r)};
      for(const v of expandAlt(kids(run))){
        const k=v.localName;
        if(k==='t')p.append(tag('span',rs,v.textContent));
        else if(k==='tab')p.append('\t');
        else if(k==='br'&&attr(v,'type')==='page'){p=tag('p',s);p.dataset.break='before';blocks.push(p)}
        else if(k==='br'||k==='cr')p.append(tag('br'));
        else if(k==='noBreakHyphen')p.append('‑');
        else if(k==='sym'){const code=parseInt(attr(v,'char'),16);if(Number.isFinite(code))p.append(String.fromCharCode(code))}
        else if(['drawing','pict','object'].includes(k)){
          // Pictures inside a text box belong to that box's own runs.
          const own=t=>qAll(v,t).find(x=>{const box=x.closest('txbxContent');return !box||!v.contains(box)});
          const key=rid(own('blip'),'embed')||rid(own('imagedata'));
          const url=await z.image(rels.get(key));
          if(url){
            const img=tag('img',{maxWidth:'100%',maxHeight:px(h-m[0]-m[2]-8),objectFit:'contain',verticalAlign:'middle'});
            img.alt=attr(first(v,'docPr'),'descr')||'';
            const ex=first(v,'extent');
            if(ex)img.style.width=px(Math.min(emu(attr(ex,'cx'))||w,w-m[1]-m[3]));
            img.src=url;loads.push(img.decode().catch(()=>{owner.omitted=true}));p.append(img);
          }else if(!first(v,'txbxContent'))owner.omitted=true;
        }
      }
    }
    for(const bl of blocks)if(!bl.childNodes.length)bl.append('\u00a0');
    return blocks;
  }
  // Content controls and tracked insertions can wrap rows, cells and paragraphs.
  const unwrap=(node,...names)=>kids(node).flatMap(n=>names.includes(n.localName)?[n]:
    ['sdt','sdtContent','customXml','ins'].includes(n.localName)?unwrap(n,...names):[]);
  async function table(node,depth=0){
    const t=tag('table',{borderCollapse:'collapse',width:'100%',tableLayout:'fixed',marginBottom:'8px'});
    const grid=kids(child(node,'tblGrid'),'gridCol'),tot=grid.reduce((sum,c)=>sum+num(attr(c,'w')),0);
    for(const row of unwrap(node,'tr')){
      const tr=tag('tr');t.append(tr);let col=0;
      for(const cell of unwrap(row,'tc')){
        const pr=child(cell,'tcPr'),bg=hex(attr(child(pr,'shd'),'fill'));
        const td=tag('td',{padding:'5px 7px',verticalAlign:'top',border:'1px solid #b8c2ce',backgroundColor:bg});
        td.colSpan=clamp(num(attr(child(pr,'gridSpan')),1),1,100);
        if(tot)td.style.width=grid.slice(col,col+td.colSpan).reduce((sum,c)=>sum+num(attr(c,'w')),0)*100/tot+'%';
        col+=td.colSpan;
        for(const part of unwrap(cell,'p','tbl')){
          if(part.localName==='p')td.append(...await paragraph(part));
          else if(depth<12)td.append(await table(part,depth+1));
        }
        tr.append(td);
      }
    }
    return t;
  }
  const blocks=[];
  async function add(node,depth=0){
    if(depth>16)return;
    for(const n of kids(node)){
      if(owner.disposed)throw new Error('Cancelled');
      if(n.localName==='p')blocks.push(...await paragraph(n));
      else if(n.localName==='tbl')blocks.push(await table(n));
      else if(['sdt','sdtContent','customXml','ins'].includes(n.localName))await add(n,depth+1);
    }
  }
  await add(body);await Promise.all(loads);
  if(!blocks.length)rejectDoc('No readable pages were found.');
  return paginate(blocks,{w,h,m});
}

// Display PowerPoint slide surfaces in presentation order.
function themePalette(root){
  const palette={dk1:'#000000',lt1:'#ffffff',dk2:'#203864',lt2:'#e7e6e6',accent1:'#4472c4',accent2:'#ed7d31',accent3:'#a5a5a5',accent4:'#ffc000',accent5:'#5b9bd5',accent6:'#70ad47'};
  for(const n of kids(first(root,'clrScheme'))){
    const c=n.firstElementChild;
    const v=hex(attr(c,'lastClr')||attr(c));if(v)palette[n.localName]=v;
  }
  return palette;
}
function slideColor(fill,palette,fallback=''){
  if(!fill)return fallback;
  const n=['srgbClr','sysClr','schemeClr','prstClr'].includes(fill.localName)?fill:fill.firstElementChild;
  if(!n)return fallback;
  const v=attr(n);
  let color=n.localName==='schemeClr'?palette[v]:hex(attr(n,'lastClr')||v);
  if(!color&&n.localName==='prstClr'&&/^[a-zA-Z]+$/.test(v))color=v;
  if(!color)return fallback;
  if(color[0]!=='#')return color;
  let rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)),alpha=1;
  for(const op of kids(n)){
    const a=num(attr(op))/100000;
    if(op.localName==='alpha')alpha=a;
    else if(['shade','lumMod'].includes(op.localName))rgb=rgb.map(x=>x*a);
    else if(op.localName==='tint')rgb=rgb.map(x=>x*a+255*(1-a));
    else if(op.localName==='lumOff')rgb=rgb.map(x=>x+a*255);
  }
  return 'rgba('+rgb.map(x=>clamp(Math.round(x),0,255)).join(',')+','+alpha+')';
}
function fillOf(n,pal,fallback=''){
  if(!n)return fallback;
  if(child(n,'noFill'))return 'transparent';
  const gradient=child(n,'gradFill');
  if(gradient){
    const stops=qAll(gradient,'gs').map(s=>slideColor(s,pal,'transparent')+' '+num(attr(s,'pos'))/1000+'%');
    if(stops.length>1)return 'linear-gradient('+(90+num(attr(child(gradient,'lin'),'ang'))/60000)+'deg,'+stops.join(',')+')';
  }
  return slideColor(child(n,'solidFill'),pal,fallback);
}
function runPpt(pr,pal){
  const out={};if(!pr)return out;
  if(attr(pr,'sz'))out.fontSize=px(clamp(num(attr(pr,'sz'))/75,4,320));
  const f=attr(child(pr,'latin'),'typeface');
  if(f&&!f.startsWith('+'))out.fontFamily=fontName(f);
  for(const [a,key,y,n] of [['b','fontWeight','700','400'],['i','fontStyle','italic','normal']]){
    if(attr(pr,a)!=null)out[key]=['1','true'].includes(attr(pr,a))?y:n;
  }
  const col=slideColor(child(pr,'solidFill'),pal);if(col)out.color=col;
  if(attr(pr,'u'))out.textDecoration=attr(pr,'u')==='none'?'none':'underline';
  if(attr(pr,'baseline'))out.verticalAlign=num(attr(pr,'baseline'))/1000+'%';
  return out;
}
function shapeBox(xf,def){
  const o=child(xf,'off'),e=child(xf,'ext');
  if(!o||!e)return def;
  return [emu(attr(o,'x')),emu(attr(o,'y')),emu(attr(e,'cx')),emu(attr(e,'cy'))];
}
const isTitle=t=>t==='title'||t==='ctrTitle';
function phNode(n){return first(n,'ph')}
function phMatch(n,tree){
  const ph=phNode(n);if(!ph||!tree)return;
  const type=attr(ph,'type')||'body',idx=attr(ph,'idx')||'0';
  const phs=kids(tree,'sp').filter(a=>phNode(a));
  return phs.find(a=>(attr(phNode(a),'idx')||'0')===idx&&(!attr(ph,'type')||attr(phNode(a),'type')===type))
    ||phs.find(a=>attr(phNode(a),'type')===type||isTitle(type)&&isTitle(attr(phNode(a),'type')))
    ||phs.find(a=>attr(phNode(a),'idx')===idx);
}
function pptParagraphs(box,node,ctx,chain,kind){
  const title=isTitle(kind),{pal,master,index}=ctx;
  const text=child(node,'txBody'),styleName=title?'titleStyle':kind?'bodyStyle':'otherStyle';
  if(!text)return;
  const baseProps=chain.map(x=>child(child(x,'txBody'),'bodyPr')).filter(Boolean);
  const readBox=(k,def)=>baseProps.map(p=>attr(p,k)).filter(v=>v!==undefined).at(-1)??def;
  const anchor=readBox('anchor',title?'ctr':'t');
  const inner=tag('div',{position:'absolute',inset:'0',display:'flex',flexDirection:'column',
    justifyContent:({ctr:'safe center',b:'safe end'})[anchor]||'flex-start',
    padding:['tIns','rIns','bIns','lIns'].map((n,i)=>px(emu(readBox(n,i%2?91440:45720)))).join(' '),
    boxSizing:'border-box',color:slideColor(child(child(node,'style'),'fontRef'),pal,pal.tx1),
    fontSize:px(title?42:24),fontFamily:'Calibri, Arial, sans-serif',overflowWrap:'anywhere',lineHeight:'1.16'});
  box.append(inner);
  const content=tag('div',{flex:'none',width:'100%'});content.className='slideText';inner.append(content);
  let numList=0;
  for(const para of kids(text,'p')){
    const pr=child(para,'pPr'),level=clamp(num(attr(pr,'lvl')),0,8),levelName='lvl'+(level+1)+'pPr';
    const props=[child(first(master,styleName),levelName),...chain.map(x=>child(child(child(x,'txBody'),'lstStyle'),levelName)),pr].filter(Boolean);
    const paraStyle={whiteSpace:'pre-wrap',margin:'0',textAlign:kind==='ctrTitle'?'center':'left'};
    let bullet='',indent=0,hang=0;
    for(const prop of props){
      Object.assign(paraStyle,runPpt(child(prop,'defRPr'),pal));
      const alg=attr(prop,'algn');
      if(alg)paraStyle.textAlign=({ctr:'center',r:'right',just:'justify'})[alg]||'left';
      if(attr(prop,'marL')!=null)indent=emu(attr(prop,'marL'));
      if(attr(prop,'indent')!=null)hang=emu(attr(prop,'indent'));
      if(child(prop,'buNone'))bullet='';
      if(child(prop,'buChar')){const v=attr(child(prop,'buChar'),'char')||'•';bullet=/[\uF000-\uF8FF]/.test(v)?'•':v}
      if(child(prop,'buAutoNum'))bullet='__auto';
      for(const [n,k] of [['spcBef','marginTop'],['spcAft','marginBottom'],['lnSpc','lineHeight']]){
        const gap=child(prop,n)?.firstElementChild;
        if(gap)paraStyle[k]=gap.localName==='spcPts'?px(num(attr(gap))/75):num(attr(gap))/100000+(k==='lineHeight'?'':'em');
      }
    }
    if(bullet==='__auto')bullet=(++numList)+'.';
    if(bullet){indent=Math.max(indent,20+level*20);hang=hang||-19}
    paraStyle.paddingLeft=px(indent);paraStyle.textIndent=px(Math.max(-indent,hang));
    const p=tag('p',paraStyle);let has=false;
    for(const run of kids(para)){
      if(run.localName==='br'){p.append(tag('br'));continue}
      if(!['r','fld'].includes(run.localName))continue;
      const t=attr(run,'type')==='slidenum'?String(index):child(run,'t')?.textContent;
      if(!t)continue;
      if(bullet&&!has)p.append(bullet+'\u00a0\u00a0');
      has=true;p.append(tag('span',runPpt(child(run,'rPr'),pal),t));
    }
    if(!p.childNodes.length){Object.assign(p.style,runPpt(child(para,'endParaRPr'),pal));p.append('\u00a0')}
    content.append(p);
  }
}
async function slidePicture(box,fill,path,ctx){
  const key=rid(first(fill,'blip'),'embed');
  if(!key)return;
  const url=await ctx.z.image((await ctx.z.rels(path)).get(key));
  if(!url){ctx.owner.omitted=true;return}
  const crop=child(fill,'srcRect'),edges=['l','t','r','b'].map(x=>num(attr(crop,x))/100000);
  const [l,t,r,b]=edges,fx=1/Math.max(.02,1-l-r),fy=1/Math.max(.02,1-t-b);
  const wrap=tag('div',{position:'absolute',inset:'0',overflow:'hidden',borderRadius:'inherit'});
  const img=tag('img',{position:'absolute',left:-l*fx*100+'%',top:-t*fy*100+'%',width:100*fx+'%',height:100*fy+'%'});
  img.alt='';img.loading='lazy';img.onerror=()=>{img.hidden=true;ctx.owner.omitted=true};img.src=url;wrap.append(img);box.append(wrap);
}
function pptTable(root,box,ctx){
  const t=tag('table',{borderCollapse:'collapse',width:'100%',height:'100%',tableLayout:'fixed',fontFamily:'Arial, sans-serif'});
  const cols=kids(child(root,'tblGrid'),'gridCol'),sum=cols.reduce((a,c)=>a+num(attr(c,'w')),0);
  const colg=tag('colgroup');for(const c of cols)colg.append(tag('col',{width:num(attr(c,'w'))*100/(sum||1)+'%'}));
  t.append(colg);
  for(const row of kids(root,'tr')){
    const tr=tag('tr',{height:px(emu(attr(row,'h')))});t.append(tr);
    for(const cell of kids(row,'tc')){
      if(attr(cell,'hMerge')==='1'||attr(cell,'vMerge')==='1')continue;
      const td=tag('td',{border:'1px solid #9caab5',padding:'4px 8px',fontSize:'18px',background:fillOf(child(cell,'tcPr'),ctx.pal,'#ffffff')});
      td.colSpan=num(attr(cell,'gridSpan'),1);td.rowSpan=num(attr(cell,'rowSpan'),1);
      for(const para of kids(child(cell,'txBody'),'p')){
        const line=tag('p',{margin:'0'});
        for(const r of kids(para,'r'))line.append(tag('span',runPpt(child(r,'rPr'),ctx.pal),child(r,'t')?.textContent||''));
        td.append(line);
      }
      tr.append(td);
    }
  }
  box.append(t);
}
async function drawShapes(parent,tree,path,ctx,background=false,depth=0){
  if(depth>20)rejectDoc();
  for(const n of expandAlt(kids(tree))){
    const kind=n.localName;
    if(!['sp','pic','cxnSp','graphicFrame','grpSp'].includes(kind))continue;
    if(background&&phNode(n)||attr(first(n,'cNvPr'),'hidden')==='1')continue;
    const layout=background?null:phMatch(n,ctx.layoutTree),master=background?null:phMatch(layout||n,ctx.masterTree);
    const chain=[master,layout,n].filter(Boolean);
    const role=attr(phNode(n),'type')||attr(phNode(layout),'type')||(phNode(n)?'body':'');
    const pr=child(n,kind==='grpSp'?'grpSpPr':'spPr');
    const xf=child(pr,'xfrm')||child(n,'xfrm')||first(layout,'xfrm')||first(master,'xfrm');
    const fallback=isTitle(role)?[ctx.w*.06,ctx.h*.06,ctx.w*.88,ctx.h*.17]:[ctx.w*.065,ctx.h*.25,ctx.w*.87,ctx.h*.66];
    const [x,y,w,h]=shapeBox(xf,fallback);
    const rot=num(attr(xf,'rot'))/60000;
    const box=tag('div',{position:'absolute',left:px(x),top:px(y),width:px(Math.max(1,w)),height:px(Math.max(1,h)),
      boxSizing:'border-box',transform:'rotate('+rot+'deg) scale('+(attr(xf,'flipH')==='1'?-1:1)+','+(attr(xf,'flipV')==='1'?-1:1)+')'});
    parent.append(box);
    if(kind==='grpSp'){
      const offset=child(xf,'chOff'),size=child(xf,'chExt');
      const sx=w/(emu(attr(size,'cx'))||w||1),sy=h/(emu(attr(size,'cy'))||h||1);
      const inner=tag('div',{position:'absolute',left:px(-emu(attr(offset,'x'))*sx),top:px(-emu(attr(offset,'y'))*sy),transformOrigin:'0 0',transform:'scale('+sx+','+sy+')'});
      box.append(inner);await drawShapes(inner,n,path,ctx,background,depth+1);continue;
    }
    if(kind==='graphicFrame'){
      const table=first(n,'tbl');
      if(table)pptTable(table,box,ctx);
      else{
        const chart=first(n,'chart'),rel=rid(chart)||rid(first(n,'relIds'),'dm');
        const chartDoc=rel&&await ctx.z.xml((await ctx.z.rels(path)).get(rel));
        const series=qAll(chartDoc,'ser');
        const table=tag('div',{padding:'10px',font:'18px/1.4 Arial',color:ctx.pal.tx1,whiteSpace:'pre-wrap'});
        for(const s of series){
          const names=qAll(first(s,'cat'),'pt').map(a=>a.textContent);
          const values=qAll(first(s,'val'),'pt').map(a=>a.textContent);
          table.append(tag('b',{},first(first(s,'tx'),'v')?.textContent||''),tag('div',{},values.map((v,i)=>(names[i]||'')+'  '+v).join('    ')));
        }
        if(!series.length)table.textContent=qAll(chartDoc,'t').map(v=>v.textContent).join('  ');
        box.append(table);ctx.owner.omitted=true;
      }
      continue;
    }
    const style=child(n,'style'),fillref=child(style,'fillRef');
    const bg=fillOf(pr,ctx.pal,num(attr(fillref,'idx'))?slideColor(fillref,ctx.pal):'');
    const geo=attr(child(pr,'prstGeom'),'prst');
    if(bg)box.style.background=bg;
    if(geo==='ellipse')box.style.borderRadius='50%';
    if(geo==='roundRect')box.style.borderRadius=px(Math.min(w,h)/7);
    if(geo==='triangle')box.style.clipPath='polygon(50% 0,100% 100%,0% 100%)';
    if(geo==='diamond')box.style.clipPath='polygon(50% 0,100% 50%,50% 100%,0 50%)';
    const ln=child(pr,'ln'),line=fillOf(ln,ctx.pal,'');
    if(kind==='cxnSp'||geo==='line'){
      box.style.background=line||slideColor(child(style,'lnRef'),ctx.pal,'#354253');
      box.style.clipPath='polygon(0 0, 0 2px, calc(100% - 2px) 100%, 100% 100%, 100% calc(100% - 2px), 2px 0)';
      if(w<3||h<3)box.style.clipPath='none';
    }else if(line&&line!=='transparent'&&!line.startsWith('linear'))box.style.border=px(Math.max(.6,emu(attr(ln,'w'))))+' solid '+line;
    const pic=child(n,'blipFill')||child(pr,'blipFill');
    if(pic)await slidePicture(box,pic,path,ctx);
    pptParagraphs(box,n,ctx,chain,role);
  }
}
async function modernSlides(z,owner){
  const file='ppt/presentation.xml',pres=await z.xml(file),links=await z.rels(file);
  const sz=child(pres,'sldSz'),w=clamp(emu(attr(sz,'cx'))||1280,280,4200),h=clamp(emu(attr(sz,'cy'))||720,200,4000);
  let names=kids(child(pres,'sldIdLst'),'sldId').map(k=>links.get(rid(k)));
  if(!names.length)names=[...z.entries.keys()].filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  if(!names.length||names.length>3000)rejectDoc();
  const pages=[];
  async function linked(from,re){
    if(!from)return;
    return [...(await z.rels(from)).values()].find(s=>re.test(s));
  }
  for(const name of names){
    if(owner.disposed)throw new Error('Cancelled');
    const slide=await z.xml(name);if(!slide)rejectDoc('A slide is missing from this presentation.');
    const lp=await linked(name,/\/slideLayouts\//),mp=await linked(lp,/\/slideMasters\//),tp=await linked(mp,/\/theme\//);
    const layout=await z.xml(lp),master=await z.xml(mp),theme=await z.xml(tp||'ppt/theme/theme1.xml');
    const pal=themePalette(theme);
    const map=first(slide,'overrideClrMapping')||first(layout,'overrideClrMapping')||first(master,'clrMap');
    for(const [k,v] of Object.entries({tx1:'dk1',tx2:'dk2',bg1:'lt1',bg2:'lt2'}))pal[k]=pal[attr(map,k)||v]||pal[v];
    const page=surface(w,h);page.paper.classList.add('deckPage');pages.push(page);
    const ctx={z,pal,w,h,owner,master,layoutTree:first(layout,'spTree'),masterTree:first(master,'spTree'),index:pages.length};
    for(const [root,path] of [[slide,name],[layout,lp],[master,mp]]){
      const bg=child(first(root,'cSld'),'bg');if(!bg)continue;
      const pr=child(bg,'bgPr');
      page.paper.style.background=fillOf(pr,pal,slideColor(child(bg,'bgRef'),pal,pal.bg1));
      if(child(pr,'blipFill'))await slidePicture(page.paper,child(pr,'blipFill'),path,ctx);
      break;
    }
    if(attr(slide,'showMasterSp')!=='0'&&attr(layout,'showMasterSp')!=='0')await drawShapes(page.paper,ctx.masterTree,mp,ctx,true);
    await drawShapes(page.paper,ctx.layoutTree,lp,ctx,true);
    await drawShapes(page.paper,first(slide,'spTree'),name,ctx);
    if(pages.length%10===0)await new Promise(r=>setTimeout(r,0));
  }
  const stage=tag('div');stage.className='rack';document.body.append(stage);
  try{
    for(const {paper} of pages)stage.append(paper);
    for(const node of stage.querySelectorAll('.slideText')){
      const box=node.parentNode,st=getComputedStyle(box);
      const ah=box.clientHeight-parseFloat(st.paddingTop)-parseFloat(st.paddingBottom);
      if(ah>20&&node.offsetHeight>ah*1.05){
        const s=clamp(ah/node.offsetHeight,.5,1);node.style.zoom=s;
      }
    }
  }finally{stage.remove()}
  return pages;
}
function basicSlides(source,item){
  const list=source.map(({strings,images},i)=>{
    const page=surface(1120,700);
    page.paper.classList.add('basicSlide');
    const row=tag('div',{display:'flex',alignItems:'flex-start',gap:'28px'});
    const content=tag('div',{flex:'1',minWidth:'0'});row.append(content);
    const [heading,...rest]=strings.join('\n').split(/\n+/g).map(s=>s.trim()).filter(Boolean);
    if(heading)content.append(tag('h2',{},heading));
    for(const s of rest)content.append(tag('p',{},s));
    if(images.length){
      const wrap=tag('div',{width:heading?'42%':'100%'});
      for(const b of images){
        const img=tag('img',{maxWidth:'100%',maxHeight:'500px',display:'block',margin:'0 auto 12px'});
        img.src=imageURL(item,b,b[0]===137?'png':'jpeg');wrap.append(img);
      }
      row.append(wrap);
    }
    if(!heading&&!images.length)content.append(tag('p',{},'No text or supported image on this slide.'));
    page.paper.append(row,tag('small',{},String(i+1)));
    return page;
  });
  const stage=tag('div');stage.className='rack';document.body.append(stage);
  try{
    for(const page of list)stage.append(page.paper);
    for(const page of list){
      const row=page.paper.firstChild;
      if(row.offsetHeight>560)row.style.zoom=Math.max(.58,560/row.offsetHeight);
      if(row.offsetHeight*.58>560){page.h=Math.ceil(row.offsetHeight*.58+150);page.paper.style.height=px(page.h)}
    }
  }finally{stage.remove()}
  return list;
}

const formats=/\.(pdf|docx?|pptx?)$/i;
async function officeContent(file,item){
  item.urls=[];
  if(file.size>260000000)rejectDoc('This Office file is too large for the offline reader.');
  const b=new Uint8Array(await file.arrayBuffer());
  if(item.disposed)throw new Error('Cancelled');
  const hash=await crypto.subtle.digest('SHA-256',b);
  item.id=Array.from(new Uint8Array(hash,0,14),c=>c.toString(16).padStart(2,'0')).join('');
  item.office=true;
  if(b.length>=4&&u32(b,0)===0x04034b50){
    const z=bookArchive(b,item);
    if(z.entries.has('word/document.xml'))return modernWord(z,item);
    if(z.entries.has('ppt/presentation.xml')){item.deck=true;return modernSlides(z,item)}
  }else if(b.length>=8&&u32(b,0)===0xe011cfd0){
    const get=compound(b);
    item.simple=true;
    if(/\.pptx?$/i.test(file.name)){
      item.deck=true;return basicSlides(classicDeck(get),item);
    }
    return paginate(simpleText(classicWord(get)));
  }else if(/\.doc$/i.test(file.name)){
    const s=utf8(b);
    if(/^\s*(?:<!DOCTYPE html|<html|<body)/i.test(s)){
      item.simple=true;
      const plain=s.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi,'')
        .replace(/<\/(?:p|li|div|h\d|tr)>|<br[^>]*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
      return paginate(simpleText(plain));
    }
  }
  rejectDoc('This file is damaged or uses a different document format.');
}
class OfficeView{
  constructor(item){
    this.pdfDocument=true;this.pages=item.pages;this.pagesCount=item.pages.length;
    this.mode=item.deck?'page-fit':'auto';this.scale=1;this.current=1;this.rot=0;
    this.abort=new AbortController();this.hits=[];this.match=-1;
    const doc=el.office;
    doc.replaceChildren();doc.hidden=false;el.viewer.hidden=true;
    for(const [i,p] of this.pages.entries()){
      p.frame=tag('div');p.frame.className='sheet';p.frame.append(p.paper);
      p.paper.setAttribute('aria-label',(item.deck?'Slide ':'Page ')+(i+1));
      doc.append(p.frame);
    }
    this.groupPages();this.layout();
    el.container.addEventListener('scroll',()=>{
      if(this.tick)return;
      this.tick=requestAnimationFrame(()=>{
        this.tick=null;
        if(!ready||reader!==this)return;
        // Keep the page that was asked for when the end of the document stops the scroll early.
        if(Math.abs(el.container.scrollTop-this.landed)<2)return;
        this.landed=-9;
        const pos=el.container.scrollTop+el.container.clientHeight*.32;
        let a=0,b=this.pagesCount;
        while(a+1<b){const mid=(a+b)>>1;if(this.pages[mid].frame.offsetTop<=pos)a=mid;else b=mid}
        const visible=rowStart(a+1);
        if(rowStart(this.current)!==visible){this.current=visible;refreshPage()}
      })
    },{passive:true,signal:this.abort.signal});
  }
  groupPages(){
    const frag=document.createDocumentFragment();
    for(const pages of pageGroups(this.pagesCount,paired,cover)){
      const row=tag('div');row.className='bookRow';
      for(const n of pages)row.append(this.pages[n-1].frame);
      frag.append(row);
    }
    el.office.replaceChildren(frag);
  }
  get currentPageNumber(){return this.current}
  set currentPageNumber(n){
    this.current=clamp(n,1,this.pagesCount);
    el.container.scrollTop=this.pages[this.current-1].frame.offsetTop;
    this.landed=el.container.scrollTop;
  }
  get currentScale(){return this.scale}
  get currentScaleValue(){return this.mode}
  set currentScaleValue(v){this.mode=v;this.layout(true)}
  get pagesRotation(){return this.rot}
  set pagesRotation(v){this.rot=v;this.layout(true);refreshZoom()}
  get swaps(){return this.rot%180!==0}
  layout(keep=false,origin){
    const holder=el.container,cur=this.pages[this.current-1],off=cur.frame.offsetTop;
    const old=this.scale,rect=holder.getBoundingClientRect();
    const y=origin?origin[1]-rect.top:0,x=origin?origin[0]-rect.left:holder.clientWidth/2;
    const rowPos=(holder.scrollTop+y-off)/old;
    const colPos=(holder.scrollLeft+x-cur.frame.offsetLeft)/old;
    const first=rowStart(this.current);
    const adj=paired&&(!cover||first>1)?this.pages[first]||cur:cur;
    const a=this.pages[first-1];
    const w=(this.swaps?a.h:a.w)+(paired?(this.swaps?adj.h:adj.w):0),h=Math.max(this.swaps?a.w:a.h,this.swaps?adj.w:adj.h);
    const sx=(holder.clientWidth-(paired?18:2))/w,sy=holder.clientHeight/h;
    this.scale=clamp(this.mode==='page-fit'?Math.min(sx,sy):this.mode==='page-width'?sx:this.mode==='auto'?Math.min(1,sx):+this.mode,.06,6);
    for(const p of this.pages){
      const w=(this.swaps?p.h:p.w)*this.scale,h=(this.swaps?p.w:p.h)*this.scale;
      Object.assign(p.frame.style,{width:px(w),height:px(h)});
      p.paper.style.transform='translate(-50%,-50%) rotate('+this.rot+'deg) scale('+this.scale+')';
    }
    if(keep){
      holder.scrollTop=cur.frame.offsetTop+rowPos*this.scale-y;
      holder.scrollLeft=cur.frame.offsetLeft+colPos*this.scale-x;
    }
  }
  updateScale({scaleFactor,origin}){this.mode=String(clamp(this.scale*scaleFactor,.1,6));this.layout(true,origin)}
  update(){}
  clear(){
    if(CSS.highlights){CSS.highlights.delete('hits');CSS.highlights.delete('selectedHit')}
    this.match=-1;this.hits=[];this.last='';
  }
  find(again,prev){
    const q=el.query.value.toLowerCase();
    if(!q){this.clear();el.count.textContent='';return}
    if(!again||q!==this.last){
      this.clear();this.last=q;
      for(const [i,p] of this.pages.entries()){
        const walk=document.createTreeWalker(p.paper,NodeFilter.SHOW_TEXT);
        for(let n=walk.nextNode();n;n=walk.nextNode()){
          const text=n.data.toLowerCase();let pos=0;
          while((pos=text.indexOf(q,pos))>=0&&this.hits.length<12000){
            const r=new Range();r.setStart(n,Math.min(pos,n.length));r.setEnd(n,Math.min(n.length,pos+q.length));
            this.hits.push({i,r});pos+=q.length;
          }
        }
        if(this.hits.length>=12000)break;
      }
      if(CSS.highlights)CSS.highlights.set('hits',new Highlight(...this.hits.map(x=>x.r)));
      this.match=Math.max(0,this.hits.findIndex(o=>o.i>=this.current-1));
    }else this.match=(this.match+(prev?-1:1)+this.hits.length)%this.hits.length;
    if(!this.hits.length){el.count.textContent='No matches';return}
    const hit=this.hits[this.match];
    if(CSS.highlights)CSS.highlights.set('selectedHit',new Highlight(hit.r));
    const bounds=hit.r.getBoundingClientRect(),area=el.container.getBoundingClientRect();
    el.container.scrollBy({top:bounds.top-area.top-area.height*.3,left:bounds.left-area.left-area.width*.45});
    el.count.textContent=(this.match+1)+' / '+this.hits.length;
  }
  destroy(){
    this.clear();this.abort.abort();cancelAnimationFrame(this.tick);el.office.replaceChildren();el.office.hidden=true;el.viewer.hidden=false;
  }
}
function detach(){
  if(reader instanceof OfficeView)reader.destroy();
  else if(reader?.pdfDocument){reader.setDocument(null);links.setDocument(null)}
  reader=pdfReader;
}
function mount(item,file){
  const old=active;
  remember();closeSearch(true);ready=false;resetUI();detach();
  const count=item.office?item.pages.length:item.doc.numPages;
  const entries=readSetting('pages',[]);
  const last=Array.isArray(entries)?entries.find(a=>a[0]===item.id)?.[1]:1;
  item.resume=clamp(Number.isInteger(last)?last:1,1,count);
  const savedPins=readSetting('marks.'+item.id,[]);
  item.pins=Array.isArray(savedPins)?savedPins.filter(n=>Number.isInteger(n)&&n>=1&&n<=count):[];
  clearTimeout(item.slow);active=item;pending=null;
  el.filename.textContent=el.filename.title=file.name;
  document.title=file.name+' · dark';
  el.welcome.hidden=true;el.container.hidden=el.bar.hidden=false;
  el.container.scrollTop=el.container.scrollLeft=0;
  el.page.value=1;el.total.textContent=count;
  el.page.style.width=Math.max(36,String(count).length*9+16)+'px';
  const name=item.deck?'slide':'page';
  label(el.prev,'Previous '+name+' (←)');label(el.next,'Next '+name+' (→)');
  el.page.setAttribute('aria-label',item.deck?'Slide number':'Page number');
  note();dispose(old);
  if(!item.office){
    links.setDocument(item.doc);reader.setDocument(item.doc);
  }else{
    reader=new OfficeView(item);ready=true;
    reader.currentPageNumber=item.resume;
    readyUI();refreshPage();refreshZoom();el.container.focus({preventScroll:true});
    if(item.simple)note('Reading view · Simplified formatting',3800);
    else if(item.omitted)note('Some graphics use a simplified preview or could not be displayed.',4700);
  }
}
function loadFile(file){
  if(!file||presenting)return;
  if(dirty()){guard(()=>loadNow(file));return}
  return loadNow(file);
}
async function loadNow(file){
  if(!file)return;
  const isPDF=/\.pdf$/i.test(file.name)||file.type==='application/pdf';
  if(!formats.test(file.name)&&!isPDF){note('Choose a PDF, Word document or PowerPoint presentation.');return}
  if(!file.size){note('This file is empty.');return}
  cancelPending();
  const item=pending={file,ink:[],back:[],forward:[],savedForm:0,formRev:0,pins:[]};
  item.saved=item.ink;
  note('Opening file…',0);
  try{
    item.slow=setTimeout(()=>{
      if(pending===item&&!el.password.open)note('Still opening this file. Press Esc to cancel.',0);
    },12000);
    if(isPDF){
      initialize();
      const [data]=await Promise.all([file.arrayBuffer(),startWorker(item)]);
      if(item!==pending){stopWorker(item);return}
      item.task=lib.getDocument({data:new Uint8Array(data),...(item.worker&&{worker:item.worker}),BinaryDataFactory:BundledData,
        useSystemFonts:true,useWorkerFetch:false,enableXfa:false,useWasm:true,isEvalSupported:false});
      item.task.onPassword=(cb,why)=>askPassword(item,cb,why);
      item.doc=await item.task.promise;
      if(item!==pending)return;
      await item.doc.getPage(1);
      item.id=item.doc.fingerprints?.[0];
    }else{
      item.pages=await officeContent(file,item);
      if(!item.pages?.length)rejectDoc('No readable content found in this file.');
    }
    if(item===pending)mount(item,file);
  }catch(err){
    if(item!==pending&&item!==active)return;
    if(item===active)closeNow();else cancelPending();
    console.error('Unable to read file',err);
    note(err instanceof FormatError?err.message:'Could not open this file. It may be damaged or use an unsupported format.',6200);
  }
}

// Pages in one row move together. A separate cover forms a one-page first row.
function rowStart(n,pair=paired,front=cover){
  if(!pair||front&&n===1)return n;
  return n-((n-(front?2:1))%2);
}
function rowStep(n,direction,total,pair=paired,front=cover){
  const start=rowStart(n,pair,front);
  const next=direction<0?rowStart(Math.max(1,start-1),pair,front):start+(pair&&(!front||start!==1)?2:1);
  return next>total?start:next;
}
function pageGroups(count,pair,front){
  const all=[];
  for(let n=1;n<=count;n++){
    if(n===rowStart(n,pair,front))all.push([]);
    all.at(-1).push(n);
  }
  return all;
}
let paired=false,cover=!!readSetting('cover',false),pairFit='page-fit',presenting=false,returnView=null;
let tabName='pages',observer=null,railEpoch=0,selectedThumb,lastTurn=0;
function pressed(b,on){b.setAttribute('aria-pressed',String(!!on))}
function menu(open=false){
  el.morePanel.hidden=!open;
  el.more.setAttribute('aria-expanded',String(open));
  if(open){showControls();el.morePanel.scrollTop=0;el.mTwo.focus({preventScroll:true})}
}
function runUI(eventFn){
  return e=>{menu();eventFn(e)};
}
function frameOf(n){
  return active.office?active.pages[n-1].frame:reader.getPageView(n-1)?.div;
}
function snapTo(n,center=false){
  if(!ready)return;
  n=clamp(n,1,reader.pagesCount);
  const start=rowStart(n),firstPage=frameOf(start);
  if(!firstPage)return;
  const area=el.container;
  if(paired||presenting){
    const current=frameOf(n);
    area.scrollTop=firstPage.offsetTop;
    if(center||area.scrollWidth<=area.clientWidth+2)area.scrollLeft=0;
    else if(current.offsetLeft<area.scrollLeft||current.offsetLeft+current.offsetWidth>area.scrollLeft+area.clientWidth)area.scrollLeft=Math.max(0,current.offsetLeft-4);
  }
}
function spreadSize(n,fit){
  const first=rowStart(n),last=cover&&first===1?1:Math.min(reader.pagesCount,first+1);
  const p=reader.getPageView(first-1),q=reader.getPageView(last-1);
  const w=p.width/p.scale+q.width/q.scale;
  const h=Math.max(p.height/p.scale,q.height/q.scale);
  const fill=(el.container.clientWidth-22)/w;
  return clamp(fit==='page-width'?fill:Math.min(fill,(el.container.clientHeight-2)/h),.03,6);
}
function resizeSpread(n=reader.currentPageNumber,go=false){
  if(!ready||!paired||!pairFit)return;
  if(active.office){if(go)reader.currentPageNumber=n;reader.currentScaleValue=pairFit}
  else {
    const value=spreadSize(n,pairFit);
    if(Number.isFinite(value)&&value>0&&Math.abs(reader.currentScale-value)>.0001)reader.currentScaleValue=String(value);
  }
  if(go){reader.currentPageNumber=n;snapTo(n,true)}
  refreshZoom();
}
function useSpread(enable,fromLoad=false){
  if(!ready||presenting)return;
  const n=reader.currentPageNumber;
  paired=!!enable&&reader.pagesCount>1;
  if(!fromLoad)saveSetting('twoPages',paired);
  if(paired)pairFit='page-fit';
  for(const b of [el.two,el.mTwo]){pressed(b,paired);b.disabled=reader.pagesCount<2}
  el.mCover.disabled=!paired;pressed(el.mCover,cover);
  root.classList.toggle('paired',paired);
  if(active.office){if(paired||!fromLoad)reader.groupPages()}
  else reader.spreadMode=paired?(cover?2:1):0;
  if(paired)resizeSpread(n,true);
  else if(!fromLoad){
    reader.currentScaleValue=active.deck?'page-fit':'auto';
    if(!active.deck&&reader.currentScale>1)reader.currentScaleValue='1';
    reader.currentPageNumber=n;
    el.container.scrollLeft=0;
  }
  reader.update();refreshPage();refreshZoom();
}
function setManualZoom(value){
  if(!ready)return;
  if(paired)pairFit='';
  reader.currentScaleValue=String(clamp(value,.1,6));refreshZoom();
}
function commitZoom(){
  const n=Number(el.zoom.value.trim().replace(/%$/,''));
  if(Number.isFinite(n)&&n>0)setManualZoom(n/100);
  el.container.focus({preventScroll:true});refreshZoom();
}
let zoomEdited=false;
el.zoom.onfocus=()=>{zoomEdited=false;el.zoom.select()};
el.zoom.oninput=()=>{zoomEdited=true};
el.zoom.onkeydown=e=>{
  if(e.key==='Enter'){e.preventDefault();zoomEdited=false;commitZoom()}
  if(e.key==='Escape'){zoomEdited=false;el.zoom.blur();refreshZoom()}
};
el.zoom.onblur=()=>{
  if(!ready)return;
  const n=Number(el.zoom.value.trim().replace(/%$/,''));
  if(zoomEdited&&Number.isFinite(n)&&n>0)setManualZoom(n/100);
  zoomEdited=false;el.zoom.value=Math.round(reader.currentScale*100)+'%';
};
el.two.onclick=()=>useSpread(!paired);
el.mTwo.onclick=runUI(el.two.onclick);
el.mCover.onclick=runUI(()=>{cover=!cover;saveSetting('cover',cover);useSpread(true)});
el.mReset.onclick=runUI(()=>setManualZoom(1));
el.mLeft.onclick=runUI(()=>rotate(-1));
el.mHelp.onclick=runUI(()=>el.help.showModal());
el.mFull.onclick=runUI(fullscreen);
el.mClose.onclick=runUI(closeFile);
el.more.onclick=()=>menu(el.morePanel.hidden);
document.addEventListener('pointerdown',e=>{
  if(!el.more.contains(e.target)&&!el.morePanel.contains(e.target))menu();
});
el.morePanel.onkeydown=e=>{
  if(!['ArrowDown','ArrowUp'].includes(e.key))return;
  const items=[...el.morePanel.querySelectorAll('button:not([hidden]):not(:disabled)')];
  const k=items.indexOf(document.activeElement);
  items[(k+items.length+(e.key==='ArrowUp'?-1:1))%items.length]?.focus();
  e.preventDefault();e.stopPropagation();
};
for(const b of document.querySelectorAll('[data-dismiss]'))b.onclick=()=>b.closest('dialog').close();
function changePanel(show){
  if(show&&!ready)return;
  root.classList.toggle('panel',show);pressed(el.sidebar,show);el.rail.hidden=!show;
  if(show)populate(tabName);
  else{railEpoch++;observer?.disconnect();el.railBody.replaceChildren();selectedThumb=null}
  if(ready){reflow();refreshZoom()}
}
el.sidebar.onclick=()=>changePanel(el.rail.hidden);
el.shutRail.onclick=()=>changePanel(false);
for(const b of el.rail.querySelectorAll('[data-tab]'))b.onclick=()=>populate(b.dataset.tab);
function outlineJump(n){
  if(window.innerWidth<=710)changePanel(false);
  changePage(n);
}
function highlightPage(scroll=false){
  if(!ready)return;
  const n=reader.currentPageNumber,yes=active.pins.includes(n);
  pressed(el.mMark,yes);pressed(el.pinPage,yes);
  const text=yes?'Remove bookmark':'Bookmark '+(active.deck?'slide':'page');
  el.mMark.querySelector('span').textContent=text;label(el.pinPage,text+' (B)');
  if(el.rail.hidden)return;
  if(selectedThumb)selectedThumb.removeAttribute('aria-current');
  selectedThumb=el.railBody.querySelector('[data-n="'+n+'"]');
  if(!selectedThumb)return;
  selectedThumb.setAttribute('aria-current','true');
  if(scroll&&tabName==='pages'){
    const r=selectedThumb.getBoundingClientRect(),view=el.railBody.getBoundingClientRect();
    if(r.top<view.top||r.bottom>view.bottom)el.railBody.scrollTop+=r.top-view.top-(view.height-r.height)/2;
  }
}
function togglePin(n=reader.currentPageNumber){
  if(!ready)return;
  const pins=active.pins,idx=pins.indexOf(n);
  if(idx===-1)pins.push(n);else pins.splice(idx,1);
  pins.sort((a,b)=>a-b);
  saveSetting('marks.'+active.id,pins);
  if(!el.rail.hidden&&tabName==='saved')populate('saved');
  highlightPage();note(idx===-1?'Bookmark added':'Bookmark removed',1300);
}
el.pinPage.onclick=()=>togglePin();
el.mMark.onclick=runUI(()=>togglePin());
function thumbSize(w,h){
  const scale=Math.min(146/w,186/h);return [Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)),scale];
}
async function makePreview(btn,item,epoch){
  const n=+btn.dataset.n,slot=btn.firstElementChild;
  if(!slot||slot.childElementCount||epoch!==railEpoch||item!==active)return;
  const rotation=reader.pagesRotation;
  if(item.office){
    const p=item.pages[n-1],copy=p.paper.cloneNode(true);
    const [w,h,k]=thumbSize(rotation%180?p.h:p.w,rotation%180?p.w:p.h);
    Object.assign(slot.style,{width:px(w),height:px(h)});
    copy.style.transform='translate(-50%,-50%) rotate('+rotation+'deg) scale('+k+')';
    copy.setAttribute('aria-hidden','true');slot.append(copy);
  }else{
    const pg=await item.doc.getPage(n);
    if(epoch!==railEpoch||active!==item)return;
    const angle=(rotation+pg.rotate)%360;
    const view=pg.getViewport({scale:1,rotation:angle});
    const [w,h,k]=thumbSize(view.width,view.height);
    const canvas=tag('canvas');canvas.width=w*2;canvas.height=h*2;
    const v=pg.getViewport({scale:k*2,rotation:angle});
    const context=canvas.getContext('2d');
    await pg.render({canvasContext:context,viewport:v,annotationMode:showInk?lib.AnnotationMode.ENABLE:lib.AnnotationMode.DISABLE}).promise;
    if(epoch!==railEpoch||active!==item||!btn.isConnected)return;
    if(showInk)paintMarks(context,item.ink.filter(m=>m.n===n),angle,canvas.width,canvas.height);
    Object.assign(slot.style,{width:px(w),height:px(h)});slot.replaceChildren(canvas);
  }
}
function pageButton(n,text){
  const b=tag('button',{},text);b.dataset.n=n;b.onclick=()=>outlineJump(n);return b;
}
function createThumbs(panel,item,epoch){
  const frag=document.createDocumentFragment();
  for(let n=1;n<=reader.pagesCount;n++){
    const b=pageButton(n);b.className='thumb';label(b,(item.deck?'Slide ':'Page ')+n);
    const p=active.office?active.pages[n-1]:reader.getPageView(n-1);
    const [w,h]=thumbSize(p.w||p.width,p.h||p.height);
    const slot=tag('div',{width:px(w),height:px(h)});slot.className='tiny';
    b.append(slot,tag('b',{},String(n)));frag.append(b);
  }
  panel.append(frag);
  const queue=new Set();let busy=false;
  async function work(){
    if(busy)return;
    busy=true;
    try{
      while(epoch===railEpoch&&queue.size){
        const b=queue.values().next().value;queue.delete(b);
        try{await makePreview(b,item,epoch)}catch{if(b.firstElementChild)b.firstElementChild.textContent='Preview unavailable'}
      }
    }finally{busy=false}
  }
  observer=new IntersectionObserver(entries=>{
    for(const e of entries){
      if(e.isIntersecting)queue.add(e.target);
      else {queue.delete(e.target);e.target.firstElementChild?.replaceChildren()}
    }
    work();
  },{root:panel,rootMargin:'300px 0px'});
  for(const b of panel.children)observer.observe(b);
}
async function populate(kind){
  if(!ready)return;
  tabName=kind;const epoch=++railEpoch,item=active,body=el.railBody;
  observer?.disconnect();selectedThumb=null;body.replaceChildren();body.scrollTop=0;
  for(const b of el.rail.querySelectorAll('[data-tab]'))pressed(b,b.dataset.tab===kind);
  el.railName.textContent=({pages:item.deck?'Slides':'Pages',outline:'Outline',saved:'Bookmarks',attachments:'Attachments'})[kind];
  const empty=s=>body.append(tag('p',{},s));
  try{
    if(kind==='pages')createThumbs(body,item,epoch);
    if(kind==='saved'){
      for(const n of item.pins){
        const row=tag('div');row.className='pageRow';
        const remove=tag('button',{},'×');label(remove,'Remove bookmark '+n);
        remove.onclick=()=>togglePin(n);row.append(pageButton(n,(item.deck?'Slide ':'Page ')+n),remove);body.append(row);
      }
      if(!item.pins.length)empty('Press B to bookmark the current '+(item.deck?'slide.':'page.'));
    }
    if(kind==='outline'&&item.office){
      item.pages.forEach((p,i)=>{
        const text=p.paper.querySelector('.slideText,h2,p')?.textContent?.trim().slice(0,90);
        body.append(pageButton(i+1,(i+1)+'  '+(text||'Untitled')));
      });
    }else if(kind==='outline'){
      const outline=await item.doc.getOutline();
      if(epoch!==railEpoch)return;
      function add(list,depth=0){
        if(depth>50)return;
        for(const node of list||[]){
          const b=tag('button',{paddingLeft:px(9+Math.min(7,depth)*12)},node.title||'Untitled');
          b.disabled=!node.dest;
          b.onclick=()=>{if(window.innerWidth<=710)changePanel(false);links.goToDestination(node.dest)};
          body.append(b);add(node.items,depth+1);
        }
      }
      add(outline);if(!body.children.length)empty('This PDF has no outline. Use B to add your own bookmarks.');
    }
    if(kind==='attachments'&&!item.office){
      const files=await item.doc.getAttachments();
      if(epoch!==railEpoch)return;
      for(const [id,f] of (files instanceof Map?files:Object.entries(files||{}))){
        const name=f.filename||id,b=tag('button',{},name);
        b.title='Download attachment';
        b.onclick=async()=>{
          try{
            const data=f.content||await item.doc.getAttachmentContent(f.attachmentId??f.id??id);
            if(!data)throw new Error('empty');
            download(new Blob([data],{type:'application/octet-stream'}),name.split(/[\\/]/).pop());
          }catch{note('Could not read this attachment.')}
        };body.append(b);
      }
      if(!body.children.length)empty('This PDF has no attachments.');
    }
    highlightPage(true);
  }catch{if(epoch===railEpoch)empty('This panel could not be loaded.')}
}
async function properties(){
  if(!active||!ready)return;
  const item=active,values=el.fields;values.replaceChildren();
  const add=(a,b)=>{if(b!=null&&String(b).trim())values.append(tag('dt',{},a),tag('dd',{},String(b)))};
  add('Name',item.file.name);
  add('Format',item.file.name.split('.').pop().toUpperCase());
  add('File size',new Intl.NumberFormat().format(item.file.size)+' bytes');
  add(item.deck?'Slides':'Pages',reader.pagesCount);
  add('Modified',new Date(item.file.lastModified).toLocaleString());
  el.details.showModal();
  if(item.office){
    const pg=item.pages[reader.currentPageNumber-1];add('Preview size',Math.round(pg.w)+' × '+Math.round(pg.h)+' px');return;
  }
  try{
    const [{info},pg]=await Promise.all([item.doc.getMetadata(),item.doc.getPage(reader.currentPageNumber)]);
    if(item!==active)return;
    for(const [key,name] of [['Title','Title'],['Author','Author'],['Subject','Subject'],['Keywords','Keywords'],['Creator','Created with'],['Producer','PDF producer'],['PDFFormatVersion','PDF version']])add(name,info[key]);
    for(const [k,v] of [['CreationDate','Created'],['ModDate','PDF modified']]){
      if(info[k])add(v,lib.PDFDateString.toDateObject(info[k])?.toLocaleString()||info[k]);
    }
    const area=pg.getViewport({scale:1});
    add('Page size',(area.width/72).toFixed(2)+' × '+(area.height/72).toFixed(2)+' in');
    add('Forms',info.IsAcroFormPresent?'Yes':'No');add('Encrypted',info.EncryptFilterName?'Yes':'No');
  }catch{}
}
el.mInfo.onclick=runUI(properties);

// All points are kept in the original, unrotated page's coordinates.
let mode='browse',stroke=null,showInk=true,editTarget=null,paintFrame=0,guardNext=null;
const penSettings={
 writePen:['#1c1c1c',2,[1,2,3,4,6,8,12]],
 signature:['#172b52',2,[1,1.5,2,3,4,5]],
 highlight:['#ffda35',16,[6,10,14,16,20,24,32,40]],
 addText:['#161616',16,[8,10,12,14,16,18,20,24,28,32,40,48,64]]
};
function dimsOf(n){
  const pg=pdfReader.getPageView(n-1);
  if(!pg?.pdfPage)return null;
  const original=pg.pdfPage.getViewport({scale:1,rotation:0});
  return {w:original.width,h:original.height,angle:(pg.pdfPage.rotate+reader.pagesRotation)%360,div:pg.div};
}
function unrotate(u,v,a){
  switch(a){
    case 90:return [v,1-u];
    case 180:return [1-u,1-v];
    case 270:return [1-v,u];
    default:return [u,v];
  }
}
function pointOnPaper(event,geom){
  const r=geom.div.getBoundingClientRect();
  const [x,y]=unrotate(clamp((event.clientX-r.left)/r.width,0,1),clamp((event.clientY-r.top)/r.height,0,1),geom.angle);
  return [x*geom.w,y*geom.h];
}
function paintMarks(ctx,marks,angle,width,height){
  if(!marks.length)return;
  const {w,h}=marks[0];
  ctx.save();
  if(angle===90){ctx.translate(width,0);ctx.rotate(Math.PI/2)}
  else if(angle===180){ctx.translate(width,height);ctx.rotate(Math.PI)}
  else if(angle===270){ctx.translate(0,height);ctx.rotate(-Math.PI/2)}
  ctx.scale((angle%180?height:width)/w,(angle%180?width:height)/h);
  ctx.lineJoin=ctx.lineCap='round';
  for(const m of marks){
    ctx.save();
    ctx.strokeStyle=ctx.fillStyle=m.color;
    ctx.lineWidth=m.size;
    if(m.tool==='highlight'){ctx.globalAlpha=.36;ctx.lineCap='square'}
    const [x,y]=m.pts[0];
    if(m.block){ctx.fillRect(...m.block)}
    else if(m.tool==='addText'){
      ctx.translate(x,y);ctx.rotate(-m.angle*Math.PI/180);
      ctx.font=m.size+'px Arial, sans-serif';ctx.textBaseline='top';
      m.text.split('\n').forEach((s,i)=>ctx.fillText(s,0,i*m.size*1.22));
    }else if(m.pts.length<2){
      ctx.beginPath();ctx.arc(x,y,m.size/2,0,Math.PI*2);ctx.fill();
    }else{
      ctx.beginPath();ctx.moveTo(x,y);
      for(let j=1;j<m.pts.length;j++)ctx.lineTo(...m.pts[j]);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}
function overlay(n){
  if(!ready||!active||active.office||!n||n>reader.pagesCount)return;
  const pg=pdfReader.getPageView(n-1);
  if(!pg?.div)return;
  if(!pg.div.querySelector('canvas:not(.drawLayerDark)')&&stroke?.n!==n)return;
  let canvas=pg.div.querySelector('.drawLayerDark');
  const marks=active.ink.filter(m=>m.n===n);
  if(stroke?.n===n)marks.push(stroke);
  if(!marks.length||!showInk){canvas?.remove();return}
  const geom=dimsOf(n);if(!geom)return;
  if(!canvas){
    canvas=tag('canvas');canvas.className='drawLayerDark';
    canvas.setAttribute('aria-hidden','true');pg.div.append(canvas);
  }
  const dim=pg.div.getBoundingClientRect(),ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(6500000/Math.max(1,dim.width*dim.height)));
  canvas.width=Math.max(1,Math.round(dim.width*ratio));canvas.height=Math.max(1,Math.round(dim.height*ratio));
  paintMarks(canvas.getContext('2d'),marks,geom.angle,canvas.width,canvas.height);
}
function redraw(){
  if(active&&!active.office&&ready)for(const n of new Set(active.ink.map(m=>m.n)))overlay(n);
}
function refreshHistory(){
  if(!active)return;
  el.undo.disabled=!active.back.length;el.redo.disabled=!active.forward.length;
  el.save.title=keys(dirty()?'Download with changes (⌘S)':'Download (⌘S)');
}
function dirty(){return !!(active&&!active.office&&(active.saved!==active.ink||active.formRev!==active.savedForm))}
function replaceInk(next){
  if(next===active.ink)return;
  const affected=new Set([...active.ink,...next].map(m=>m.n));
  active.ink=next;
  for(const n of affected){
    overlay(n);
    const thumb=el.railBody.querySelector('[data-n="'+n+'"]');
    if(thumb&&tabName==='pages'){
      thumb.firstElementChild?.replaceChildren();
      observer?.unobserve(thumb);observer?.observe(thumb);
    }
  }
  refreshHistory();
}
function commitMark(m){
  active.back.push(active.ink);
  if(active.back.length>120)active.back.shift();
  active.forward.length=0;
  replaceInk(m);
}
function historyStep(redo=false){
  if(!active||active.office)return;
  const src=redo?active.forward:active.back,target=redo?active.back:active.forward;
  if(src.length){target.push(active.ink);replaceInk(src.pop())}
}
function distanceToLine(p,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],t=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
  return Math.hypot(p[0]-a[0]-dx*t,p[1]-a[1]-dy*t);
}
function nearMark(pt,m){
  if(m.block){
    const [x,y,w,h]=m.block;
    return pt[0]>=x-2&&pt[0]<=x+w+2&&pt[1]>=y-2&&pt[1]<=y+h+2;
  }
  const p=m.pts;
  if(m.tool==='addText'){
    const angle=m.angle*Math.PI/180,x=pt[0]-p[0][0],y=pt[1]-p[0][1];
    const dx=x*Math.cos(angle)-y*Math.sin(angle),dy=x*Math.sin(angle)+y*Math.cos(angle);
    const lines=m.text.split('\n');
    return dx>=-4&&dy>=-4&&dx<=Math.max(...lines.map(a=>a.length))*m.size*.74+5&&dy<=lines.length*m.size*1.22+3;
  }
  return p.some((b,i)=>distanceToLine(pt,p[Math.max(0,i-1)],b)<=m.size*.5+5);
}
function removeAt(pt,n){
  const hit=active.ink.findLast(m=>m.n===n&&nearMark(pt,m));
  if(hit)commitMark(active.ink.filter(m=>m!==hit));
}
function toggleInk(on){
  showInk=on;document.body.classList.toggle('noInk',!on);pressed(el.mInk,on);
  if(!on)editBar(false);
  if(active&&!active.office&&ready){
    for(const p of pdfReader.getCachedPageViews())p.reset();
    pdfReader.update();redraw();
    if(!el.rail.hidden&&tabName==='pages')populate('pages');
  }
}
function tool(t){
  mode=t;
  for(const b of el.markbar.querySelectorAll('[data-mode]'))pressed(b,b.dataset.mode===mode);
  document.body.classList.toggle('drawing',mode!=='browse');
  const state=penSettings[t];
  el.inkColor.disabled=el.weight.disabled=!state;
  if(state){
    el.inkColor.value=state[0];el.weight.replaceChildren();
    for(const n of state[2]){const op=tag('option',{},n+' pt');op.value=n;el.weight.append(op)}
    el.weight.value=String(state[1]);
  }
  if(t==='signature')note('Draw your signature on the page.',2300);
  if(t==='addText')note('Click a page to add text, or click a note to edit it.',2600);
}
function editBar(on){
  if(on&&(!ready||active.office||presenting))return;
  if(on&&!showInk)toggleInk(true);
  el.markbar.hidden=!on;root.classList.toggle('annotating',on);pressed(el.mark,on);
  tool(on?'writePen':'browse');refreshHistory();
  if(ready)reflow();
}
el.inkColor.oninput=()=>{if(penSettings[mode])penSettings[mode][0]=el.inkColor.value};
el.weight.onchange=()=>{if(penSettings[mode])penSettings[mode][1]=+el.weight.value};
for(const b of el.markbar.querySelectorAll('[data-mode]'))b.onclick=()=>tool(b.dataset.mode);
el.mark.onclick=()=>editBar(el.markbar.hidden);
el.mDraw.onclick=runUI(el.mark.onclick);el.mInk.onclick=runUI(()=>toggleInk(!showInk));
el.finish.onclick=()=>editBar(false);el.undo.onclick=()=>historyStep();el.redo.onclick=()=>historyStep(true);
let erasing=null;
el.viewer.addEventListener('pointerdown',e=>{
  if(!ready||active.office||mode==='browse'||!e.isPrimary||e.button!==0||stroke)return;
  const div=e.target.closest('.page'),n=Number(div?.dataset.pageNumber),geom=n&&dimsOf(n);
  if(!geom)return;
  e.preventDefault();e.stopPropagation();
  const point=pointOnPaper(e,geom);
  if(mode==='eraser'){
    erasing={n,id:e.pointerId};el.viewer.setPointerCapture(e.pointerId);removeAt(point,n);return;
  }
  const mark={n,w:geom.w,h:geom.h,angle:geom.angle,tool:mode,color:el.inkColor.value,size:+el.weight.value,pts:[point]};
  if(mode==='addText'){
    const prev=active.ink.findLast(m=>m.n===n&&m.tool==='addText'&&nearMark(point,m));
    editTarget={mark:prev?{...prev}:mark,prev};
    el.textValue.value=prev?.text||'';
    el.textBox.querySelector('h2').textContent=prev?'Edit text':'Add text';
    el.textBox.showModal();el.textValue.focus();return;
  }
  el.viewer.setPointerCapture(e.pointerId);stroke=mark;stroke.id=e.pointerId;overlay(n);
},true);
el.viewer.addEventListener('pointermove',e=>{
  if(erasing&&e.pointerId===erasing.id){
    const geom=dimsOf(erasing.n);if(geom)removeAt(pointOnPaper(e,geom),erasing.n);return;
  }
  if(!stroke||e.pointerId!==stroke.id)return;
  const geom=dimsOf(stroke.n);if(!geom)return;
  e.preventDefault();
  const p=pointOnPaper(e,geom),old=stroke.pts.at(-1);
  if(Math.hypot(p[0]-old[0],p[1]-old[1])<.25)return;
  if(e.shiftKey){stroke.pts.length=1;if(stroke.tool==='highlight')p[geom.angle%180?0:1]=stroke.pts[0][geom.angle%180?0:1]}
  stroke.pts.push(p);
  if(!paintFrame)paintFrame=requestAnimationFrame(()=>{paintFrame=0;if(stroke)overlay(stroke.n)});
});
function endDraw(e){
  if(e.pointerId===erasing?.id)erasing=null;
  if(!stroke||e.pointerId!==stroke.id)return;
  const mark=stroke;stroke=null;delete mark.id;
  if(e.type==='pointercancel'){overlay(mark.n);return}
  commitMark([...active.ink,mark]);
}
for(const name of ['pointerup','pointercancel','lostpointercapture'])el.viewer.addEventListener(name,endDraw);
el.textSubmit.onclick=()=>{
  if(!editTarget)return;
  const {mark,prev}=editTarget;
  mark.text=el.textValue.value.trimEnd();
  const next=active.ink.filter(m=>m!==prev);
  if(mark.text)next.push(mark);
  if(mark.text||prev)commitMark(next);
  editTarget=null;el.textBox.close();
};
el.textValue.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter')el.textSubmit.click()};
for(const event of ['input','change'])el.viewer.addEventListener(event,e=>{
  if(active&&!active.office&&e.target.matches('input,textarea,select')){active.formRev++;refreshHistory()}
},true);
function guard(action){
  if(!dirty()){action();return}
  guardNext=action;el.discardBox.showModal();
}
el.discardYes.onclick=()=>{
  const fn=guardNext;guardNext=null;el.discardBox.close();fn?.();
};
el.keepEdits.onclick=async()=>{
  const fn=guardNext;guardNext=null;el.discardBox.close();
  if(await saveChanges()&&!dirty())fn?.();
};
window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue=''}});

function download(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name||'document';a.hidden=true;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function canvasBlob(c,type='image/png'){
  return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('Canvas export failed')),type,.96));
}
// Composite transparent page overlays onto the original PDF. Keep source vectors and text intact.
async function addOverlays(input,strokes,renderLayer){
  if(!strokes.length)return input;
  const pdf=await globalThis.PDFLib.PDFDocument.load(input,{updateMetadata:false});
  const groups=new Map();
  for(const mark of strokes){
    if(!groups.has(mark.n))groups.set(mark.n,[]);
    groups.get(mark.n).push(mark);
  }
  for(const [number,marks] of groups){
    const page=pdf.getPage(number-1);
    const crop=page.getCropBox(),media=page.getMediaBox();
    const x=Math.max(crop.x,media.x),y=Math.max(crop.y,media.y);
    const width=Math.min(crop.x+crop.width,media.x+media.width)-x,height=Math.min(crop.y+crop.height,media.y+media.height)-y;
    const png=await pdf.embedPng(await renderLayer(marks));
    page.drawImage(png,{x,y,width,height});
  }
  return pdf.save({updateFieldAppearances:false});
}
async function transparentLayer(marks){
  const {w,h}=marks[0],k=Math.min(3,Math.sqrt(12000000/(w*h)),8192/w,8192/h);
  const c=document.createElement('canvas');
  c.width=Math.max(1,Math.ceil(w*k));c.height=Math.max(1,Math.ceil(h*k));
  paintMarks(c.getContext('2d'),marks,0,c.width,c.height);
  const b=await canvasBlob(c);c.width=c.height=1;
  return b.arrayBuffer();
}
let exporting=false;
async function saveChanges(){
  if(!active||active.office||exporting)return false;
  const item=active,ink=item.ink,formRev=item.formRev;
  exporting=true;note('Preparing your PDF…',0);el.save.disabled=true;
  try{
    const src=formRev?await item.doc.saveDocument():await item.file.arrayBuffer();
    const data=await addOverlays(src,ink,transparentLayer);
    if(item!==active)return false;
    download(new Blob([data],{type:'application/pdf'}),item.file.name.replace(/\.pdf$/i,'')+' - edited.pdf');
    item.saved=ink;item.savedForm=formRev;refreshHistory();note('Edited copy sent to Downloads.');
    return true;
  }catch(err){
    if(item===active)note('This PDF could not be rewritten. Use Print and select Save as PDF to keep the visible changes.',7200);
    return false;
  }finally{exporting=false;el.save.disabled=false}
}
function saveOriginal(){
  if(!active)return;
  download(active.file,active.file.name);
}
function askSave(){
  if(!ready)return;
  if(active.office||!active.ink.length&&!active.formRev){saveOriginal();return}
  el.outBox.showModal();
}
el.save.onclick=askSave;el.mSave.onclick=runUI(saveOriginal);
el.rawSave.onclick=()=>{el.outBox.close();saveOriginal()};
el.editSave.onclick=()=>{el.outBox.close();saveChanges()};
el.mNative.onclick=runUI(()=>{
  if(!active||active.office)return;
  const url=URL.createObjectURL(new Blob([active.file],{type:'application/pdf'}));
  const a=document.createElement('a');
  a.href=url+'#page='+reader.currentPageNumber;a.target='_blank';a.rel='noopener noreferrer';
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),600000);
});
let printing=false,printCancel=false,printUrls=[];
const printStyle=tag('style');document.head.append(printStyle);
function finishPrint(){
  el.printArea.replaceChildren();printUrls.forEach(u=>URL.revokeObjectURL(u));printUrls=[];
  printStyle.textContent='';printing=false;el.print.disabled=false;
}
window.addEventListener('afterprint',finishPrint);
async function printDoc(){
  if(!ready||printing)return;
  const item=active,count=reader.pagesCount,angle=reader.pagesRotation;
  const display=showInk,ink=item.ink;
  printing=true;printCancel=false;el.print.disabled=true;
  try{
    for(let i=1;i<=count;i++){
      if(printCancel||item!==active){finishPrint();note('Print cancelled.');return}
      note('Preparing page '+i+' of '+count+' · Esc to cancel',0);
      const wrapper=tag('div');wrapper.className='printLeaf';let width,height;
      if(item.office){
        const p=item.pages[i-1],copy=p.paper.cloneNode(true);
        width=angle%180?p.h:p.w;height=angle%180?p.w:p.h;
        for(const img of copy.querySelectorAll('img'))img.loading='eager';
        const k='min(calc(97vw / '+width+'px),calc(97vh / '+height+'px))';
        const fallback=Math.min((width>height?995:731)/width,(width>height?731:995)/height);
        const scale=CSS.supports('transform','scale('+k+')')?k:fallback;
        copy.style.transform='translate(-50%,-50%) rotate('+angle+'deg) scale('+scale+')';
        wrapper.append(copy);
        await Promise.allSettled([...copy.querySelectorAll('img')].map(x=>x.decode()));
      }else{
        const pg=await item.doc.getPage(i),rotation=(pg.rotate+angle)%360,base=pg.getViewport({scale:1,rotation});
        width=base.width;height=base.height;
        const scale=Math.min(2,Math.sqrt(5500000/(width*height)),8192/Math.max(width,height));
        const v=pg.getViewport({scale,rotation}),c=tag('canvas');
        c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);
        const ctx=c.getContext('2d',{alpha:false});
        await pg.render({canvasContext:ctx,viewport:v,intent:'print',annotationMode:display?lib.AnnotationMode.ENABLE_STORAGE:lib.AnnotationMode.DISABLE}).promise;
        if(display)paintMarks(ctx,ink.filter(m=>m.n===i),rotation,c.width,c.height);
        const url=URL.createObjectURL(await canvasBlob(c,'image/jpeg'));
        c.width=c.height=1;printUrls.push(url);
        const img=tag('img');img.src=url;wrapper.append(img);await img.decode();
      }
      if(i===1)printStyle.textContent='@page{size:'+(width>height?'landscape':'portrait')+';margin:0}';
      el.printArea.append(wrapper);
      if(i%4===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(active!==item||printCancel){finishPrint();note('Print cancelled.');return}
    note();window.print();
    if(printing)setTimeout(finishPrint,1200);
  }catch(err){finishPrint();note('Unable to prepare this document for printing. Try the original file.',5000)}
}
el.print.onclick=printDoc;el.mPrint.onclick=runUI(printDoc);

function resetUI(){
  el.selectHighlight.hidden=true;
  if(presenting)endShow();
  menu();changePanel(false);
  paired=false;tabName='pages';stroke=erasing=editTarget=guardNext=null;
  cancelAnimationFrame(paintFrame);paintFrame=0;
  root.classList.remove('paired','annotating');document.body.classList.remove('drawing','noInk');
  showInk=true;mode='browse';el.markbar.hidden=true;pressed(el.mark,false);pressed(el.mInk,true);
}
function readyUI(){
  if(!ready||!active)return;
  for(const b of [el.mark,el.mInk,el.mDraw,el.mNative,el.clips])b.hidden=!!active.office;
  useSpread(!!readSetting('twoPages',false),true);
  refreshHistory();highlightPage();
}
let stageEpoch=0,stageRender=null;
async function showSlide(n){
  if(!ready||!presenting)return;
  const epoch=++stageEpoch;
  stageRender?.cancel();stageRender=null;
  const item=active,angle=reader.pagesRotation,box=el.stagePage;
  const w=el.stage.clientWidth,h=el.stage.clientHeight;
  n=clamp(n,1,reader.pagesCount);returnView.n=n;
  el.stageCounter.textContent=n+' / '+reader.pagesCount;
  if(item.office){
    const p=item.pages[n-1],copy=p.paper.cloneNode(true);
    for(const img of copy.querySelectorAll('img'))img.loading='eager';
    const k=Math.min(w/(angle%180?p.h:p.w),h/(angle%180?p.w:p.h));
    copy.style.transform='translate(-50%,-50%) rotate('+angle+'deg) scale('+k+')';
    box.replaceChildren(copy);
    return;
  }
  try{
    const pg=await item.doc.getPage(n);
    if(epoch!==stageEpoch)return;
    const rotation=(pg.rotate+angle)%360,base=pg.getViewport({scale:1,rotation});
    const fit=Math.min(w/base.width,h/base.height);
    const scale=Math.min(fit*(window.devicePixelRatio||1),Math.sqrt(14500000/(base.width*base.height)),8192/Math.max(base.width,base.height));
    const view=pg.getViewport({scale,rotation}),c=tag('canvas',{width:px(fit*base.width),height:px(fit*base.height)});
    c.width=Math.ceil(view.width);c.height=Math.ceil(view.height);
    const ctx=c.getContext('2d',{alpha:false});
    stageRender=pg.render({canvasContext:ctx,viewport:view,annotationMode:showInk?lib.AnnotationMode.ENABLE_STORAGE:lib.AnnotationMode.DISABLE});
    await stageRender.promise;
    if(epoch!==stageEpoch)return;
    stageRender=null;
    if(showInk)paintMarks(ctx,item.ink.filter(m=>m.n===n),rotation,c.width,c.height);
    box.replaceChildren(c);
  }catch{if(epoch===stageEpoch){box.replaceChildren();note('Unable to display this page in presentation mode.')}}
}
function present(){
  if(!ready||presenting)return;
  menu();closeSearch();note();
  returnView={n:reader.currentPageNumber,full:!!document.fullscreenElement};
  presenting=true;
  root.classList.add('present');el.stage.hidden=false;
  el.stage.focus({preventScroll:true});stageControls();showSlide(returnView.n);
  if(!returnView.full&&root.requestFullscreen)root.requestFullscreen().catch(()=>{});
}
function endShow(){
  if(!presenting)return;
  const {n,full}=returnView;
  presenting=false;returnView=null;stageEpoch++;
  stageRender?.cancel();stageRender=null;
  el.stage.hidden=true;el.stagePage.replaceChildren();root.classList.remove('present');
  if(!full&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  if(ready){reflow();changePage(n)}
}
function slideBy(dir){
  if(!presenting)return;
  const target=returnView.n+dir;
  if(target>0&&target<=reader.pagesCount)showSlide(target);
}
el.mPresent.onclick=runUI(present);
el.stageExit.onclick=endShow;el.stagePrev.onclick=()=>slideBy(-1);el.stageNext.onclick=()=>slideBy(1);
el.stagePage.onclick=e=>slideBy(e.shiftKey?-1:1);
let stageIdle;
function stageControls(){
  if(!presenting)return;
  clearTimeout(stageIdle);el.stage.classList.remove('idle');
  stageIdle=setTimeout(()=>el.stage.classList.add('idle'),2000);
}
el.stage.onpointermove=stageControls;
el.stage.addEventListener('wheel',e=>{
  e.preventDefault();
  if(Math.abs(e.deltaY)<4)return;
  const t=performance.now(),gap=t-lastTurn;
  lastTurn=t;
  if(gap>175)slideBy(e.deltaY<0?-1:1);
},{passive:false});
window.addEventListener('keydown',e=>{
  if(e.isComposing||e.altKey||document.querySelector('dialog[open]'))return;
  const key=e.key.toLowerCase(),cmd=e.metaKey||e.ctrlKey;
  if(presenting){
    if(cmd&&key==='p'){e.preventDefault();endShow();printDoc();return}
    if(cmd)return;
    if(key==='escape'||key==='f')endShow();
    else if(key==='home')showSlide(1);
    else if(key==='end')showSlide(reader.pagesCount);
    else if(key==='['||key===']')setLight(+el.brightness.value+(key==='['?-5:5));
    else if([' ','enter'].includes(key)&&e.target.closest('button'))return;
    else if(key===' '&&e.shiftKey||['arrowleft','arrowup','pageup','backspace'].includes(key))slideBy(-1);
    else if(['arrowright','arrowdown','pagedown',' ','enter'].includes(key))slideBy(1);
    else return;
    e.preventDefault();return;
  }
  if(key==='escape'){
    if(printing)printCancel=true;
    else if(pending){cancelPending();note()}
    else if(!el.morePanel.hidden){menu();el.more.focus()}
    else if(!el.findbar.hidden)closeSearch();
    else if(!el.markbar.hidden)editBar(false);
    else if(!el.rail.hidden)changePanel(false);
    else return;
    e.preventDefault();return;
  }
  const field=e.target.matches('input,textarea,select,[contenteditable="true"]');
  if(key==='?'&&!field){e.preventDefault();menu();el.help.showModal();return}
  if(key==='o'&&(cmd||!field)){e.preventDefault();menu();choose();return}
  if(!ready)return;
  if(cmd&&key==='g'&&!el.findbar.hidden){e.preventDefault();runSearch(true,e.shiftKey);return}
  if(cmd&&key==='h'&&e.shiftKey&&selectedRange()){e.preventDefault();highlightSelection();return}
  if(cmd&&['f','p','s'].includes(key)){
    e.preventDefault();menu();
    if(key==='f')openSearch();
    else {if(field)e.target.blur();if(key==='p')printDoc();else askSave()}
    return;
  }
  if(field)return;
  if(cmd){
    if(key==='z'&&!active.office){e.preventDefault();historyStep(e.shiftKey);return}
    if(key==='['||key===']'){e.preventDefault();rotate(key==='['?-1:1);return}
    if(!['=','+','-','0','\\'].includes(key))return;
  }
  if(!el.morePanel.hidden&&['enter',' ','tab'].includes(key))return;
  switch(key){
    case '=':case '+':scale(1.2);break;
    case '-':scale(1/1.2);break;
    case '0':setManualZoom(1);break;
    case '1':useSpread(false);break;
    case '2':useSpread(!paired);break;
    case 'a':editBar(el.markbar.hidden);break;
    case 'b':togglePin();break;
    case 's':changePanel(el.rail.hidden);break;
    case 'r':rotate(e.shiftKey?-1:1);break;
    case 'w':case '\\':fit();break;
    case 'f':if(e.shiftKey)present();else fullscreen();break;
    case 'g':el.page.focus();el.page.select();break;
    case 'arrowleft':case 'arrowright':
      if(el.container.scrollWidth>el.container.clientWidth+2)return;
      step(key==='arrowleft'?-1:1);break;
    case 'home':changePage(1);break;
    case 'end':changePage(reader.pagesCount);break;
    case 'arrowdown':case 'arrowup':case 'pagedown':case 'pageup':case ' ':
      if(key===' '&&e.target.closest('button'))return;
      const dir=key==='arrowup'||key==='pageup'||key===' '&&e.shiftKey?-1:1;
      if(!key.startsWith('arrow')&&(paired?pairFit:reader.currentScaleValue)==='page-fit')step(dir);
      else el.container.scrollBy({top:dir*(key.startsWith('arrow')?46:Math.round(el.container.clientHeight*.88))});
      break;
    case '[':case ']':
      setLight(+el.brightness.value+(key==='['?-5:5));
      if(document.fullscreenElement)note('Brightness '+el.value.textContent,800);
      break;
    default:return;
  }
  menu();e.preventDefault();
});

// Text-selection highlights are stored relative to each page, so they follow zoom and rotation.
function textHighlightRect(rect,geom){
  const box=geom.div.getBoundingClientRect();
  if(!box.width||!box.height)return;
  const [l,t]=unrotate(clamp((rect.left-box.left)/box.width,0,1),clamp((rect.top-box.top)/box.height,0,1),geom.angle);
  const [r,b]=unrotate(clamp((rect.right-box.left)/box.width,0,1),clamp((rect.bottom-box.top)/box.height,0,1),geom.angle);
  if(l===r||t===b)return;
  return [Math.min(l,r)*geom.w,Math.min(t,b)*geom.h,Math.abs(r-l)*geom.w,Math.abs(t-b)*geom.h];
}
function selectedRange(){
  if(!ready||!active||active.office||mode!=='browse'||presenting)return;
  const sel=window.getSelection();
  if(!sel?.rangeCount||sel.isCollapsed)return;
  const range=sel.getRangeAt(0);
  if(!el.viewer.contains(range.commonAncestorContainer))return;
  return range;
}
function selectionAction(){
  const range=selectedRange();
  if(!range)return;
  const bounds=range.getBoundingClientRect(),area=el.container.getBoundingClientRect();
  if(!bounds.width||!bounds.height||bounds.bottom<area.top||bounds.top>area.bottom)return;
  el.selectHighlight.style.left=px(clamp((bounds.left+bounds.right)/2-52,10,window.innerWidth-124));
  el.selectHighlight.style.top=px(clamp(bounds.top>area.top+48?bounds.top-44:bounds.bottom+8,area.top+5,window.innerHeight-44));
  el.selectHighlight.hidden=false;
}
function highlightSelection(){
  const range=selectedRange();el.selectHighlight.hidden=true;
  if(!range)return;
  const additions=[];
  for(const layer of el.viewer.querySelectorAll('.textLayer')){
    if(!range.intersectsNode(layer))continue;
    const n=Number(layer.closest('.page')?.dataset.pageNumber),geom=n&&dimsOf(n);
    if(!geom)continue;
    const nodes=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);
    for(let node=nodes.nextNode();node;node=nodes.nextNode()){
      if(!range.intersectsNode(node)||!node.data.trim())continue;
      const part=document.createRange();
      part.setStart(node,node===range.startContainer?range.startOffset:0);
      part.setEnd(node,node===range.endContainer?range.endOffset:node.length);
      if(part.collapsed)continue;
      for(const rect of part.getClientRects()){
        const block=textHighlightRect(rect,geom);
        if(!block)continue;
        additions.push({n,w:geom.w,h:geom.h,tool:'highlight',color:penSettings.highlight[0],size:1,block,pts:[block.slice(0,2)]});
      }
    }
  }
  if(!additions.length)return;
  window.getSelection().removeAllRanges();
  if(!showInk)toggleInk(true);
  commitMark([...active.ink,...additions]);note(keys('Highlighted · ⌘Z to undo'),1700);
}
el.selectHighlight.onpointerdown=e=>e.preventDefault();
el.selectHighlight.onclick=highlightSelection;
el.viewer.addEventListener('pointerup',e=>{if(e.button===0&&mode==='browse')requestAnimationFrame(selectionAction)});
document.addEventListener('pointerdown',e=>{if(!el.selectHighlight.contains(e.target))el.selectHighlight.hidden=true});
document.addEventListener('selectionchange',()=>{if(!selectedRange())el.selectHighlight.hidden=true});
el.container.addEventListener('scroll',()=>{el.selectHighlight.hidden=true},{passive:true});
if(receiving)window.opener.postMessage('dark:ready',tabOrigin);


export {loadFile, note};
