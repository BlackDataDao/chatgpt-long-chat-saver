/* Pure normalization and offline rendering. No network access. */
(() => {
'use strict';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const idOf = x => x?.message?.id || x?.id || '';
const getRole = m => m?.author?.role || m?.role || '';
const allowedType = x => !x || ['text','multimodal_text','image_asset_pointer','code','execution_output'].includes(x);
function visible(m) {
 const role=getRole(m), meta=m?.metadata||{}, channel=m?.channel;
 return ['user','assistant'].includes(role) &&
   !meta.is_visually_hidden_from_conversation && !meta.is_hidden_from_conversation &&
   !meta.is_system_message && !meta.is_user_system_message &&
   (!m.recipient || m.recipient==='all') &&
   (!channel || ['final','commentary'].includes(channel)) ;
}
function extractParts(m) {
 const c=m.content; let raw=Array.isArray(c?.parts)?c.parts:typeof c==='string'?[c]:typeof c?.text==='string'?[c.text]:typeof m.text==='string'?[m.text]:[];
 if(!raw.length && c?.asset_pointer) raw=[c];
 const parts=[], attachmentIds=new Set();
 for(const p of raw){
  if(typeof p==='string'){parts.push({type:'text',text:p});continue;}
  if(!p||typeof p!=='object')continue;
  if(typeof p.text==='string'||typeof p.content==='string'){parts.push({type:'text',text: p.text??p.content});continue;}
  if(typeof p.asset_pointer==='string'){
   parts.push({type:'asset',pointer:p.asset_pointer,kind:p.content_type||'asset',label:p.name||p.content_type||'original media'});attachmentIds.add(p.asset_pointer.split('://').pop());continue;
  }
  parts.push({type:'unsupported',kind:String(p.content_type||p.type||'unknown component')});
 }
 for(const a of m.metadata?.attachments||[]){
  const id=a.id||a.file_id||a.asset_pointer;
  if(typeof id==='string'&&!attachmentIds.has(id.split('://').pop())){
   const image=String(a.mime_type||a.type||'').startsWith('image/')||/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(a.name||'');
   parts.push({type:'asset',pointer:id.includes('://')?id:'file-service://'+id,kind:image?'image_asset_pointer':'attachment',label:a.name||'attachment'});
   attachmentIds.add(id.split('://').pop());
  }
 }
 return parts;
}
function references(m) {
 const out=[], seen=new Set();
 const scan=(v,depth=0)=>{
  if(!v||typeof v!=='object'||depth>7||out.length>=500)return;
  if(Array.isArray(v)){for(const x of v)scan(x,depth+1);return;}
  const url=typeof v.url==='string'?v.url:typeof v.url?.url==='string'?v.url.url:typeof v.url?.uri==='string'?v.url.uri:'';
  if(/^https?:\/\//i.test(url)&&!seen.has(url)){seen.add(url);out.push({url,title:String(v.title||v.name||url),ref:v.ref_id?.ref_type&&v.ref_id?.turn_index!=null&&v.ref_id?.ref_index!=null?'turn'+v.ref_id.turn_index+v.ref_id.ref_type+v.ref_id.ref_index:typeof v.ref_id==='string'?v.ref_id:typeof v.ref==='string'?v.ref:null});}
  for(const k of ['items','entries','results','sources','refs','citation','citations','content_references','references','matched_text','source','attribution'])if(v[k])scan(v[k],depth+1);
 };
 scan(m.metadata?.citations);scan(m.metadata?.content_references);scan(m.metadata?.references);scan(m.metadata?.search_result_groups);
 return out;
}
function normalize(source, {origin='official JSON',url='',paginationComplete,extraWarnings=[]}={}) {
 const warnings=[...extraWarnings];let raw=[],complete=false;
 if(Array.isArray(source.messages)){
  raw=source.messages.map(x=>x?.message||x);
  complete=paginationComplete===true||source.page_info?.has_previous_page===false&&source.page_info?.has_next_page!==true;
  if(!complete) warnings.push('Pagination did not confirm reaching the first message; the text range may be incomplete.');
 } else if(source.mapping&&typeof source.mapping==='object'){
  const map=source.mapping, seen=new Set(); let cursor=source.current_node;
  if(!cursor) warnings.push('The current branch pointer is missing, so the selected branch cannot be confirmed.');
  while(cursor){
   if(seen.has(cursor)||!Object.prototype.hasOwnProperty.call(map,cursor)){warnings.push('The message tree has a break or a loop.');break;}
   seen.add(cursor);const node=map[cursor];if(node?.message)raw.push(node.message);
   if(!Object.prototype.hasOwnProperty.call(node,'parent')){warnings.push('The message tree is missing a parent field.');break;}
   cursor=node.parent;
  }
  raw.reverse(); complete=!!source.current_node&&!cursor&&source.page_info?.has_previous_page!==true;
 } else throw Error('Unsupported conversation data structure.');
 raw=raw.filter(m=>!['thoughts','reasoning_recap','analysis','reasoning'].includes(m?.content?.content_type));
 const seenIds=new Set(),messages=[];let skipped=0;
 for(const m of raw){
  if(!m||!visible(m)){skipped++;continue;}
  const id=String(m.id||'missing-'+messages.length);
  if(seenIds.has(id))continue;
  seenIds.add(id);
  const parts=extractParts(m);
  if(!parts.length){warnings.push('Some messages could not be read; they are marked in the body.');parts.push({type:'unsupported',kind:String(m.content?.content_type||'unknown content')});}
  messages.push({id,role:getRole(m),createdAt:m.create_time??m.created_at??null,parts,references:references(m),visuals:[],originalContent:m.content??m.text});
 }
 if(!messages.length)throw Error('No user or assistant messages available to export.');
 if(messages[0].role!=='user'){complete=false;warnings.push('The first visible message is not a user question; the starting range is unverified.');}
 if(raw.some(m=>m&&['user','assistant'].includes(getRole(m))&&(!m.recipient||m.recipient==='all')&&!m.metadata?.is_visually_hidden_from_conversation&&!m.metadata?.is_hidden_from_conversation&&!m.metadata?.is_system_message&&(!m.channel||['final','commentary'].includes(m.channel))&&!allowedType(m.content?.content_type)))warnings.push('Some visible messages use an unrecognized content format.');
 if(messages.some(m=>m.parts.some(p=>p.type==='unsupported'))) warnings.push('Some components cannot be fully converted from their raw form into a static document.');
 if(warnings.some(w=>/pagination|not confirmed|missing|break|could not be read|starting range/.test(w)))complete=false;
 return {schema:'chat-archive/1',title:String(source.title||'ChatGPT chat'),url,source:origin,exportedAt:new Date().toISOString(),textCoverage:complete?'branch-reached-start':'unverified',warnings,messages,excludedNonvisible:skipped,mediaCoverage:'not-verified'};
}
function dateLabel(t){if(t==null)return '';try{const d=new Date(typeof t==='number'&&t<1e12?t*1000:t);return isNaN(d)?'':d.toLocaleString('zh-CN',{hour12:false});}catch{return '';}}
function indexEntries(doc){
 return doc.messages.flatMap((m,i)=>{
  if(m.role!=='user')return [];
  const t=m.parts.filter(p=>p.type==='text').map(p=>p.text).join(' ').replace(/\s+/g,' ').trim();
  return [{id:'m'+(i+1),label:Array.from(t).slice(0,180).join('')+(Array.from(t).length>180?'…':'')||'Image or attachment question'}];
 });
}
function safeURL(v){try{const u=new URL(v);return ['http:','https:','mailto:'].includes(u.protocol)?u.href:'';}catch{return '';}}
const dataImage = v => typeof v==='string'&&/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml|bmp);base64,[A-Za-z0-9+/=]+$/i.test(v);
// Only allow passive, semantic markup. Raw user HTML is escaped, not executed.
function sanitize(html){
 const d=new DOMParser().parseFromString(html,'text/html');
 const good=new Set('A ABBR B BLOCKQUOTE BR CODE DEL DIV EM H1 H2 H3 H4 H5 H6 HR I KBD LI OL P PRE S SPAN STRONG SUB SUP TABLE TBODY TD TH THEAD TR UL'.split(' '));
 for(const el of [...d.body.querySelectorAll('*')]){
  if(!good.has(el.tagName)){
   if(el.tagName==='IMG'){const alt=el.getAttribute('alt')||'external image';const href=safeURL(el.getAttribute('src'));const span=d.createElement('span');span.textContent='[original image: '+alt+']';if(href){const a=d.createElement('a');a.href=href;a.textContent=' original link';span.append(a);}el.replaceWith(span);}
   else if(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','FORM'].includes(el.tagName)){el.remove();}
   else{el.replaceWith(...el.childNodes);}
   continue;
  }
  for(const a of [...el.attributes]){
   const key=a.name.toLowerCase();
   if(el.tagName==='A'&&key==='href'){const href=safeURL(a.value);if(href)el.setAttribute('href',href);else el.removeAttribute(a.name);}
   else if(['colspan','rowspan','start'].includes(key)&&/^\d+$/.test(a.value)){}
   else if(key==='class'&&el.tagName==='CODE'&&/^language-[\w+-]+$/.test(a.value)){}
   else el.removeAttribute(a.name);
  }
  if(el.tagName==='A')el.setAttribute('rel','noreferrer noopener');
 }
 return d.body.innerHTML;
}
// Preserve LaTeX delimiters and contents, rather than letting Markdown consume backslashes.
if(globalThis.marked){
 marked.use({extensions:[
  {name:'archiveMathBlock',level:'block',start(src){const i=src.search(/(?:^|\n)(?:\$\$|\\\[)/);return i<0?undefined:i;},tokenizer(src){
   const m=src.match(/^(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])(?:\n|$)/);
   if(m)return {type:'archiveMathBlock',raw:m[0],text:m[1]};
  },renderer(t){return '<pre>'+esc(t.text)+'</pre>';}},
  {name:'archiveMathInline',level:'inline',start(src){const i=src.search(/\\\(|\$\$/);return i<0?undefined:i;},tokenizer(src){
   const m=src.match(/^(\\\([\s\S]+?\\\)|\$\$[\s\S]+?\$\$)/);
   if(m)return {type:'archiveMathInline',raw:m[0],text:m[0]};
  },renderer(t){return '<code>'+esc(t.text)+'</code>';}}
 ]});
}
function md(text){
 if(!globalThis.marked||typeof DOMParser==='undefined')return '<pre class="raw">'+esc(text)+'</pre>';
 const renderer=new marked.Renderer();
 renderer.html=token=>esc(token.text||token.raw||'');
 renderer.image=token=>{const href=safeURL(token.href);return '<span>[original image: '+esc(token.text||'image')+']'+(href?' <a href="'+esc(href)+'">original link</a>':'')+'</span>';};
 return sanitize(marked.parse(text,{renderer,gfm:true,breaks:true}));
}
function mediaHTML(v){return dataImage(v?.data)?'<figure><img src="'+v.data+'" alt="'+esc(v.label||'original image or chart')+'"><figcaption>'+esc(v.label||'original media')+'</figcaption></figure>':'<p class="missing">[cannot embed: '+esc(v?.label||'original media')+(v?.error?' · '+esc(v.error):'')+']</p>';}
// Static diagram subset. Never evaluate expressions or insert raw markup.
function diagram(raw){
 try{
 const fail=()=>{throw Error('unsupported diagram')};
 if(raw.length>500000)fail();
 let budget=1500000;
 const xml=v=>esc(String(v).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>'));
 let src=raw.replace(/\{#each\s+(\[[\s\S]*?\])\s+as\s+(\w+)(?:\s*,\s*(\w+))?\s*\}([\s\S]*?)\{\/each\}/g,(_,arr,key,index,body)=>{
  const items=JSON.parse(arr.replace(/"(?:[^"\\]|\\.)*"|([,{]\s*)([A-Za-z_]\w*)\s*:/g,(s,a,k)=>a?a+'"'+k+'":':s).replace(/,\s*([}\]])/g,'$1'));
  if(items.length>500||items.length*body.length>budget)fail();
  return items.map((item,i)=>{
   function read(expr){
    if(/^-?[0-9.]+$/.test(expr.trim()))return expr.trim();
    const m=expr.trim().match(/^(\w+)(?:\.(\w+))?(?:\s*([-+*/])\s*(-?\d+(?:\.\d+)?))?$/);
    if(!m)fail();
    let v=m[1]===key?item:m[1]===index?i:fail();
    if(m[2])v=v&&Object.hasOwn(v,m[2])?v[m[2]]:fail();
    if(m[3]){if(typeof v!=='number')fail();const n=Number(m[4]);v=m[3]==='+'?v+n:m[3]==='-'?v-n:m[3]==='*'?v*n:v/n;}
    if(!Number.isFinite(v)&&typeof v!=='string')fail();
    if(String(v).length>4096)fail();
    return xml(v);
   }
   const line=body.replace(/(=\s*)?\{(?:`([^`]*)`|([^{}]+))\}/g,(_,eq,t,e)=>{
     const v=t===undefined?read(e):t.replace(/\$\{([^{}]+)\}/g,(_,q)=>read(q));
     budget-=v.length;if(budget<0)fail();return eq?eq+'"'+v+'"':v;
   });budget-=line.length;if(budget<0)fail();return line;
  }).join('');
 });
 src=src.replace(/=\{(-?[\d.]+)\}/g,'="$1"').replace(/=\{("[^"]*")\}/g,'=$1');
 if(/[{}]/.test(src))fail();
 const tags=new Set('svg g rect circle ellipse line polyline polygon path text tspan title desc defs marker linearGradient radialGradient stop clipPath'.split(' '));
 const attrs=new Set('id viewBox preserveAspectRatio width height x y x1 y1 x2 y2 dx dy r rx ry cx cy d points transform fill color opacity fill-rule fill-opacity stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-opacity font-size font-weight font-family text-anchor dominant-baseline alignment-baseline letter-spacing text-length length-adjust marker-end marker-start refX refY markerWidth markerHeight orient markerUnits offset stop-color stop-opacity clip-path'.split(' '));
 let stack=[],out='',view,root=false;
 const tokens=/<[^<>]+>|[^<]+/gy;
 let pos=0;
 while(pos<src.length){
  const tok=tokens.exec(src)?.[0];if(!tok)fail();pos=tokens.lastIndex;
  if(tok[0]!=='<'){if(tok.trim()&&!['text','tspan','title','desc'].includes(stack.at(-1)))fail();out+=xml(tok);continue;}
  const m=tok.match(/^<(\/?)(\w+)([\s\S]*?)(\/?)>$/);if(!m||!tags.has(m[2]))fail();
  const tag=m[2];
  if(m[1]){if(stack.pop()!==tag)fail();out+='</'+tag+'>';continue;}
  if(!stack.length){if(root||tag!=='svg')fail();root=true;}else if(tag==='svg')fail();
  out+='<'+tag+(tag==='svg'?' xmlns="http://www.w3.org/2000/svg" color="#263440" font-family="sans-serif"':'');
  const seen=new Set();
  for(const a of m[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)){
   let k=a[1],v=a[2]??a[3];
   if(!attrs.has(k))k=k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
   if(!attrs.has(k)||seen.has(k)||tag==='svg'&&['width','height','color','font-family'].includes(k))continue;
   if(/url\s*\(|[\\]|:|&/i.test(v)&&!/^url\(#[\w-]+\)$/.test(v))fail();
   if(k==='viewBox'&&tag==='svg')view=v.trim().split(/[ ,]+/).map(Number);
   seen.add(k);out+=' '+k+'="'+xml(v)+'"';
  }
  if(tag==='svg'){
   if(view?.length!==4||!view.every(Number.isFinite)||view[2]<=0||view[3]<=0)fail();
   const w=Math.min(760,view[2]*1.7);
   out+=' width="'+w+'" height="'+w*view[3]/view[2]+'"';
  }
  if(m[4])out+='/>';else{out+='>';stack.push(tag);}
 }
 if(stack.length||!root)fail();
 const bytes=new TextEncoder().encode(out);let bin='';
 for(let j=0;j<bytes.length;j+=8192)bin+=String.fromCharCode(...bytes.subarray(j,j+8192));
 return 'data:image/svg+xml;base64,'+btoa(bin);
 }catch{return null;}
}
// Parse declarative layouts into inert text and numeric values only.
function layoutParts(m){
 if(m.role!=='assistant')return m;
 const pattern=/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`|<grid(?=[\s>])[^>]*>[\s\S]*?<\/grid\s*>|\{#each\s+[\s\S]*?\{\/each\s*\}/gi;
 const clean=t=>t.replace(/<\/?(?:text|title|caption|badge|row|col|box|spacer|bold|icon|label|card|divider|grid-item|grid)\b[^>]*>/gi,' ').replace(/\*\*/g,'').replace(/\s+/g,' ').trim();
 function read(block){
  if(/^<grid/i.test(block)){
   const items=[...block.matchAll(/<grid-item\b[^>]*>([\s\S]*?)<\/grid-item\s*>/gi)];
   if(!items.length||/\{#each|<svg\b/i.test(block))return null;
   const rows=items.map(([,s])=>{
    const title=s.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if(!title)return null;
    const value=clean(title[1]),label=clean(s.replace(title[0],''));
    if(!value||!label||/[<>{}]/.test(value+label))return null;
    return {value,label};
   });
   if(rows.every(Boolean))return {type:'metrics',rows};
   return null;
  }
  const loop=block.match(/^\{#each\s+(\[[\s\S]*?\])\s+as\s+(\w+)(?:\s*,\s*\w+)?\s*\}([\s\S]*)\{\/each\s*\}$/);
  if(!loop||loop[1].length>100000)return null;
  try{
   const arr=JSON.parse(loop[1].replace(/"(?:[^"\\]|\\.)*"|([,{]\s*)([A-Za-z_]\w*)\s*:/g,(s,a,k)=>a?a+'"'+k+'":':s).replace(/,\s*([}\]])/g,'$1'));
   if(!arr.length||arr.length>500)return null;
   const body=clean(loop[3]),fields=[...body.matchAll(/\{\s*(\w+)\.(\w+)\s*\}/g)];
   if(!fields.length||fields.some(x=>x[1]!==loop[2]))return null;
   const scale=body.slice(fields.at(-1).index+fields.at(-1)[0].length).match(/^\s*\/\s*(\d+(?:\.\d+)?)\s*$/);
   const rows=arr.map(obj=>{
    const line=body.replace(/\{\s*(\w+)\.(\w+)\s*\}/g,(_,key,k)=>{
     if(!Object.hasOwn(obj,k)||!['string','number'].includes(typeof obj[k]))throw Error();
     return String(obj[k]);
    });
    if(/[{}]/.test(line))throw Error();
    if(fields.length===2&&scale&&+scale[1]>0&&typeof obj[fields[1][2]]==='number'){
     const value=obj[fields[1][2]],max=Number(scale[1]);
     return {line,percent:Math.max(0,Math.min(100,value/max*100))};
    }
    return {line};
   });
   return {type:'scores',rows};
  }catch{return null;}
 }
 const parts=[];
 for(const part of m.parts){
  if(part.type!=='text'){parts.push(part);continue;}
  let start=0;
  for(const hit of part.text.matchAll(pattern)){
   const raw=hit[0];if(!/^(?:<grid|\{#each)/i.test(raw))continue;
   if(hit.index>start)parts.push({type:'text',text:part.text.slice(start,hit.index)});
   const item=read(raw);
   if(item)parts.push(item);
   else if(/^<grid/i.test(raw)&&!raw.includes('{#each'))parts.push({type:'text',text:raw.replace(/<\/?grid(?:-item)?\b[^>]*>/gi,'\n\n')});
   else parts.push({type:'unsupported',kind:'dynamic content could not be converted statically; the original is kept in the JSON'});
   start=hit.index+raw.length;
  }
  if(!start)parts.push(part);else if(start<part.text.length)parts.push({type:'text',text:part.text.slice(start)});
 }
 return {...m,parts};
}
function layoutHTML(p){
 if(p.type==='metrics')return '<div class="metrics">'+p.rows.map(r=>'<div><strong>'+esc(r.value)+'</strong><span>'+esc(r.label)+'</span></div>').join('')+'</div>';
 return '<div class="scores">'+p.rows.map(r=>'<div class="score">'+esc(r.line)+(Number.isFinite(r.percent)?'<div class="track"><div style="width:'+r.percent.toFixed(3)+'%"></div></div>':'')+'</div>').join('')+'</div>';
}
function layoutMD(p){return p.rows.map(r=>'- '+(p.type==='metrics'?r.value+' '+r.label:r.line)).join('\n');}
function printable(m){
 if(m.role!=='assistant')return m;
 const parts=[];
 for(const p of m.parts){
  if(p.type!=='text'){parts.push(p);continue;}
  const pattern=/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\2[ \t]*$|<(CodeBlock|AppBlock)\b[^>]*>[\s\S]*?<\/\3>/gmi;
  let pos=0;
  for(const hit of p.text.matchAll(pattern)){
   if(hit.index>pos)parts.push({type:'text',text:p.text.slice(pos,hit.index)});
   if(hit[3]?.toLowerCase()==='appblock')parts.push({type:'unsupported',kind:'interactive app not embedded'});
   else{
    const code=hit[3]?hit[0].replace(/^<CodeBlock\b[^>]*>|<\/CodeBlock>$/gi,''):hit[0].replace(/^[ \t]*(?:`{3,}|~{3,})[^\n]*\n/,'').replace(/\n[ \t]*(?:`{3,}|~{3,})[ \t]*$/,'');
    const fence='`'.repeat(Math.max(3,...(code.match(/`+/g)||[]).map(x=>x.length+1)));
    parts.push({type:'literal',code,source:hit[3]?fence+(hit[0].match(/language="([\w+-]+)"/)?.[1]||'')+'\n'+code+'\n'+fence:hit[0]});
   }
   pos=hit.index+hit[0].length;
  }
  if(!pos)parts.push(p);else if(pos<p.text.length)parts.push({type:'text',text:p.text.slice(pos)});
 }
 return layoutParts(withDiagrams({...m,parts}));
}
function withDiagrams(m){
 if(m.role!=='assistant')return m;
 const visuals=[...(m.visuals||[])],parts=[];
 const slots=visuals.filter(v=>v.kind==='SVG chart'&&dataImage(v.data));
 const pattern=/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`|<svg\b[\s\S]*?<\/svg\s*>/gi;
 const count=m.parts.reduce((n,p)=>n+(p.type==='text'?[...p.text.matchAll(pattern)].filter(a=>/^<svg/i.test(a[0])).length:0),0);
 if(!count)return m;
 for(const p of m.parts){
  if(p.type!=='text'){parts.push(p);continue;}
  let start=0;
  for(const hit of p.text.matchAll(pattern)){
   if(!/^<svg/i.test(hit[0]))continue;
   if(hit.index>start)parts.push({type:'text',text:p.text.slice(start,hit.index)});
   const snapshot=count===1&&slots.length===1?slots[0]:null;
   if(snapshot)visuals.splice(visuals.indexOf(snapshot),1);
   const data=snapshot?.data||diagram(hit[0]);
   parts.push({type:'asset',kind:'svg',label:data?'diagram':'chart could not be converted statically; the original is kept in the JSON',data});
   start=hit.index+hit[0].length;
  }
  if(start<p.text.length)parts.push({type:'text',text:p.text.slice(start)});
 }
 return {...m,parts,visuals};
}

// Passive component renderer. Component expressions are data, never code.
function graph(c){
 const rows=c?.data, type=c?.chartType, pie=type==='pie';
 const series=pie?[{dataKey:c.valueKey}]:c?.series;
 if(!['line','bar','scatter','pie'].includes(type)||!Array.isArray(rows)||!rows.length||!Array.isArray(series)||!series.length||rows.length>5000||series.length>16)throw Error();
 const x=pie?c.nameKey:c.xKey,labels=rows.map(r=>String(r[x]??''));
 const vals=series.map(s=>rows.map(r=>r[s.dataKey]));
 if(!x||labels.some(t=>!t)||!vals.flat().every(Number.isFinite))throw Error();
 const names=series.map(s=>String(s.label||s.dataKey)), colors=['#157060','#3666b1','#b35823','#87549b','#ac384e','#787e22','#0084a2'];
 const table=[[String(c.xAxisLabel||x),...names],...rows.map((r,i)=>[labels[i],...series.map((s,j)=>String(s.valuePrefix||'')+vals[j][i]+(s.valueSuffix||c.valueSuffix||''))])];
 const tab='<table>'+table.map((row,i)=>'<tr>'+row.map(v=>i?'<td>'+esc(v)+'</td>':'<th>'+esc(v)+'</th>').join('')+'</tr>').join('')+'</table>';
 const markdown=table.map((row,i)=>'| '+row.map(v=>v.replace(/\|/g,'\\|').replace(/\n/g,' ')).join(' | ')+' |'+(i?'':'\n|'+row.map(()=>'---').join('|')+'|')).join('\n');
 let svg='',note='';
 if((type==='scatter'&&!rows.every(r=>Number.isFinite(r[x])))||series.length>7||series.some(s=>s.band)||c.layout==='vertical'||(type==='bar'&&rows.length*series.length>150)||pie&&rows.length>7)note='chart simplified to a data table';
 else if(pie){
  const total=vals[0].reduce((a,b)=>a+b,0);if(total<=0||vals[0].some(v=>v<0))throw Error();
  let angle=0;
  vals[0].forEach((v,i)=>{
   const length=v/total*100;
   if(v)svg+='<circle cx="158" cy="145" r="61" fill="none" stroke="'+colors[i]+'" stroke-width="122" pathLength="100" stroke-dasharray="'+length+' 100" stroke-dashoffset="'+(-angle)+'" transform="rotate(-90 158 145)"/>';
   angle+=length;
   svg+='<text x="315" y="'+(43+i*34)+'" fill="'+colors[i]+'">'+esc(labels[i].slice(0,18))+' '+length.toFixed(1)+'%</text>';
  });
 } else {
  const data=vals.flat(),lo=Math.min(...data,type==='bar'?0:Infinity),hi=Math.max(...data,type==='bar'?0:-Infinity);
  const min=lo===hi?lo-1:lo,max=lo===hi?hi+1:hi;
  const y=v=>246-202*(v-min)/(max-min);
  const xs=rows.map(r=>r[x]),linear=(type==='scatter'||c.xAxisScale==='linear')&&xs.every(Number.isFinite)&&type!=='bar';
  const a=linear?Math.min(...xs):0,b=linear?Math.max(...xs):0;
  const X=i=>86+570*(linear?(b===a?.5:(xs[i]-a)/(b-a)):(i+.5)/rows.length);
  for(let i=0;i<=4;i++){const v=min+(max-min)*i/4;svg+='<path stroke="#d5dfdd" d="M86 '+y(v)+'h570"/><text x="80" y="'+(y(v)+5)+'" text-anchor="end">'+Number(v.toPrecision(4))+'</text>';}
  labels.forEach((l,i)=>{if(!(i%Math.ceil(rows.length/5)))svg+='<text x="'+X(i)+'" y="270" text-anchor="middle">'+esc(l.slice(0,11))+'</text>';});
  vals.forEach((vv,j)=>{
   const color=colors[j],w=570/rows.length*.76/series.length;
   if(type==='line')svg+='<polyline stroke-width="2.5" fill="none" stroke="'+color+'" points="'+vv.map((v,i)=>X(i)+','+y(v)).join(' ')+'"/>';
   if(type!=='line'||vv.length<60)vv.forEach((v,i)=>{svg+=type==='bar'?'<rect fill="'+color+'" x="'+(X(i)+(j-series.length/2)*w)+'" y="'+Math.min(y(0),y(v))+'" width="'+w+'" height="'+Math.abs(y(v)-y(0))+'"/>':'<circle cx="'+X(i)+'" cy="'+y(v)+'" r="3" fill="'+color+'"/>';});
  });
 }
 const legend=pie?'':names.map((n,j)=>'<span style="color:'+colors[j%7]+'">● '+esc(n)+'</span> ').join('');
 return {html:'<div class="graph">'+(svg?legend+'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 710 290" font-size="14" fill="#244239">'+svg+'</svg>':'')+tab+'</div>',markdown,note};
}
function formatMessage(m){
 const parts=[],issues=[],visuals=(m.visuals||[]).slice();
 const mark=note=>{issues.push(note);return '['+note+']';};
 function process(raw){
  const slots=[];
  let prefix='ArchiveSlotZ';while(raw.includes(prefix))prefix+='Z';
  const slot=(html,markdown)=>{slots.push({html,markdown});return prefix+slots.length+'Z';};
  const attr=(s,k)=>{const v=s.match(new RegExp('(?:^|\\s)'+k+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|\\{([^{}]*)\\})'));return v?(v[1]??v[2]??v[3]).replace(/^String\.raw`([\s\S]*)`$/,'$1'):'';};
  const link=(label,url)=>safeURL(url)?slot('<a rel="noreferrer" href="'+esc(safeURL(url))+'">'+esc(label)+'</a>','['+label+']('+safeURL(url)+')'):esc(label)+mark('link not resolved');
  const cite=ids=>ids?.length?ids.map(id=>{const r=m.references?.find(r=>r.ref===id);return r?link('['+r.title+']',r.url):mark('reference not matched');}).join(''):mark('reference not matched');
  const formula=(expr,block=false)=>{
   try{
    if(!expr||expr.length>8000)throw Error();
    const html=globalThis.katex.renderToString(expr,{trust:false,output:'mathml',throwOnError:true,maxExpand:500,maxSize:15,displayMode:block,strict:'ignore'});
    return slot(html,block?'$$'+expr+'$$':'\\('+expr+'\\)');
   }catch{issues.push('formula could not be typeset');return slot('<code>'+esc(expr||'formula unavailable')+'</code>',expr||'[formula unavailable]');}
  };
  const protect=[];
  const save=t=>{protect.push(t);return prefix+'C'+protect.length+'Z';};
  let t=raw.replace(/<(CodeBlock|WritingBlock|AppBlock)\b([^>]*)>([\s\S]*?)<\/\1>/gi,(_,tag,a,body)=>{
   if(/^app/i.test(tag))return mark('interactive app not embedded');
   if(/^writing/i.test(tag))return '\n\n'+body+'\n\n';
   const fence='`'.repeat(Math.max(3,...(body.match(/`+/g)||[]).map(x=>x.length+1)));
   return '\n\n'+fence+attr(a,'language').replace(/[^\w+-]/g,'')+'\n'+body+'\n'+fence+'\n\n';
  });
  t=t.replace(/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\2\s*$|<math\b[^>]*\/>|`+[^`\n]+`+/gmi,v=>/^<math/i.test(v)?formula(attr(v,'value'),/\bblock\b/.test(v)):save(v));
  t=t.replace(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$/g,(_,a,b,c)=>formula(a??b??c,b===undefined));
  t=t.replace(/<Chart\b([\s\S]*?)\/>/gi,(_,a)=>{
   try{let s=a.match(/\bcontent\s*=\s*\{([\s\S]*)\}\s*$/)[1];const g=graph(JSON.parse(s));if(g.note)issues.push(g.note);return '\n\n'+slot(g.html,g.markdown)+'\n\n';}
   catch{return mark('chart data not parsed');}
  });
  t=t.replace(/<Entity\b([^>]*)\/>/g,(_,a)=>{const v=attr(a,'value');return v&&!/^turn\d/.test(v)?v:mark('entity name not resolved');})
  .replace(/<Link\b([^>]*)\/>/g,(_,a)=>link(attr(a,'title')||attr(a,'url')||'link',attr(a,'url')))
  .replace(/<Cite\b[^>]*\/>|\uE200cite[\s\S]*?\uE201/g,v=>cite(v.match(/turn\d+\w+?\d+(?=[^\w]|$)/g)))
  .replace(/<AsyncImage(?:Group)?\b[^>]*\/>/g,()=>mark('image component not independently verified'))
  .replace(/\{#if\s+[\s\S]*?\{\/if\}/g,()=>mark('conditional component could not be converted statically'))
  .replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi,(_,body)=>{
   const rows=[...body.matchAll(/<(table-row|tr)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(r=>[...r[2].matchAll(/<(table-cell|th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(c=>c[2].trim().replace(/\n/g,' ').replace(/\|/g,'\\|')));
   if(!rows.length||!rows[0].length||rows.some(r=>r.length!==rows[0].length))return mark('table structure simplified')+body.replace(/<\/?(?:table-[\w-]+|tr|td|th)\b[^>]*>/g,' ');
   rows.splice(1,0,rows[0].map(()=>'---'));return '\n\n'+rows.map(r=>'| '+r.join(' | ')+' |').join('\n')+'\n\n';
  })
  .replace(/<(slider|input|select|checkbox|segmented-control|date-picker)\b([^>]*)\/>/gi,(_,k,a)=>{let v=attr(a,'value')||attr(a,'defaultValue');return v&&!/[()=]/.test(v)?(attr(a,'label')||'current value')+' '+v:mark('control value not saved');})
  .replace(/<button\b[\s\S]*?<\/button>/gi,s=>{const url=s.match(/openUrl\(["'](https?:\/\/[^"']+)/);return url?link('open link',url[1]):s.includes('GenUI.copy')?'':mark('action button omitted');})
  .replace(/<\/?(?:row|card|col|box|grid|grid-item|carousel|carousel-item|flow|flow-item|list|list-item|divider|spacer|caption|title|popover|popover-content|popover-trigger|form)\b[^>]*>/gi,'\n\n')
  .replace(/<\/?(?:text|badge|label|bold|italic|underline|strikethrough|icon|pressable|blockquote|radio|radio-group)\b[^>]*>/gi,'')
  .replace(/<\/?(?:[A-Z][\w-]*|[a-z]+-[\w-]+|svg|path|rect|circle|line|table|select|textarea|checkbox|slider|input|button|math)\b[^>]*>/g,v=>v.startsWith('</')?'':mark('component not parsed'))
  .replace(/\{(?:[#/:@][a-z]+\b|[A-Za-z_]\w*\.)[^{}\n]*\}/g,()=>mark('dynamic expression not parsed'));
  if(/\uE200|\uE202|\uE201|\{[#@:/](?:each|if|else|body|module)\b|<\/?(?:Chart|AsyncImage|grid|svg|row|box|card|Entity|Link|Cite)\b/.test(t)){
    t=t.replace(/\uE200[^\uE201]*\uE201/g,()=>mark('embedded component not parsed'));
    issues.push('possible leftover component markup; check the original');
  }
  if(/!\[[^\]]*\]\(/.test(t))issues.push('body image links not independently verified');
  if(/\[[^\]]*\]\((?:sandbox:|javascript:|file:)/i.test(t))issues.push('link cannot be accessed offline');
  t=t.replace(new RegExp(prefix+'C(\\d+)Z','g'),(_,n)=>protect[n-1]);
  const expand=(s,k)=>{
   const rx=new RegExp(prefix+'(\\d+)Z','g');
   const replace=t=>t.replace(rx,(_,n)=>slots[n-1]?.[k]||'');
   if(k==='markdown'||!slots.length)return replace(s);
   // Insert only into text, never into attributes of sanitized Markdown.
   return s.split(/(<[^>]*>)/g).map((piece,i)=>i%2?piece.replace(rx,''):replace(piece)).join('');
  };
  return {type:'formatted',html:()=>expand(md(t),'html'),markdown:expand(t,'markdown')};
 }
 for(const p of m.parts){
  if(p.type==='literal')parts.push({type:'formatted',html:()=>'<pre><code>'+esc(p.code)+'</code></pre>',markdown:p.source});
  else if(p.type==='text'&&m.role==='assistant')parts.push(process(p.text));
  else parts.push(p);
 }
 for(const p of [...parts,...visuals])if(p.type==='unsupported'||(p.type==='asset'||visuals.includes(p))&&!dataImage(p.data))issues.push(p.kind||'media missing');
 return {...m,parts,visuals,issues};
}

function prepared(doc){
 let n=0;const notes=[],messages=doc.messages.map(m=>{
  if(m.role==='user')n++;
  const item=formatMessage(printable(m));
  for(const issue of new Set(item.issues))notes.push('Group '+n+' · '+issue);
  return item;
 });
 return {...doc,messages,notes};
}
function summary(doc){
 if(!doc.notes)doc=prepared(doc);
 const user=doc.messages.filter(m=>m.role==='user').length,assistant=doc.messages.length-user;
 let embedded=0,missing=0;
 for(const m of doc.messages){for(const p of m.parts){if(p.type==='asset'){if(dataImage(p.data))embedded++;else missing++;}else if(p.type==='unsupported')missing++;}for(const v of m.visuals||[]){if(dataImage(v.data))embedded++;else missing++;}}
 return {user,assistant,embedded,missing:Math.max(missing,doc.notes.length),notes:doc.notes};
}
const style=`
.graph{margin:16px 0}.graph svg{display:block;width:100%;break-inside:avoid}.graph span{margin-right:14px}.graph table{font-variant-numeric:tabular-nums}.katex math{font-size:1.1em}.katex math[display=block]{margin:1em auto;max-width:100%;overflow-x:auto}.scope{overflow-wrap:anywhere}

.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(165px,100%),1fr));gap:12px;margin:18px 0;break-inside:avoid}.metrics>div{background:#f1f6f5;border:1px solid #d6e5e1;padding:14px;border-radius:8px}.metrics strong{display:block;font-size:1.65em;color:#11665a;line-height:1.25;font-variant-numeric:tabular-nums}.metrics span{display:block;margin-top:6px;font-size:.93em;line-height:1.5}.scores{margin:12px 0}.score{break-inside:avoid;padding:6px 0;font-variant-numeric:tabular-nums}.track{background:#e3efec;border-radius:6px;margin:5px 0 10px;overflow:hidden}.track>div{height:8px;background:#0d9488;border-radius:6px}@media print{.metrics,.score{print-color-adjust:exact;-webkit-print-color-adjust:exact}}

*{box-sizing:border-box} html{scroll-behavior:smooth} nav li::marker{color:#658073;font-weight:bold}nav li a{text-decoration:none}nav a:hover{text-decoration:underline} nav li{break-inside:avoid}article{scroll-margin-top:20px} .paper .scope{background:none;border:0;border-top:1px solid #dce2d9;color:#637269;font-size:12px;padding:12px 0} .paper nav{background:#f6f9f6;margin:24px 0 12px}nav h2{margin:0;font-size:19px} body{margin:0;background:#f5f4ee;color:#202823;font:16px/1.8 system-ui,"Noto Sans CJK SC","Microsoft YaHei",sans-serif} .paper{max-width:980px;margin:30px auto;background:#fff;padding:48px 58px;border:1px solid #dce1d8;border-radius:12px} h1{font-size:32px;line-height:1.35;overflow-wrap:anywhere;margin:0 0 15px} h2,h3,h4,h5,h6{line-height:1.45;break-after:avoid;overflow-wrap:anywhere} .meta{font-size:13px;color:#67766a;overflow-wrap:anywhere} .scope{background:#eef4ee;border-left:4px solid #2c654c;padding:12px 16px;margin:20px 0;font-size:14px;white-space:normal} .scope.warn{background:#fff4d9;border-color:#b27620} nav{border:1px solid #dbe4dd;padding:18px 22px;margin:24px 0 36px;border-radius:8px} nav ol{padding-left:26px} nav li{margin:5px 0} a{color:#175b42;overflow-wrap:anywhere;text-decoration:underline} article{padding:24px 0;border-top:1px solid #dce2d9;overflow-wrap:anywhere} article.user{background:#f2f6ef;padding:20px 22px;border:1px solid #e2e9df;border-radius:7px;margin:20px 0} .message-title{break-after:avoid;font-size:17px;letter-spacing:.04em;color:#205039;font-weight:700;margin:0 0 10px} .body h1{font-size:25px}.body h2{font-size:22px}.body h3{font-size:19px}.body p{margin:0.7em 0}.meta time{white-space:nowrap} pre{padding:13px;background:#edf1ed;border-radius:5px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.6;tab-size:4} code{font-family:ui-monospace,Consolas,monospace} table{border-collapse:collapse;width:100%;margin:14px 0;table-layout:auto;font-size:14px} th,td{border:1px solid #c9d5cc;padding:6px 9px;text-align:left;overflow-wrap:anywhere;word-break:break-word} th{background:#e8efe7} blockquote{border-left:3px solid #b1c6b9;margin:10px 0;padding:3px 15px;color:#485449} figure{margin:18px 0;text-align:center;break-inside:avoid;max-width:100%} figure img{max-width:100%;max-height:850px;object-fit:contain} figcaption{font-size:12px;color:#69766d} .missing{color:#8a571e;font-size:13px;border:1px dashed #d1ae72;padding:7px 10px}.refs{font-size:13px;color:#4c5b51;margin:16px 0;overflow-wrap:anywhere}.refs ul{margin:4px 0} .formula-note{font-size:12px;color:#58645a}.back{font-size:12px;color:#587268}.footer{border-top:1px solid #dce2d9;color:#5f6d63;font-size:12px;margin-top:30px;padding-top:14px}@media(max-width:650px){.paper{margin:0;padding:24px 15px;border:0;border-radius:0}h1{font-size:25px}article.user{padding:14px}table{font-size:12px;display:block;overflow-x:auto}}@media print{@page{size:A4;margin:16mm 15mm}body{background:white;font-size:10.5pt;line-height:1.65}.paper{padding:0;margin:0;max-width:none;border:0;border-radius:0}nav{break-after:auto}figure img{max-height:232mm}h1{font-size:25pt}article{break-inside:auto}article.user{margin:8pt 0;padding:9pt;border:1px solid #ccd9ce}pre{font-size:9pt}thead{display:table-header-group}tr{break-inside:avoid}table{display:table;overflow:visible;font-size:9pt}td,th{padding:3pt;min-width:0}.back{display:none}a{color:#18533b}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;
function blocks(doc){
 let n=0;const result=[];
 doc.messages.forEach((m,i)=>{
   if(m.role==='user')n++;
   const last=result.at(-1);
   if(m.role==='assistant'&&last?.role==='assistant')last.items.push(m);
   else result.push({id:'m'+(i+1),role:m.role,label:(m.role==='user'?'Q':'A')+(n?' '+n:'')+': ',items:[m]});
 });
 return result;
}
function audit(doc,groups){
 const c=summary(doc);
 return [c.user+' questions · '+groups.filter(g=>g.role==='assistant').length+' answer groups · embedded media '+c.embedded+' · missing or to verify '+c.missing,
 doc.textCoverage==='branch-reached-start'?'Traced back to the start of the current branch.':'Text completeness not verified.',doc.mediaCoverage==='not-verified'?'Web media coverage not independently verified.':doc.mediaCoverage,...doc.warnings,...doc.notes].filter(Boolean);
}
function renderHTML(doc){
 doc=prepared(doc);
 const title=esc(doc.title), groups=blocks(doc);
 const toc=indexEntries(doc).map(e=>'<li><a href="#'+e.id+'">'+esc(e.label)+'</a></li>').join('');
 const cell=m=>'<div class="body">'+m.parts.map(p=>['metrics','scores'].includes(p.type)?layoutHTML(p):p.type==='formatted'?p.html():p.type==='text'?md(p.text):p.type==='asset'?mediaHTML(p):'<p class="missing">[unsupported component: '+esc(p.kind)+']</p>').join('')+(m.visuals||[]).map(mediaHTML).join('')+'</div>'+((m.references||[]).length?'<div class="refs">Parsable original reference links<ul>'+m.references.filter(r=>safeURL(r.url)).map(r=>'<li><a href="'+esc(safeURL(r.url))+'">'+esc(r.title||r.url)+'</a></li>').join('')+'</ul></div>':'');
 const body=groups.map(g=>'<article class="'+g.role+'" id="'+g.id+'"><div class="message-title">'+g.label+'</div>'+g.items.map(cell).join('')+(g.role==='assistant'?'<a class="back" href="#toc">Back to index</a>':'')+'</article>').join('');
 const end='<section class="scope"><strong>Export check</strong>'+audit(doc,groups).map(t=>'<div>'+esc(t)+'</div>').join('')+(safeURL(doc.url)?'<a href="'+esc(safeURL(doc.url))+'">Original conversation</a>':'')+'</section>';
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'"><title>'+title+'</title><style>'+style+'</style></head><body><main class="paper"><h1>'+title+'</h1><nav id="toc"><h2>Question index</h2><ol>'+toc+'</ol></nav>'+body+end+'</main></body></html>';
}
function renderMD(doc){
 doc=prepared(doc);
 const groups=blocks(doc);
 const lines=['# '+doc.title,'','## Question index','',...indexEntries(doc).map((e,i)=>(i+1)+'. ['+e.label.replace(/[\\[\]]/g,'\\$&')+'](#'+e.id+')'),''];
 for(const g of groups){
  lines.push('<a id="'+g.id+'"></a>','## '+g.label,'');
  for(const m of g.items)lines.push(...m.parts.map(p=>['metrics','scores'].includes(p.type)?layoutMD(p):p.type==='formatted'?p.markdown:p.type==='text'?p.text:'['+(p.label||p.kind||'media')+', see HTML/JSON]'),...(m.references||[]).map(r=>'- '+r.title+': '+r.url),'');
 }
 return lines.concat(['## Export check','',...audit(doc,groups).map(t=>'- '+t),...(safeURL(doc.url)?['- [Original conversation]('+safeURL(doc.url)+')']:[])]).join('\n');
}
function filename(doc){return (String(doc.title).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().slice(0,90)||'ChatGPT')+'_archive'+(doc.textCoverage==='branch-reached-start'?'':'_completeness-unverified')+'_'+new Date().toISOString().slice(0,10);}
globalThis.ArchiveCore={diagram,printable,prepared,style,normalize,renderHTML,renderMD,summary,filename,safeURL,dataImage,idOf};
})();
