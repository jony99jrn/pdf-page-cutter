/* PDF Page Cutter | Tools By JRN */
pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const $=id=>document.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

const MODES={
  extract:{title:'Extract pages',working:'Extracting pages',scene:'extract',suffix:'extracted',
    hint:'Pick the pages you want to keep. They are saved as a new PDF.'},
  delete:{title:'Delete pages',working:'Deleting pages',scene:'cut',suffix:'edited',
    hint:'Pick the pages you want to remove. All other pages are kept.'},
  insert:{title:'Add pages',working:'Adding pages',scene:'add',suffix:'with-added-pages',
    hint:'Choose your main PDF and the position, then the PDF to add pages from.'}
};

let S;
function resetState(){
  if(S&&S.lastUrl)URL.revokeObjectURL(S.lastUrl);
  S={mode:null,base:null,ins:null,sel:new Set(),insSel:new Set(),pos:0,busy:false,
     baseGrid:null,insGrid:null,lastUrl:null,lastName:''};
}
resetState();

/* ---------- helpers ---------- */
function showErr(m){
  const t=$('err');
  if(!m){t.hidden=true;return}
  $('errText').textContent=m;
  t.hidden=false;
}
$('errClose').onclick=()=>showErr('');
function plural(n,w){return n+' '+w+(n===1?'':'s')}
function fmtSize(b){return b<1048576?Math.max(1,Math.round(b/1024))+' KB':(b/1048576).toFixed(2)+' MB'}
function safeName(n,fallback){
  n=(n||'').trim().replace(/\.pdf$/i,'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').slice(0,120);
  return (n||fallback)+'.pdf';
}
function parseRange(txt,total){
  const out=new Set();
  for(const part of txt.split(',')){
    const p=part.trim();if(!p)continue;
    const m=p.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if(!m)throw new Error('Invalid range: "'+p+'". Use numbers like 1-3, 5, 8-10.');
    let a=+m[1],b=m[2]?+m[2]:a;if(a>b)[a,b]=[b,a];
    if(a<1||b>total)throw new Error('Pages must be between 1 and '+total+' (you typed "'+p+'").');
    for(let i=a;i<=b;i++)out.add(i);
  }
  return out;
}

/* Reading animation: thin bar at the top of the screen plus the drop zone loader */
let reading=0;
function setReading(on,zone){
  reading+=on?1:-1;
  $('readbar').hidden=reading<=0;
  if(zone)zone.classList.toggle('loading',on);
}

/* Read + validate a PDF with BOTH engines so problems show up before processing */
async function readPdf(file){
  if(!file)throw new Error('No file chosen.');
  if(file.type!=='application/pdf'&&!/\.pdf$/i.test(file.name))throw new Error('Please choose a PDF file.');
  if(file.size===0)throw new Error('This file is empty.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  let viewer;
  try{viewer=await pdfjsLib.getDocument({data:bytes.slice()}).promise}
  catch(e){
    if(e&&e.name==='PasswordException')throw new Error('This PDF is password protected. Remove the password first, then try again.');
    throw new Error('Could not read this PDF. The file may be damaged.');
  }
  let doc;
  try{doc=await PDFLib.PDFDocument.load(bytes)}
  catch(e){
    if(e&&/encrypt/i.test(e.name+e.message))throw new Error('This PDF has protection/encryption that prevents safe editing. Remove the protection first, so your pages are not damaged.');
    throw new Error('This PDF could not be processed safely, so it was not opened. (It may be damaged.)');
  }
  if(doc.getPageCount()!==viewer.numPages)throw new Error('This PDF looks inconsistent (page count mismatch). Not safe to edit.');
  return {name:file.name,bytes,viewer,doc,total:doc.getPageCount()};
}

/* Thumbnail grid with lazy rendering and a shimmer until each page is drawn */
function buildGrid(el,pdf,total,isSel,onClick,opts){
  opts=opts||{};
  el.innerHTML='';
  let queue=Promise.resolve();
  const cards=[];
  const io=new IntersectionObserver(entries=>{
    for(const en of entries){
      if(!en.isIntersecting)continue;
      const card=en.target;io.unobserve(card);
      const n=+card.dataset.p;
      queue=queue.then(async()=>{
        try{
          const page=await pdf.getPage(n);
          const vp=page.getViewport({scale:0.35});
          const c=card.querySelector('canvas');
          c.width=vp.width;c.height=vp.height;
          await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
        }catch(e){}
        card.classList.add('ready');
      });
    }
  },{rootMargin:'300px'});
  for(let i=1;i<=total;i++){
    const d=document.createElement('div');
    d.className='pg'+(opts.cls?' '+opts.cls:'');
    d.dataset.p=i;
    d.tabIndex=0;
    d.setAttribute('role','button');
    d.setAttribute('aria-label',opts.label?opts.label(i):'Page '+i);
    d.innerHTML='<div class="sheet"><canvas></canvas></div><small>Page '+i+'</small>';
    d.onclick=()=>onClick(i);
    d.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onClick(i)}};
    el.appendChild(d);cards.push(d);io.observe(d);
  }
  return {refresh(extra){
    cards.forEach((d,i)=>{
      d.classList.toggle('sel',isSel(i+1));
      if(opts.toggle!==false)d.setAttribute('aria-pressed',isSel(i+1)?'true':'false');
      if(extra)extra(d,i+1);
    });
  }};
}

