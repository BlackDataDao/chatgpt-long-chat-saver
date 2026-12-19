(() => {
'use strict';
const $=id=>document.getElementById(id),core=ArchiveCore;
let doc=null,htmlText='',previewURL=null,stopped=false,busy=false,imports=[];
const params=new URLSearchParams(location.search),source=params.get('source')||'',tab=Number(params.get('tab'));
document.querySelectorAll('.filepick input[type=file]').forEach(input=>input.addEventListener('change',()=>{input.parentElement.querySelector('.pick-name').textContent=input.files[0]?.name||'No file selected';}));
let canRead=false;
try{const u=new URL(source);canRead=Number.isInteger(tab)&&tab>0&&['chatgpt.com','chat.openai.com'].includes(u.hostname)&&/\/c\/[-\w]+(?:\/|$)/.test(u.pathname);}catch{}
$('source').textContent=canRead?source:'No readable chat tab found. Open a ChatGPT page and click the extension icon, or import the official JSON.';
$('run').disabled=!canRead;
function status(text,active=false){$('status').textContent=text;$('progress').hidden=!active;if(active)$('progress').removeAttribute('value');}
function setBusy(b){busy=b;$('run').disabled=b||!canRead;$('cancel').disabled=!b;$('import').disabled=b;$('importGo').disabled=b;$('withImages').disabled=b;$('withCharts').disabled=b;}
async function call(func,args){
 const results=await chrome.scripting.executeScript({target:{tabId:tab},world:'ISOLATED',func,args});
 if(!results?.length||!results[0].result)throw Error('No data was read. Make sure the original chat is still open and the extension has permission.');
 return results[0].result;
}
async function fetchBranch(){
 status('Reading raw conversation data…',true);
 let first;
 try{first=await call(readConversationPage,[source,'modern',null]);}
 catch(e){status('The current API is unavailable; trying the legacy conversation API…',true);first=await call(readConversationPage,[source,'legacy',null]);}
 if(!Array.isArray(first.messages)){
  return core.normalize(first,{origin:'current chat · raw message tree',url:source});
 }
 const pages=[first],seen=new Set();let page=first,complete=page.page_info?.has_previous_page===false&&page.page_info?.has_next_page!==true,warnings=[];
 if(page.page_info?.has_next_page===true)warnings.push('The latest pagination position cannot be confirmed; the end may be missing.');
 while(page.page_info?.has_previous_page===true){
  if(stopped){warnings.push('Stopped by user; earlier history pagination was not fully read.');break;}
  const cursor=page.page_info.start_cursor;
  if(!cursor||seen.has(cursor)||seen.size>=1000){warnings.push('History pagination cursor is missing, repeated, or hit the limit.');break;}
  seen.add(cursor);
  status('Reading earlier history pages: retrieved '+pages.length+' so far…',true);
  try{
   const next=await call(readConversationPage,[source,'modern',cursor]);
   if(!Array.isArray(next.messages)||!next.messages.length){warnings.push('History pagination returned empty data or an unknown format.');break;}
   pages.unshift(next);page=next;complete=page.page_info?.has_previous_page===false&&first.page_info?.has_next_page!==true;
  }catch(e){warnings.push('Reading earlier history pagination failed: '+String(e.message||e).slice(0,240));break;}
 }
 if(!complete)warnings.push('Could not confirm that all history pagination was retrieved.');
 const merged={...first,messages:pages.flatMap(p=>p.messages),page_info:{has_previous_page:complete?false:true,has_next_page:first.page_info?.has_next_page}};
 return core.normalize(merged,{origin:'current chat · raw data pagination ('+pages.length+' pages)',url:source,paginationComplete:complete,extraWarnings:warnings});
}
function mediaCounts(){
 let assets=0,loaded=0;for(const m of doc.messages)for(const p of m.parts)if(p.type==='asset'&&/image/i.test(p.kind||'')){assets++;if(core.dataImage(p.data))loaded++;}
 return {assets,loaded};
}
async function collectImages(){
 const assets=doc.messages.flatMap(m=>m.parts).filter(p=>p.type==='asset'&&/image/i.test(p.kind||''));
 if(!assets.length)return;
 const cache=new Map();let i=0,totalBytes=0;
 for(const p of assets){
  if(stopped){p.error='export stopped early';continue;}
  status('Downloading original image '+(++i)+' / '+assets.length+'…',true);
  if(core.dataImage(p.data))continue;
  if(cache.has(p.pointer)){Object.assign(p,cache.get(p.pointer));continue;}
  let outcome;
  try{outcome=await call(getImageAsset,[source,p.pointer]);}catch(e){outcome={error:'image fetch failed'};}
  if(outcome.data&&outcome.data.length+totalBytes>280e6)outcome={error:'media memory safety limit reached; not embedded'};
  if(outcome.data)totalBytes+=outcome.data.length;
  cache.set(p.pointer,outcome);Object.assign(p,outcome);
 }
}
async function collectCharts(){
 const ids=doc.messages.map(m=>m.id),byId=new Map(doc.messages.map(m=>[m.id,m]));
 let visited=0,steps=0,done=false,total=0,limit=false;
 try{
  let action='start';
  while(!stopped&&!done){
   const result=await call(mediaSweep,[source,action,ids]);action='next';steps=result.step||steps;visited=result.visited||visited;done=result.done;limit=result.limit;
   status('Capturing history charts: '+steps+' scroll steps, matched '+visited+' / '+ids.length+' messages…',true);
   for(const v of result.media||[]){
    const m=byId.get(v.messageId);if(!m)continue;
    // Do not guess which original asset a rendered image corresponds to.
    // Preserve the independently captured representation, deduplicating exact bytes only.
    if(v.data&&m.parts.some(p=>p.data===v.data))continue;
    if(v.data&&m.visuals.some(x=>x.data===v.data))continue;
    if(!v.data&&m.visuals.some(x=>x.kind===v.kind&&x.label===v.label&&!x.data))continue;
    if(v.data&&total+v.data.length>150e6){doc.warnings.push('Rendered media reached the memory safety limit; remaining charts may be missing.');done=true;break;}
    if(v.data){total+=v.data.length;m.visuals=m.visuals.filter(x=>x.data||!(x.kind===v.kind&&x.label===v.label));}
    m.visuals.push({kind:v.kind,label:v.label,data:v.data,error:v.error});
   }
   if(result.warnings)doc.warnings.push(...result.warnings);
  }
 }catch(e){doc.warnings.push('Chart scan of the page did not finish: '+String(e.message||e).slice(0,200));}
 finally{try{await call(mediaSweep,[source,'end',[]]);}catch{}}
 if(limit||!done||stopped)doc.warnings.push('Web media scan ended early; some charts may not be captured.');
 doc.mediaCoverage='Original images '+mediaCounts().loaded+' / '+mediaCounts().assets+' embedded; chart scan matched '+visited+' / '+ids.length+' messages. Dynamic component coverage cannot be verified independently.';
}
// Run only after the user explicitly requests a region on the source tab.
async function selectRegion(expected){
 if(location.origin+location.pathname!==expected||location.hostname!=='chatgpt.com')return {cancel:true};
 return new Promise(resolve=>{
  const panel=document.createElement('div'),box=document.createElement('div'),tip=document.createElement('div');
  panel.style.cssText='position:fixed;inset:0;z-index:2147483647;cursor:crosshair;touch-action:none';
  tip.style.cssText='position:fixed;top:10px;left:50%;transform:translateX(-50%);background:#173a30;color:white;font:15px system-ui;padding:10px 18px;border-radius:10px;pointer-events:none';
  tip.textContent='Scroll to the chart, drag to select, press Esc to cancel';
  box.style.cssText='position:fixed;outline:2px solid #0f9271;background:#00ab8a20;pointer-events:none;display:none';
  panel.append(tip,box);document.documentElement.append(panel);
  const sc=[...document.querySelectorAll('main,main *,body *')].filter(e=>e.clientHeight>240&&e.scrollHeight>e.clientHeight+80&&/auto|scroll/.test(getComputedStyle(e).overflowY)&&e.clientWidth>innerWidth*.42).sort((a,b)=>b.scrollHeight-a.scrollHeight)[0]||document.scrollingElement;
  let origin,rect,finished=false;
  const timer=setTimeout(()=>end(),120000);
  function end(r){if(finished)return;finished=true;clearTimeout(timer);panel.remove();window.removeEventListener('keydown',key,true);window.removeEventListener('blur',cancel);setTimeout(()=>resolve(r||{cancel:true}),160);}
  function cancel(){end();}
  function key(e){if(e.key==='Escape')end();}
  window.addEventListener('keydown',key,true);window.addEventListener('blur',cancel);
  panel.onwheel=e=>{e.preventDefault();if(!origin)sc.scrollTop+=e.deltaY*(e.deltaMode?20:1);};
  panel.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();panel.setPointerCapture(e.pointerId);tip.hidden=true;origin=[e.clientX,e.clientY];};
  panel.onpointermove=e=>{
   if(!origin)return;
   const [a,b]=origin,x=Math.max(0,Math.min(innerWidth,e.clientX)),y=Math.max(0,Math.min(innerHeight,e.clientY));
   rect={x:Math.min(a,x),y:Math.min(b,y),w:Math.abs(a-x),h:Math.abs(b-y),vw:innerWidth,vh:innerHeight};
   Object.assign(box.style,{display:'block',left:rect.x+'px',top:rect.y+'px',width:rect.w+'px',height:rect.h+'px'});
  };
  panel.onpointerup=e=>{if(!origin)return;panel.onpointermove(e);end(rect.w>12&&rect.h>12?rect:null);};
  panel.onpointercancel=cancel;
 });
}
function targets(){
 const select=$('target'),prior=select.value;select.replaceChildren();
 let n=0,option;
 doc.messages.forEach((m,i)=>{
  if(m.role==='user'){
   n++;option=document.createElement('option');option.value=i;
   option.textContent='Group '+n+' · '+(m.parts.find(p=>p.type==='text')?.text||'media').slice(0,60);
   select.append(option);
  }else if(option)option.value=i;
 });
 if([...select.options].some(o=>o.value===prior))select.value=prior;
 $('crop').disabled=!select.options.length||!canRead||doc.url!==source;
 $('attach').disabled=!select.options.length;
 $('removeShot').disabled=!doc.messages.some(m=>m.visuals.some(v=>v.kind==='manual screenshot'));
}
async function addShot(blob,rect,target){
 if(!blob||blob.size>25*1024*1024)throw Error('Please choose an image under 25 MB.');
 const img=await createImageBitmap(blob);
 try{
  const c=document.createElement('canvas'),sx=rect?img.width/rect.vw:1,sy=rect?img.height/rect.vh:1;
  c.width=Math.round(rect?rect.w*sx:img.width);c.height=Math.round(rect?rect.h*sy:img.height);
  if(!c.width||!c.height||c.width*c.height>25000000)throw Error('Image dimensions are out of range.');
  c.getContext('2d').drawImage(img,-Math.round((rect?.x||0)*sx),-Math.round((rect?.y||0)*sy));
  if(!doc.messages.includes(target))throw Error('The conversation changed; please select again.');
  target.visuals.push({kind:'manual screenshot',label:'manual screenshot',data:c.toDataURL('image/png')});
  prepareDelivery();$('shotInfo').textContent='Image added to the end of the selected group. The screenshot does not clear the original missing record.';
 }finally{img.close();}
}
$('crop').onclick=async()=>{
 if(busy)return;
 const target=doc.messages[Number($('target').value)],home=await chrome.tabs.getCurrent();
 setBusy(true);$('crop').disabled=true;
 try{
  const orig=await chrome.tabs.update(tab,{active:true});
  if(orig.windowId!==home.windowId)throw Error('Please keep the original chat and the workbench in the same window.');
  const r=await call(selectRegion,[source]);if(r.cancel)throw Error('Selection cancelled.');
  const verify=async()=>{const [active]=await chrome.tabs.query({active:true,windowId:home.windowId});if(active?.id!==tab||!active.url||new URL(active.url).origin+new URL(active.url).pathname!==source)throw Error('The current tab changed; selection cancelled.');};
  await verify();
  const data=await chrome.tabs.captureVisibleTab(home.windowId,{format:'png'});
  await verify();
  await addShot(await (await fetch(data)).blob(),r,target);
 }catch(e){$('shotInfo').textContent=e.message+' You can also choose a local screenshot directly.';}
 finally{setBusy(false);targets();await chrome.tabs.update(home.id,{active:true}).catch(()=>{});}
};
$('attach').onchange=async e=>{
 const file=e.target.files[0];if(!file||busy)return;
 try{await addShot(file,null,doc.messages[Number($('target').value)]);}catch(e){$('shotInfo').textContent=e.message;}
 e.target.value='';
};
$('removeShot').onclick=()=>{
 const v=doc.messages[Number($('target').value)]?.visuals;
 const i=v?.map(a=>a.kind).lastIndexOf('manual screenshot');
 if(i>=0){v.splice(i,1);prepareDelivery();$('shotInfo').textContent='Removed the last manual screenshot in this group.';}
 else $('shotInfo').textContent='The selected group has no manual screenshot.';
};

function prepareDelivery(){
 targets();
 doc.warnings=[...new Set(doc.warnings)];
 const c=core.summary(doc);
 doc.auditNotes=c.notes;
 htmlText=core.renderHTML(doc);
 const report=$('report');report.hidden=false;report.classList.toggle('warn',doc.textCoverage!=='branch-reached-start'||!!doc.warnings.length||c.missing>0);
 report.textContent=(doc.textCoverage==='branch-reached-start'?'The current branch of the raw data reaches the first message.':'Text completeness is not verified; do not treat this archive as a complete record.')+'\nUser '+c.user+' · Assistant '+c.assistant+' · media '+c.embedded+' embedded · missing or to verify '+c.missing+'\n'+doc.mediaCoverage+(doc.warnings.length?'\n'+doc.warnings.map(w=>'• '+w).join('\n'):'');
 if(c.notes.length){
 const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='View items to verify';details.append(summary,document.createTextNode(c.notes.join('\n')));report.append(details);}
 $('delivery').hidden=false;$('previewCard').hidden=false;
 if(previewURL)URL.revokeObjectURL(previewURL);
 previewURL=URL.createObjectURL(new Blob([htmlText],{type:'text/html;charset=utf-8'}));$('preview').src=previewURL;
 status('Archive generated. You can download it or save it as PDF.');
}
async function run(){
 if(busy)return;doc=null;stopped=false;setBusy(true);$('report').hidden=true;$('delivery').hidden=true;$('previewCard').hidden=true;
 try{
  doc=await fetchBranch();
  if($('withImages').checked&&!stopped)await collectImages();
  if($('withCharts').checked&&!stopped)await collectCharts();
  else doc.mediaCoverage='Original images '+mediaCounts().loaded+' / '+mediaCounts().assets+' embedded; web charts were not scanned, media completeness not verified.';
  if(stopped)doc.warnings.push('The user ended the export; only data already retrieved is included.');
  prepareDelivery();
 }catch(e){status('Export not completed: '+String(e.message||e).slice(0,350)+'. Try importing the official JSON; a partial web capture will not be presented as a complete chat.');}
 finally{setBusy(false);}
}
function download(data,type,ext){
 const blob=new Blob([data],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=core.filename(doc)+'.'+ext;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
$('run').addEventListener('click',run);
$('cancel').addEventListener('click',()=>{stopped=true;status('Stopping; the original text and media already retrieved will be kept…',true);});
$('html').addEventListener('click',()=>download(htmlText,'text/html;charset=utf-8','html'));
$('json').addEventListener('click',()=>download(JSON.stringify(doc,null,2),'application/json;charset=utf-8','json'));
$('md').addEventListener('click',()=>download(core.renderMD(doc),'text/markdown;charset=utf-8','md'));
$('pdf').addEventListener('click',()=>{
 // Opening the exact offline document in a new tab allows native print preview, no remote PDF service.
 const p=window.open(previewURL,'_blank');
 if(!p){status('The browser blocked the new tab. Allow pop-ups and try again, or download the HTML and press Ctrl+P.');return;}
 status('Offline print document opened. In that tab press Ctrl+P (Mac: Command+P) and choose "Save as PDF".');
});
function importDoc(d){
 if(d?.schema==='chat-archive/1'&&Array.isArray(d.messages)){
  // Normalize untrusted import: keep only public message fields, never execute supplied markup.
  doc={schema:'chat-archive/1',title:String(d.title||'imported chat'),url:String(d.url||''),source:'imported archive JSON',exportedAt:new Date().toISOString(),textCoverage:d.textCoverage==='branch-reached-start'?'branch-reached-start':'unverified',mediaCoverage:'From an existing archive; media completeness not independently verified.',warnings:[...(Array.isArray(d.warnings)?d.warnings.map(String).filter(w=>!w.startsWith('存在未能读取内容的可见消息 ')&&!w.startsWith('已检测到 ')):[]),'The original coverage status of the imported archive was not independently re-verified.'],messages:d.messages.filter(m=>['user','assistant'].includes(m.role)&&!(m.role==='assistant'&&m.parts?.length&&m.parts.every(p=>p.type==='unsupported'&&['thoughts','reasoning_recap','reasoning','analysis'].includes(p.kind)))).map(m=>({id:String(m.id||''),originalContent:m.originalContent,role:m.role,createdAt:m.createdAt,parts:(Array.isArray(m.parts)?m.parts:[]).map(p=>({type:['text','asset','unsupported'].includes(p.type)?p.type:'unsupported',text:typeof p.text==='string'?p.text:'',label:String(p.label||''),kind:String(p.kind||''),pointer:typeof p.pointer==='string'?p.pointer:'',data:core.dataImage(p.data)?p.data:undefined})),references:(Array.isArray(m.references)?m.references:[]).filter(r=>core.safeURL(r.url)).map(r=>({title:String(r.title||r.url),url:r.url,ref:r.ref})),visuals:(Array.isArray(m.visuals)?m.visuals:[]).map(v=>({label:String(v.label||'media'),kind:String(v.kind||''),data:core.dataImage(v.data)?v.data:undefined}))}))};
  if(!doc.messages.length)throw Error('The archive has no visible messages.');
  // Source archive's own coverage flag is not independently verified.
  doc.textCoverage='unverified';
 }else{
  doc=core.normalize(d,{origin:'official or third-party chat JSON'});
  doc.mediaCoverage='JSON import only; images were not fetched online, so original images and web charts may be missing.';
 }
 prepareDelivery();
}
$('import').addEventListener('change',async e=>{
 if(busy)return;
 try{
  const file=e.target.files[0];if(!file)return;
  status('Reading local JSON…',true);
  const raw=JSON.parse(await file.text());
  imports=Array.isArray(raw)?raw:Array.isArray(raw.conversations)?raw.conversations:[raw];
  if(!imports.length)throw Error('No conversations.');
  if(imports.length===1){$('selectConversation').hidden=true;importDoc(imports[0]);}
  else{
   $('select').replaceChildren();imports.forEach((c,i)=>{const opt=document.createElement('option');opt.value=String(i);opt.textContent=String(c.title||'Untitled conversation '+(i+1));$('select').append(opt);});
   $('selectConversation').hidden=false;status('Found '+imports.length+' conversations. Select the chat to export.');
  }
 }catch(e){status('Import failed: '+String(e.message||e).slice(0,220));}
});
$('importGo').addEventListener('click',()=>{try{importDoc(imports[Number($('select').value)]);}catch(e){status('Import failed: '+e.message);}});
})();
