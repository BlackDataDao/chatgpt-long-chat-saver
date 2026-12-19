/* Injected functions are self-contained, execute only in the selected tab.
   Authentication stays within that tab; no token is returned or saved. */
async function readConversationPage(expectedURL, mode, cursor) {
 const u=new URL(expectedURL), here=new URL(location.href);
 if(here.origin!==u.origin||here.pathname!==u.pathname||!['chatgpt.com','chat.openai.com'].includes(here.hostname))throw Error('The original chat has changed. Reopen the extension.');
 const id=here.pathname.match(/\/c\/([-\w]+)(?:\/|$)/)?.[1];
 if(!id)throw Error('This is not a specific chat page.');
 let token;
 try {
  const s=await fetch('/api/auth/session',{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(s.ok)token=(await s.json()).accessToken;
 }catch{}
 const headers={Accept:'application/json'};
 if(typeof token==='string'&&token)headers.Authorization='Bearer '+token;
 const path=mode==='legacy'?'/backend-api/conversation/'+encodeURIComponent(id):'/backend-api/conversations/'+encodeURIComponent(id);
 const endpoint=new URL(path,here.origin);
 if(mode!=='legacy'){endpoint.searchParams.set('num_turns','100');if(cursor)endpoint.searchParams.set('before',cursor);}
 const resp=await fetch(endpoint,{headers,credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(45000)});
 if(!resp.ok)throw Error('Failed to read the conversation (HTTP '+resp.status+').');
 const payload=await resp.json();
 if(!payload||(!Array.isArray(payload.messages)&&(!payload.mapping||typeof payload.mapping!=='object')))throw Error('The conversation API returned an unrecognized data format.');
 if((payload.conversation_id&&payload.conversation_id!==id)||(payload.id&&typeof payload.id==='string'&&payload.id!==id&&payload.mapping))throw Error('Conversation ID mismatch.');
 // Keep the data needed for active-branch reconstruction, excluding hidden reasoning content.
 const clean = m => {
   if(!m||typeof m!=='object')return null;
   const role=m.author?.role||m.role, meta=m.metadata||{};
   if(['thoughts','reasoning_recap','reasoning','analysis'].includes(m.content?.content_type)||!['user','assistant'].includes(role)||meta.is_visually_hidden_from_conversation||meta.is_hidden_from_conversation||meta.is_system_message||meta.is_user_system_message||m.recipient&&m.recipient!=='all'||m.channel&&!['final','commentary'].includes(m.channel))return null;
   // Avoid exporting unrelated session metadata. Only message content and citation / attachment information.
   return {id:m.id,role,create_time:m.create_time??m.created_at,recipient:m.recipient,channel:m.channel,content:m.content??m.text,metadata:{citations:meta.citations,content_references:meta.content_references,references:meta.references,search_result_groups:meta.search_result_groups,attachments:meta.attachments}};
 };
 if(Array.isArray(payload.messages)){
  return {conversation_id:payload.conversation_id||id,title:payload.title||document.title,page_info:payload.page_info, messages:payload.messages.map(x=>({id:x?.id||x?.message?.id,message:clean(x?.message||x)}))};
 }
 const mapping={};
 for(const [k,n] of Object.entries(payload.mapping)){mapping[k]={parent:n.parent,message:clean(n.message)};}
 return {id,title:payload.title||document.title,current_node:payload.current_node,mapping,page_info:payload.page_info};
}
async function getImageAsset(expectedURL,pointer) {
 const here=new URL(location.href),source=new URL(expectedURL);
 if(here.origin!==source.origin||here.pathname!==source.pathname||!['chatgpt.com','chat.openai.com'].includes(here.hostname))throw Error('The chat page has changed.');
 const cid=here.pathname.match(/\/c\/([-\w]+)(?:\/|$)/)?.[1];
 const fid=String(pointer).match(/^(?:(?:file-service|sediment):\/\/)?(file[-_][\w-]+)$/)?.[1];
 if(!cid||!fid)return {error:'Could not identify the original image resource'};
 let token;
 try{const r=await fetch('/api/auth/session',{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(15000)});if(r.ok)token=(await r.json()).accessToken;}catch{}
 const headers={Accept:'application/json'};if(typeof token==='string'&&token)headers.Authorization='Bearer '+token;
 const paths=['/backend-api/files/download/'+encodeURIComponent(fid)+'?conversation_id='+encodeURIComponent(cid)+'&inline=true','/backend-api/files/'+encodeURIComponent(fid)+'/download','/backend-api/conversation/'+encodeURIComponent(cid)+'/attachment/'+encodeURIComponent(fid)+'/download'];
 const trusted=u=>u.protocol==='https:'&&(u.origin===here.origin||/(^|\.)(oaiusercontent\.com|oaistatic\.com|blob\.core\.windows\.net)$/.test(u.hostname));
 const toData=async(blob)=>{
  if(!/^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(blob.type)||blob.size>20*1024*1024||!blob.size)throw Error('Unsupported image format or larger than 20 MB.');
  return new Promise((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(fr.result);fr.onerror=()=>reject(Error('Failed to read image'));fr.readAsDataURL(blob);});
 };
 for(const path of paths){
  try{
   const res=await fetch(path,{headers,credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(20000)});
   if(!res.ok)continue;
   if(res.headers.get('Content-Type')?.startsWith('image/'))return {data:await toData(await res.blob())};
   const obj=await res.json();if(typeof obj.download_url!=='string')continue;
   const downloadURL=new URL(obj.download_url,here.origin);if(!trusted(downloadURL))continue;
   // Signed media URLs are one-use local retrieval; never sent to an unrelated service.
   const f=await fetch(downloadURL,{credentials:downloadURL.origin===here.origin?'same-origin':'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000)});
   if(f.ok)return {data:await toData(await f.blob())};
  }catch{}
 }
 return {error:'Could not download the original image (the link may have expired, lack access permission, or the API may have changed)'};
}
// Rendered media sweep. State exists only in the extension's isolated world on the source tab.
async function mediaSweep(expectedURL,action,knownIds) {
 const here=new URL(location.href),source=new URL(expectedURL);
 if(here.origin!==source.origin||here.pathname!==source.pathname)throw Error('The chat page has changed.');
 const stateKey='__localChatArchiveVisualSweepV1';
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const pickNodes=()=>[...document.querySelectorAll('[data-message-id],[data-content-search-unit-key]')].filter(e=>{
   const key=e.getAttribute('data-content-search-unit-key')||'';
   return e.hasAttribute('data-message-id')||/:(user|assistant)$/.test(key);
 });
 const findScroller=()=>{
  const nodes=pickNodes(), seed=nodes.find(e=>e.getBoundingClientRect().height>20)||document.querySelector('main');
  let p=seed,best=null;
  while(p){const s=getComputedStyle(p),range=p.scrollHeight-p.clientHeight;if(range>100&&/(auto|scroll|overlay)/.test(s.overflowY)){best=p;break;}p=p.parentElement;}
  return best||document.scrollingElement;
 };
 if(action==='start'){
  const sc=findScroller();if(!sc)return {done:true,media:[],warnings:['No chat scroll container was detected.']};
  globalThis[stateKey]={sc,original:sc.scrollTop,seen:new Set(),atBottom:0,steps:0,visited:new Set(),unmatched:0};
  sc.scrollTop=0;await sleep(850);
 }
 const s=globalThis[stateKey];
 if(!s)return {done:true,media:[],warnings:['Chart capture could not be initialized.']};
 if(action==='end'){try{s.sc.scrollTop=s.original;}catch{}delete globalThis[stateKey];return {done:true,media:[],visited:s.visited.size,unmatched:s.unmatched};}
 const ids=new Set(knownIds), media=[];
 const labelOf=(el,kind)=>((el.getAttribute('alt')||el.getAttribute('aria-label')||'').slice(0,160)||kind);
 const toPNG=async(el,kind)=>{
  if(kind==='Canvas chart'){try{return el.toDataURL('image/png');}catch{return null;}}
  if(kind==='SVG chart'){
   const rect=el.getBoundingClientRect(),clone=el.cloneNode(true);
   clone.setAttribute('xmlns','http://www.w3.org/2000/svg');clone.setAttribute('width',Math.ceil(rect.width));clone.setAttribute('height',Math.ceil(rect.height));
   const from=[el,...el.querySelectorAll('*')], to=[clone,...clone.querySelectorAll('*')];
   if(to.length>25000)return null;
   const props=['fill','stroke','stroke-width','stroke-dasharray','fill-opacity','stroke-opacity','opacity','font-family','font-size','font-weight','text-anchor','dominant-baseline','color','display','visibility'];
   for(let i=0;i<to.length;i++){
    const a=from[i],b=to[i];if(!a||!b)continue;
    for(const at of [...b.attributes])if(/^on/i.test(at.name)||/(href|src)$/i.test(at.name)&&!at.value.startsWith('#')||/url\s*\(\s*[^#]/i.test(at.value))b.removeAttribute(at.name);
    const st=getComputedStyle(a);
    for(const prop of props){const val=st.getPropertyValue(prop);if(val&&!/url\(/i.test(val))b.style.setProperty(prop,val);}
   }
   clone.querySelectorAll('script,foreignObject,iframe,object,image,animate,set').forEach(x=>x.remove());
   const xml=new XMLSerializer().serializeToString(clone);
   const obj=URL.createObjectURL(new Blob([xml],{type:'image/svg+xml'}));
   try{return await new Promise(resolve=>{const im=new Image();const timer=setTimeout(()=>resolve(null),4000);im.onload=()=>{clearTimeout(timer);try{const c=document.createElement('canvas');const scale=Math.min(2,2000/Math.max(rect.width,rect.height));c.width=Math.max(1,Math.round(rect.width*scale));c.height=Math.max(1,Math.round(rect.height*scale));c.getContext('2d').drawImage(im,0,0,c.width,c.height);resolve(c.toDataURL('image/png'));}catch{resolve(null);}};im.onerror=()=>{clearTimeout(timer);resolve(null);};im.src=obj;});}finally{URL.revokeObjectURL(obj);}
  }
  if(kind==='image'){
   try{
    if(el.complete&&el.naturalWidth){const c=document.createElement('canvas'),scale=Math.min(1,2200/Math.max(el.naturalWidth,el.naturalHeight));c.width=Math.max(1,Math.round(el.naturalWidth*scale));c.height=Math.max(1,Math.round(el.naturalHeight*scale));c.getContext('2d').drawImage(el,0,0,c.width,c.height);return c.toDataURL('image/png');}
   }catch{}
   // Read an already loaded local blob or same-origin image; no arbitrary third-party requests.
   try{
    const url=new URL(el.currentSrc||el.src,here.origin);if(url.origin!==here.origin&&!url.href.startsWith('blob:'+here.origin+'/'))return null;
    const r=await fetch(url,{credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)return null;const b=await r.blob();if(!/^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(b.type)||b.size>20*1024*1024)return null;
    return await new Promise(resolve=>{const fr=new FileReader();fr.onload=()=>resolve(fr.result);fr.onerror=()=>resolve(null);fr.readAsDataURL(b);});
   }catch{return null;}
  }
  return null;
 };
 const nodes=pickNodes();
 for(const node of nodes){
  const raw=node.getAttribute('data-message-id')||(node.getAttribute('data-content-search-unit-key')||'').replace(/:(user|assistant)$/,'');
  const matched=ids.has(raw)?raw:raw.split(/[:/|]/).find(k=>ids.has(k));
  if(!matched)continue;
  const messageKey=matched;
  s.visited.add(messageKey);
  const elements=[...node.querySelectorAll('img,svg,canvas')].filter(el=>{
   const r=el.getBoundingClientRect();return r.width>=140&&r.height>=70&&r.bottom>=-100&&r.top<=innerHeight+100&&(!el.closest('button')||el.tagName==='IMG')&&!el.closest('[aria-hidden="true"]')&&!(el.tagName.toLowerCase()==='svg'&&el.parentElement?.closest('svg'));
  });
  for(const [i,el] of elements.entries()){
   const kind=el.tagName.toLowerCase()==='svg'?'SVG chart':el.tagName.toLowerCase()==='canvas'?'Canvas chart':'image';
   const label=labelOf(el,kind);
   const key=messageKey+'|'+kind+'|'+i+'|'+(el.getAttribute('src')||'')+'|'+label;
   if(s.seen.has(key))continue;
   const data=await toPNG(el,kind);
   if(data&&data.length<28e6){s.seen.add(key);media.push({messageId:messageKey,kind,label,data});}
   else{if(!s.seen.has(key+'|failed')){s.seen.add(key+'|failed');media.push({messageId:messageKey,kind,label,error:'Rendered media could not be captured'});}}
  }
 }
 s.steps++;
 const max=Math.max(0,s.sc.scrollHeight-s.sc.clientHeight);
 const atBottom=s.sc.scrollTop>=max-8;
 s.atBottom=atBottom?s.atBottom+1:0;
 if(!atBottom)s.sc.scrollTop=Math.min(max,s.sc.scrollTop+Math.max(280,Math.floor(s.sc.clientHeight*.70)));
 await sleep(atBottom?650:380);
 const done=s.atBottom>=3||s.steps>=1000;
 return {media,done,step:s.steps,visited:s.visited.size,position:s.sc.scrollTop,max:Math.max(1,s.sc.scrollHeight-s.sc.clientHeight),limit:s.steps>=1000};
}