/* ---------- navigation ---------- */
document.querySelectorAll('.strip').forEach(b=>b.onclick=()=>startMode(b.dataset.mode));
$('back').onclick=()=>{
  if(S.busy)return;
  resetState();showErr('');
  $('work').classList.add('hidden');$('home').classList.remove('hidden');
  ['baseUI','insBlock','insUI','dock'].forEach(i=>$(i).classList.add('hidden'));
  $('baseDrop').classList.remove('hidden');$('insDrop').classList.remove('hidden');
  $('baseFile').value='';$('insFile').value='';
  window.scrollTo(0,0);
};
function startMode(m){
  resetState();S.mode=m;showErr('');
  $('home').classList.add('hidden');$('work').classList.remove('hidden');
  $('work').dataset.mode=m;
  $('titleIcon').setAttribute('href','#ic-'+m);
  $('title').textContent=MODES[m].title;$('hint').textContent=MODES[m].hint;
  $('selTools').classList.toggle('hidden',m==='insert');
  $('posRow').classList.toggle('hidden',m!=='insert');
  window.scrollTo(0,0);
}

/* ---------- drop zones ---------- */
function wireDrop(zone,input,handler){
  zone.addEventListener('click',()=>input.click());
  zone.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();input.click()}});
  input.addEventListener('change',e=>{const f=e.target.files[0];input.value='';f&&handler(f)});
  ['dragover','dragenter'].forEach(ev=>zone.addEventListener(ev,e=>{e.preventDefault();zone.classList.add('over')}));
  ['dragleave','drop'].forEach(ev=>zone.addEventListener(ev,e=>{e.preventDefault();zone.classList.remove('over')}));
  zone.addEventListener('drop',e=>{const f=e.dataTransfer.files[0];f&&handler(f)});
}
wireDrop($('baseDrop'),$('baseFile'),loadBase);
wireDrop($('insDrop'),$('insFile'),loadIns);
$('changeBase').onclick=()=>$('baseFile').click();
$('changeIns').onclick=()=>$('insFile').click();
/* A file dropped outside a drop zone should not open in the browser */
['dragover','drop'].forEach(ev=>window.addEventListener(ev,e=>e.preventDefault()));

async function loadBase(file){
  showErr('');
  const zone=$('baseDrop');
  setReading(true,zone);
  try{
    const b=await readPdf(file);
    S.base=b;S.sel=new Set();S.pos=b.total;
    $('bName').textContent=b.name;$('bCount').textContent=plural(b.total,'page');
    $('baseDrop').classList.add('hidden');$('baseUI').classList.remove('hidden');
    $('dock').classList.remove('hidden');
    $('outname').value=safeName(b.name.replace(/\.pdf$/i,'')+'-'+MODES[S.mode].suffix).replace(/\.pdf$/,'');
    if(S.mode==='insert'){
      $('insBlock').classList.remove('hidden');
      const sel=$('pos');sel.innerHTML='';
      sel.add(new Option('At the very start (before page 1)',0));
      for(let i=1;i<b.total;i++)sel.add(new Option('After page '+i,i));
      sel.add(new Option('At the very end (after page '+b.total+')',b.total));
      sel.value=String(S.pos);
      $('baseHelp').textContent='Tip: tap a page below to insert right after it. The orange bar shows the insert position.';
    }else{
      $('baseHelp').textContent=S.mode==='delete'?'Tap pages to mark them for removal.':'Tap pages to keep.';
    }
    S.baseGrid=buildGrid($('baseGrid'),b.viewer,b.total,
      i=>S.mode!=='insert'&&S.sel.has(i),
      i=>{
        if(S.mode==='insert'){S.pos=i;$('pos').value=String(i)}
        else{S.sel.has(i)?S.sel.delete(i):S.sel.add(i)}
        refresh();
      },{cls:S.mode==='delete'?'del':'',toggle:S.mode!=='insert',
         label:i=>S.mode==='insert'?'Insert after page '+i:'Page '+i});
    refresh();
  }catch(e){showErr(e.message)}
  finally{setReading(false,zone)}
}
async function loadIns(file){
  showErr('');
  const zone=$('insDrop');
  setReading(true,zone);
  try{
    const b=await readPdf(file);
    S.ins=b;S.insSel=new Set(Array.from({length:b.total},(_,i)=>i+1));
    $('iName').textContent=b.name;$('iCount').textContent=plural(b.total,'page');
    $('insDrop').classList.add('hidden');$('insUI').classList.remove('hidden');
    S.insGrid=buildGrid($('insGrid'),b.viewer,b.total,i=>S.insSel.has(i),
      i=>{S.insSel.has(i)?S.insSel.delete(i):S.insSel.add(i);refresh()});
    refresh();
  }catch(e){showErr(e.message)}
  finally{setReading(false,zone)}
}

