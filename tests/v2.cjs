const assert=require('node:assert/strict');
require('../vendor/math.js');require('../core.js');
const C=ArchiveCore;
const sample=text=>C.normalize({messages:[{id:'q',role:'user',text:'研究'}, {id:'a',role:'assistant',text,metadata:{content_references:[{title:'文献',url:'https://example.org/p',ref_id:{turn_index:1,ref_type:'search',ref_index:2}}]}}],page_info:{has_previous_page:false}});
const chart=t=>'<Chart content={'+JSON.stringify({chartType:t,xKey:'x',nameKey:'x',valueKey:'y',series:[{dataKey:'y',label:'结果'}],data:[{x:1,y:2},{x:2,y:5}]})+'}/>';
for(const t of ['bar','line','scatter','pie']){
 const d=sample(chart(t)),h=C.renderHTML(d);
 assert.ok(h.includes('<svg ')&&h.includes('<table>')&&h.includes('<td>5</td>')&&!h.includes('chartType'),t);
 assert.ok(C.renderMD(d).includes('| 2 | 5 |'));assert.equal(C.summary(d).missing,0);
}
const text=String.raw`<Entity value="台积电" category="company"/> <Link title="链接" url="https://example.org/p"/> <Cite ref="turn1search2"/>
<carousel><carousel-item>图题甲</carousel-item><carousel-item>图题乙</carousel-item></carousel>
<table><table-row><table-cell>名字</table-cell></table-row><table-row><table-cell>中国</table-cell></table-row></table>
<math value="x^2"/> \(\frac{1}{2}\)
<WritingBlock>正文</WritingBlock>
<slider value={5}/>
{#if a}选项一{:else}选项二{/if}
<card><row>甲</row><row>乙</row></card>
<AsyncImage query="图片"/>
- 外层
    - 内层`;
const d=sample(text),md=C.renderMD(d),h=C.renderHTML(d);
for(const s of ['台积电','链接','文献','图题甲','图题乙','名字','中国','正文','current value 5','    - 内层'])assert.ok(md.includes(s),s);
for(const t of ['<Entity','<slider','<table-row','<carousel','<WritingBlock','{#if','<AsyncImage'])assert.ok(!md.includes(t),t);
assert.ok(h.includes('<mfrac>')&&h.includes('<msup>'));assert.equal(C.summary(d).missing,2);
assert.ok(h.includes('Group 1'));assert.equal(d.messages[1].originalContent,text);
const code='```html\n<Chart content={{}}/>\n<grid><box/></grid>\n```';
assert.ok(C.renderMD(sample(code)).includes(code));
assert.ok(C.renderHTML(sample(code)).includes('&lt;Chart content'));
assert.ok(C.renderMD(sample('<CodeBlock language="js">let x=3</CodeBlock>')).includes('let x=3'));
assert.equal(C.summary(sample('<Cite ref="turn99search2"/>')).missing,1);
assert.ok(!C.renderHTML(sample('<Link url="javascript:bad" title="test"/>')).includes('href="javascript:'));
assert.ok(!C.renderHTML(sample('<AppBlock><script>bad()</script></AppBlock>')).includes('bad()'));
console.log('PASS v2 charts, tables, math, citations, controls, nested lists, escaped code, fallback warnings');
