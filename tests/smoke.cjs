/* Run with Node.js and Playwright installed. CHROMIUM_PATH optional. */
const { chromium }=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const { pathToFileURL }=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
const base=path.join(__dirname,'..');
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XcWQAAAAASUVORK5CYII=';
const msg=(id,role,text,extra={})=>({id,author:{role},content:{content_type:'text',parts:[text]},...extra});
(async()=>{
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
const page=await browser.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto(pathToFileURL(path.join(base,'archive.html')).href);
const report=await page.evaluate(({pixel})=>{
 const C=ArchiveCore, mapping={root:{parent:null,message:null}};let parent='root';
 for(let i=1;i<=160;i++){let id='msg'+i;mapping[id]={parent,message:{id,author:{role:i%2?'user':'assistant'},content:{content_type:'text',parts:[i===1?'原始第一问':i===160?'尾部最终答\n\n|列A|列B|\n|---|---|\n|值一|值二|\n\n\\(x^2\\)\n\n<script>alert(1)</script>':'长对话内容 '+i]}}};parent=id;}
 mapping.branch={parent:'msg1',message:{id:'branch',author:{role:'assistant'},content:{parts:['不应出现的其他分支']}}};
 const d=C.normalize({title:'超长对话测试',current_node:parent,mapping});
 d.messages[3].visuals.push({data:pixel,label:'模拟图表'});
 d.messages[5].parts.push({type:'asset',label:'图片文件',data:pixel});
 d.messages[7].parts.push({type:'asset',label:'缺失图片'});
 const html=C.renderHTML(d);const rendered=new DOMParser().parseFromString(html,'text/html');
 return {n:d.messages.length,first:d.messages[0].parts[0].text,last:d.messages.at(-1).parts[0].text,coverage:d.textCoverage,entries:rendered.querySelectorAll('nav li').length,articles:rendered.querySelectorAll('article').length,imgs:rendered.querySelectorAll('figure img').length,tables:rendered.querySelectorAll('table').length,script:rendered.querySelectorAll('script').length,sourceMath:!!rendered.querySelector('math msup'),branch:rendered.body.textContent.includes('不应出现的其他分支'),missing:C.summary(d).missing};
},{pixel});
assert.equal(report.n,160);assert.equal(report.first,'原始第一问');assert.equal(report.coverage,'branch-reached-start');assert.equal(report.entries,80);assert.equal(report.articles,160);assert.equal(report.imgs,2);assert.equal(report.tables,1);assert.equal(report.script,0);assert.equal(report.sourceMath,true);assert.equal(report.branch,false);assert.equal(report.missing,1);
const gap=await page.evaluate(()=>ArchiveCore.normalize({title:'缺页',messages:[{id:'a',role:'user',content:{parts:['第一条可见']}}],page_info:{has_previous_page:true}}).textCoverage);assert.equal(gap,'unverified');
// Import a local fixture through the actual interface.
const fixture=JSON.stringify({title:'原文导入测试',current_node:'a2',mapping:{root:{parent:null},a1:{parent:'root',message:msg('a1','user','原始提问')},hidden:{parent:'a1',message:msg('hidden','assistant','内部内容',{channel:'analysis'})},a2:{parent:'hidden',message:msg('a2','assistant','原始答复\n\n|指标|数值|\n|---|---|\n|A|1|')}}});
await page.locator('#import').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(fixture)});
await page.locator('#delivery').waitFor({state:'visible'});
assert.match(await page.locator('#report').innerText(),/User 1 · Assistant 1/);
const downloadP=page.waitForEvent('download');await page.locator('#html').click();const download=await downloadP;assert.match(download.suggestedFilename(),/\.html$/);
const exported=await download.path();const text=require('node:fs').readFileSync(exported,'utf8');assert.ok(text.includes('原始答复'));assert.ok(!text.includes('内部内容'));
await page.screenshot({path:'/tmp/chat-archive-ui.png',fullPage:true});
// Mock an actual ChatGPT origin with no external network. Test page-by-page request, token locality, media.
const visual=await browser.newPage();
await visual.route('https://chatgpt.com/**',async route=>{
 const u=new URL(route.request().url());
 if(u.pathname==='/c/test'){await route.fulfill({contentType:'text/html',body:'<!doctype html><html><body><main style="height:1600px"><div data-message-id="a1"><svg width="300" height="120"><rect width="300" height="120" fill="#1a7655"/><text x="15" y="60" fill="white">Actual SVG chart</text></svg><canvas width="260" height="100"></canvas></div></main></body></html>'});return;}
 if(u.pathname==='/api/auth/session'){await route.fulfill({json:{accessToken:'fixture-only-not-real'}});return;}
 if(u.pathname==='/backend-api/conversations/test'){
  assert.equal(route.request().headers().authorization,'Bearer fixture-only-not-real');
  await route.fulfill({json:{conversation_id:'test',title:'Mock',page_info:{has_previous_page:!u.searchParams.has('before'),start_cursor:'older',has_next_page:false},messages:[{id:u.searchParams.has('before')?'a1':'a2',message:msg(u.searchParams.has('before')?'a1':'a2',u.searchParams.has('before')?'user':'assistant','原始页')}]}});
  return;
 }
 if(u.pathname==='/backend-api/files/download/file_abc'){await route.fulfill({json:{download_url:'https://chatgpt.com/mock-image'}});return;}
 if(u.pathname==='/mock-image'){await route.fulfill({contentType:'image/png',body:Buffer.from(pixel.split(',')[1],'base64')});return;}
 await route.abort();
});
await visual.goto('https://chatgpt.com/c/test');await visual.addScriptTag({path:path.join(base,'capture.js')});
const first=await visual.evaluate(()=>readConversationPage('https://chatgpt.com/c/test','modern',null));
const older=await visual.evaluate(()=>readConversationPage('https://chatgpt.com/c/test','modern','older'));
assert.equal(first.page_info.has_previous_page,true);assert.equal(older.page_info.has_previous_page,false);assert.ok(!JSON.stringify(first).includes('fixture-only'));
const asset=await visual.evaluate(()=>getImageAsset('https://chatgpt.com/c/test','file-service://file_abc'));assert.match(asset.data,/^data:image\/png;base64,/);
const sweep=await visual.evaluate(()=>mediaSweep('https://chatgpt.com/c/test','start',['a1']));assert.ok(sweep.media.some(x=>x.kind==='SVG chart'&&x.data));assert.ok(sweep.media.some(x=>x.kind==='Canvas chart'&&x.data));await visual.evaluate(()=>mediaSweep('https://chatgpt.com/c/test','end',[]));
assert.deepEqual(errors,[]);
console.log('PASS: 160 messages, active branch, first/last, TOC, table, math source, image, missing flag, hidden message exclusion, HTML download, mocked paginated API, image retrieval, SVG & canvas capture.');
await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