/* ---------- selection controls ---------- */
function rangeInto(inputEl,total,target){
  showErr('');
  const t=inputEl.value.trim();if(!t)return;
  try{const s=parseRange(t,total);target.clear();s.forEach(v=>target.add(v));refresh()}
  catch(e){showErr(e.message)}
}
$('applyRange').onclick=()=>S.base&&rangeInto($('range'),S.base.total,S.sel);
$('range').addEventListener('keydown',e=>e.key==='Enter'&&S.base&&rangeInto($('range'),S.base.total,S.sel));
$('all').onclick=()=>{if(!S.base)return;S.sel=new Set(Array.from({length:S.base.total},(_,i)=>i+1));refresh()};
$('none').onclick=()=>{S.sel.clear();refresh()};
$('insApply').onclick=()=>S.ins&&rangeInto($('insRange'),S.ins.total,S.insSel);
$('insRange').addEventListener('keydown',e=>e.key==='Enter'&&S.ins&&rangeInto($('insRange'),S.ins.total,S.insSel));
$('insAll').onclick=()=>{if(!S.ins)return;S.insSel=new Set(Array.from({length:S.ins.total},(_,i)=>i+1));refresh()};
$('insNone').onclick=()=>{S.insSel.clear();refresh()};
$('pos').onchange=e=>{S.pos=+e.target.value;refresh()};

/* ---------- plan: the list of pages that make up the new PDF ---------- */
function buildPlan(){
  const plan=[];
  const b=S.base;if(!b)return plan;
  if(S.mode==='extract'){
    [...S.sel].sort((x,y)=>x-y).forEach(i=>plan.push({src:'base',i:i-1}));
  }else if(S.mode==='delete'){
    for(let i=1;i<=b.total;i++)if(!S.sel.has(i))plan.push({src:'base',i:i-1});
  }else{
    for(let i=0;i<S.pos;i++)plan.push({src:'base',i});
    if(S.ins)[...S.insSel].sort((x,y)=>x-y).forEach(i=>plan.push({src:'ins',i:i-1}));
    for(let i=S.pos;i<b.total;i++)plan.push({src:'base',i});
  }
  return plan;
}

function refresh(){
  if(!S.base)return;
  S.baseGrid&&S.baseGrid.refresh((d,i)=>{
    d.classList.toggle('pos',S.mode==='insert'&&i===S.pos);
    d.classList.toggle('pos0',S.mode==='insert'&&i===1&&S.pos===0);
  });
  S.insGrid&&S.insGrid.refresh();
  const plan=buildPlan(),b=S.base;
  let msg='',ok=false;
  if(S.mode==='extract'){
    ok=S.sel.size>=1;
    msg=ok?'Selected '+plural(S.sel.size,'page')+'. New PDF will have '+plural(plan.length,'page')+'.':'Select at least one page to keep.';
  }else if(S.mode==='delete'){
    if(S.sel.size===0)msg='Select the pages you want to delete.';
    else if(S.sel.size>=b.total)msg='You selected every page. At least one page must remain.';
    else{ok=true;msg='Deleting '+plural(S.sel.size,'page')+'. New PDF will have '+plural(plan.length,'page')+'.'}
  }else{
    const where=S.pos===0?'at the very start':S.pos===b.total?'at the very end':'after page '+S.pos;
    if(!S.ins)msg='Now choose the PDF to add pages from.';
    else if(S.insSel.size===0)msg='Select at least one page to add.';
    else{ok=true;msg='Adding '+plural(S.insSel.size,'page')+' '+where+'. New PDF will have '+plural(plan.length,'page')+'.'}
  }
  $('summary').textContent=msg;
  $('go').disabled=!ok||S.busy;
}

