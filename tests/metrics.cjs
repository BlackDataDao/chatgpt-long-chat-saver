const assert=require('node:assert/strict');
require('../core.js');
const C=ArchiveCore;
const grid='<grid columns={3} gap={2}>'+[[203,'科研目标的迭代分析'],[15,'专家选定的复杂开放问题'],[11,'接受人类专家盲评的问题']].map(([n,l])=>'<grid-item><title size="2xl" color="default" tabularNums={true}>'+n+'</title><caption>'+l+'</caption></grid-item>').join('')+'</grid>';
const scores='{#each [{n:"假设创新性",v:3.64},{n:"潜在科学影响力",v:3.09}] as item}\n<row><text>{item.n}</text><spacer/><text>**{item.v} / 5**</text></row><box height={8}><box height="100%" radius="sm" width={`${item.v/5*100}%`} background="#0d9488"/></box>{/each}';
const text='正文\n'+grid+'\n研究发现\n<card><text>专家评价</text>'+scores+'</card>\n尾部';
const d=C.normalize({messages:[{role:'user',id:'q',text:'测试'},{role:'assistant',id:'a',text}],page_info:{has_previous_page:false}});
const html=C.renderHTML(d),md=C.renderMD(d);
for(const out of [html,md]){
 for(const s of ['203','15','11','科研目标的迭代分析','专家选定的复杂开放问题','接受人类专家盲评的问题','假设创新性 3.64 / 5','潜在科学影响力 3.09 / 5','尾部'])assert.ok(out.includes(s),s);
 for(const s of ['grid-item','{#each','item.v','<spacer','&lt;grid','tabularNums','</card>'])assert.ok(!out.includes(s),s);
}
assert.ok(html.includes('width:72.800%')&&html.includes('width:61.800%'));
assert.equal(d.messages[1].parts[0].text,text);
assert.equal(C.summary(d).missing,0);
assert.equal(C.printable({role:'assistant',parts:[{type:'text',text:'```\n'+grid+'\n```'}]}).parts.length,1);
assert.equal(C.printable({role:'assistant',parts:[{type:'text',text:'{#each unknown as item}{item.n}{/each}'}]}).parts[0].type,'unsupported');
console.log('PASS three metrics, two score bars, no template leaks, JSON unchanged');
