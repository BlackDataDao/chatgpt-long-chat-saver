const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const base=path.join(__dirname,'..'),load=n=>fs.readFileSync(path.join(base,n),'utf8');
const message=(id,role,text,extra={})=>({id,author:{role},content:{content_type:'text',parts:[text]},...extra});
const fakeImage='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XcWQAAAAASUVORK5CYII=';
const x={console,URL,Date,Set,Map,globalThis:null};x.globalThis=x;vm.createContext(x);vm.runInContext(load('core.js'),x);
const C=x.ArchiveCore;
const mapping={root:{parent:null,message:null}};let previous='root';
for(let i=1;i<=2000;i++){const id='m'+i;mapping[id]={parent:previous,message:message(id,i%2?'user':'assistant',i===1?'首条原文':i===2000?'末尾原文':'消息 '+i)};previous=id;}
mapping.other={parent:'m1',message:message('other','assistant','错误分支')};
mapping.hidden={parent:previous,message:message('hidden','assistant','秘密思考',{channel:'analysis'})};
const archive=C.normalize({title:'超长聊天',mapping,current_node:'hidden'});assert.equal(archive.messages.length,2000);assert.equal(archive.messages[0].parts[0].text,'首条原文');assert.equal(archive.messages.at(-1).parts[0].text,'末尾原文');assert.equal(archive.textCoverage,'branch-reached-start');
archive.messages[1].visuals.push({data:fakeImage,label:'原始图表'});archive.messages[2].parts.push({type:'asset',label:'用户上传图片',data:fakeImage});archive.messages[3].parts.push({type:'asset',label:'无法获取图'});
const html=C.renderHTML(archive);assert.equal((html.match(/<article class=/g)||[]).length,2000);assert.equal((html.match(/<li><a href="#m/g)||[]).length,1000);assert.equal((html.match(/<figure><img src=/g)||[]).length,2);assert.ok(!html.includes('秘密思考'));assert.ok(!html.includes('错误分支'));assert.equal(C.summary(archive).missing,1);
const bad=C.normalize({messages:[{id:'tail',role:'user',content:{parts:['后半部分']}}],page_info:{has_previous_page:true}});assert.equal(bad.textCoverage,'unverified');assert.ok(C.filename(bad).includes('completeness-unverified'));
const broken=C.normalize({mapping:{a:{parent:'missing',message:message('a','user','仅一条')}},current_node:'a'});assert.equal(broken.textCoverage,'unverified');
const overlap=C.normalize({messages:[message('1','user','问'),message('2','assistant','答'),message('2','assistant','答')],page_info:{has_previous_page:false,has_next_page:false}});assert.equal(overlap.messages.length,2);
const odd=C.normalize({messages:[message('1','user','问'),{id:'2',role:'assistant',content:{content_type:'widget',something:'opaque'}}],page_info:{has_previous_page:false}});assert.equal(odd.messages.length,2);assert.equal(odd.textCoverage,'unverified');assert.equal(odd.messages[1].parts[0].type,'unsupported');
console.log('PASS normalize 2,000 messages, active branch, hidden content filtering, first/last, 1,000 user TOC anchors, 2 embedded images, missing media, broken/partial data, duplicate detection.');
(async()=>{
 const calls=[];
 const origin='https://chatgpt.com',source=origin+'/c/test';
 const fetch=async (input,options)=>{
  const u=new URL(input,origin);calls.push({url:u.pathname+u.search,auth:options.headers?.Authorization});
  if(u.pathname==='/api/auth/session')return new Response(JSON.stringify({accessToken:'unit-test-token'}));
  if(u.pathname==='/backend-api/conversations/test')return new Response(JSON.stringify({conversation_id:'test',title:'分页测试',messages:[{message:message(u.searchParams.has('before')?'old':'new',u.searchParams.has('before')?'user':'assistant','内容')}],page_info:{has_previous_page:!u.searchParams.has('before'),start_cursor:'page2'}}));
  if(u.pathname==='/backend-api/files/download/file_abc')return new Response(JSON.stringify({download_url:origin+'/mock.png'}));
  if(u.pathname==='/mock.png')return new Response(Buffer.from(fakeImage.split(',')[1],'base64'),{headers:{'Content-Type':'image/png'}});
  return new Response('',{status:404});
 };
 class FileReader {readAsDataURL(blob){blob.arrayBuffer().then(a=>{this.result='data:'+blob.type+';base64,'+Buffer.from(a).toString('base64');this.onload();});}}
 const context={URL,fetch,Response,AbortSignal,location:{href:source},document:{title:'Test'},FileReader,console};vm.createContext(context);vm.runInContext(load('capture.js'),context);
 const first=await context.readConversationPage(source,'modern',null),older=await context.readConversationPage(source,'modern','page2');assert.equal(first.page_info.has_previous_page,true);assert.equal(older.page_info.has_previous_page,false);assert.equal(first.messages[0].message.role,'assistant');assert.ok(!JSON.stringify(first).includes('unit-test-token'));assert.equal(calls.filter(c=>c.url.startsWith('/backend-api/conversations')).length,2);
 const result=await context.getImageAsset(source,'file-service://file_abc');assert.match(result.data,/^data:image\/png;base64,/);assert.ok(!JSON.stringify(result).includes('unit-test-token'));assert.equal(calls.find(c=>c.url==='/mock.png').auth,undefined);
 await assert.rejects(context.readConversationPage('https://chatgpt.com/c/other','modern',null));
 console.log('PASS mocked page API, older cursor, same-origin authentication confinement, image asset download, changed-tab detection.');
})().catch(e=>{console.error(e);process.exit(1);});
const sample=[message('q1','user','第一问'),...Array.from({length:22},(_,i)=>message('t'+i,'assistant','',{content:{content_type:i%2?'thoughts':'reasoning_recap'}})),message('a1','assistant','不在目录里'),message('q2','user','第二问')];
const doc2=C.normalize({messages:sample,page_info:{has_previous_page:false}});
assert.equal(doc2.messages.length,3);assert.equal(doc2.warnings.length,0);assert.equal(C.summary(doc2).missing,0);
const links=C.renderHTML(doc2).split('<nav id="toc">')[1].split('</nav>')[0];
assert.ok(links.includes('#m1')&&links.includes('#m3')&&!links.includes('#m2'));
assert.ok(!C.renderMD(doc2).split('## Question index')[1].split('<a id=')[0].includes('不在目录里'));
console.log('PASS 22 non-chat placeholders filtered, question-only HTML and Markdown TOC');
const grouped=C.normalize({title:'档案',messages:[message('1','user','第一问'),message('2','assistant','甲'),message('3','assistant','乙'),message('4','user','第二问'),message('5','assistant','丙')],page_info:{has_previous_page:false}});
grouped.messages.forEach(m=>m.createdAt=1700000000);
for(const output of [C.renderHTML(grouped),C.renderMD(grouped)]){
 assert.equal((output.match(/A 1: /g)||[]).length,1);
 assert.ok(output.indexOf('甲') < output.indexOf('乙')&&output.indexOf('乙') < output.indexOf('Q 2: '));
 assert.ok(output.includes('A 2: ')&&output.includes('#m4'));
 assert.ok(output.indexOf('Export check')>output.indexOf('丙'));
 assert.ok(!output.includes('2023')&&!output.includes('1700000000'));
}
assert.equal(grouped.messages.length,5);
console.log('PASS grouped responses, matching numbers, end audit, no timestamps, source preserved');