/* ---------- working overlay (cut, extract and add animations) ---------- */
const PAGE_PARTS=['header.top','main','footer'];
function setInert(on){PAGE_PARTS.forEach(s=>{const el=document.querySelector(s);if(el)el.inert=on})}
function setProg(p){$('pressFill').style.width=Math.round(p*100)+'%'}
function openPress(mode){
  const st=$('stage');
  st.dataset.mode=MODES[mode].scene;
  st.classList.remove('done');
  $('pressTitle').textContent=MODES[mode].working;
  $('pressSub').textContent='';
  setProg(0);
  $('pressActions').hidden=true;
  $('press').classList.add('show');
  document.body.classList.add('noscroll');
  setInert(true);
  $('press').focus();
}
function closePress(){
  $('press').classList.remove('show');
  document.body.classList.remove('noscroll');
  setInert(false);
  $('go').focus();
}
function triggerDownload(){
  if(!S.lastUrl)return;
  const a=document.createElement('a');
  a.href=S.lastUrl;a.download=S.lastName;
  document.body.appendChild(a);a.click();a.remove();
}
$('again').onclick=triggerDownload;
$('closePress').onclick=closePress;
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&$('press').classList.contains('show')&&!$('pressActions').hidden)closePress();
});

/* ---------- create the PDF ---------- */
$('go').onclick=async()=>{
  if(S.busy)return;
  const plan=buildPlan();
  if(!plan.length)return;
  S.busy=true;$('go').disabled=true;showErr('');
  if(S.lastUrl){URL.revokeObjectURL(S.lastUrl);S.lastUrl=null}
  openPress(S.mode);
  const minShow=sleep(2800); // let the animation play at least a couple of loops
  const step=async(p,msg)=>{setProg(p);$('pressSub').textContent=msg;await sleep(260)};
  try{
    await step(.1,'Preparing pages');
    const out=await PDFLib.PDFDocument.create();
    const baseIdx=plan.filter(p=>p.src==='base').map(p=>p.i);
    const insIdx=plan.filter(p=>p.src==='ins').map(p=>p.i);
    await step(.35,'Copying pages');
    // one copy call per source document keeps shared fonts/images from being duplicated
    const baseCopies=baseIdx.length?await out.copyPages(S.base.doc,baseIdx):[];
    const insCopies=insIdx.length?await out.copyPages(S.ins.doc,insIdx):[];
    const mapB=new Map(baseIdx.map((v,k)=>[v,baseCopies[k]]));
    const mapI=new Map(insIdx.map((v,k)=>[v,insCopies[k]]));
    await step(.6,'Building PDF');
    for(const p of plan)out.addPage((p.src==='base'?mapB:mapI).get(p.i));
    try{const t=S.base.doc.getTitle();if(t)out.setTitle(t);const a=S.base.doc.getAuthor();if(a)out.setAuthor(a)}catch(e){}
    const saved=await out.save();
    await step(.85,'Checking the result');

    // integrity check: reopen the result with both engines and verify page count
    const check=await PDFLib.PDFDocument.load(saved);
    if(check.getPageCount()!==plan.length)throw new Error('Check failed: wrong page count. Nothing was downloaded.');
    const v=await pdfjsLib.getDocument({data:saved.slice()}).promise;
    if(v.numPages!==plan.length)throw new Error('Check failed: result could not be verified. Nothing was downloaded.');
    // render the first page to be sure the content is readable
    const pg=await v.getPage(1);const vp=pg.getViewport({scale:0.2});
    const cv=document.createElement('canvas');cv.width=vp.width;cv.height=vp.height;
    await pg.render({canvasContext:cv.getContext('2d'),viewport:vp}).promise;
    v.destroy();

    await minShow;
    setProg(1);
    S.lastUrl=URL.createObjectURL(new Blob([saved],{type:'application/pdf'}));
    S.lastName=safeName($('outname').value,'output');
    triggerDownload();
    $('stage').classList.add('done');
    $('pressTitle').textContent='PDF created';
    $('pressSub').textContent=plural(plan.length,'page')+', '+fmtSize(saved.length)+'. Verified. Your download has started.';
    $('pressActions').hidden=false;
    $('again').focus();
  }catch(e){
    closePress();
    showErr(e&&e.message?e.message:'Something went wrong. Nothing was downloaded.');
  }finally{
    S.busy=false;refresh();
  }
};
