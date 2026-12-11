import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const sourceCache = new Map();
function loadSource(relative) {
  const file = new URL(relative, import.meta.url);
  if (sourceCache.has(file.href)) return sourceCache.get(file.href);
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const code = compiled.replace(/from "([^"]+)"/g, (_, specifier) => {
    if (specifier === 'next/link') return `from "data:text/javascript,${encodeURIComponent('export default function Link(){return null}')}"`;
    if (specifier.endsWith('.css')) return `from "data:text/javascript,${encodeURIComponent('export default {}')}"`;
    if (!specifier.startsWith('@/')) return `from "${import.meta.resolve(specifier)}"`;
    const root = '../src/' + specifier.slice(2);
    const path = fs.existsSync(new URL(root + '.tsx', import.meta.url)) ? root + '.tsx' : root + '.ts';
    return `from "${loadSource(path)}"`;
  });
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  sourceCache.set(file.href, url); return url;
}
const { UnifiedScores } = await import(loadSource('../src/components/unified-scores.tsx'));
const { ScoreSummary } = await import(loadSource('../src/components/score-summary.tsx'));
const { validateRuleForm,ruleDocument } = await import(loadSource('../src/lib/scoring-rules.ts'));
function render(scores, run) { return renderToStaticMarkup(React.createElement(UnifiedScores, { scores, run })); }
test('评分报告分区展示结论、固定标准、评委、逐项和信息，固定标准未评估显式提示', () => {
 const value = { status:'ready', quality:{ version:'evaluation-v1', total:80, gaps:['问题一','问题二','问题三'], comment:'详细总评' } };
 const html = render({deepSeekScore:value});
 for (const marker of ['01','结论','02','固定标准','03','评委得分','04','逐项判定','05','逐轮记录','06','评分信息']) assert.ok(html.includes(marker), marker);
 assert.match(html,/主要问题/); for (const gap of ['问题一','问题二','问题三']) assert.ok(html.includes(gap), gap);
 assert.ok(html.includes('详细总评'));
 assert.match(html,/固定标准/); assert.match(html,/未评估 · 需按新版标准重新评分/);
 assert.doesNotMatch(html,/<details/); assert.doesNotMatch(html,/评分依据/);
 const expanded = renderToStaticMarkup(React.createElement(UnifiedScores,{scores:{deepSeekScore:value},expand:true}));
 assert.equal(expanded, html);
});
test('文件检查在固定标准中区分读不了、有缺陷和尚未验证，并展示具体原因', () => {
 const fileReview = { version:'file-review-v1', summary:'1 个有缺陷 · 1 个读不了 · 1 个尚未验证 · 1 个已读取', counts:{defective:1, unreadable:1, unverified:1, readable:1}, files:[
   {id:'stl-1', filename:'helmet<old>.stl', round:3, status:'defective', summary:'读取成功，但发现局部几何问题。', issues:[{code:'degenerate_triangles', detail:'退化三角面', count:4}], limitations:['尚未做切片和仿真验证']},
   {id:'zip-1', filename:'附件.zip', round:3, status:'unreadable', summary:'当前评分不展开压缩包内容。', issues:[{code:'unsupported_archive', detail:'压缩包内容未读取'}], limitations:[]},
   {id:'glb-1', filename:'helmet.glb', round:3, status:'unverified', summary:'完成基础几何检查。', issues:[], limitations:['未验证材质、动画和下游工程兼容性']},
   {id:'json-1', filename:'参数.json', round:3, status:'readable', summary:'已读取正文。', issues:[], limitations:[]},
 ]};
 const html = render({deepSeekScore:{status:'ready',quality:{version:'evaluation-v1',total:75,fileReview,fixedReview:{version:'service-fixed-v0.1',status:'evaluated',checks:[{id:'B06',label:'文件可用',status:'partial',note:'见文件检查记录'}]}}}});
 for (const marker of ['文件检查','文件有缺陷','文件读不了','尚未验证','退化三角面','尚未做切片和仿真验证','1 个有缺陷','1 个读不了','1 个尚未验证']) assert.ok(html.includes(marker), marker);
 assert.ok(html.includes('helmet&lt;old&gt;.stl'));
 assert.ok(html.includes('文件检查 · 1 个有缺陷'));
 assert.ok(!html.includes('退化三角面（4 处）'));
 assert.ok(html.includes('B06 · 文件可用（评委判断）'));
});
test('固定标准和 Mission 采用状态按各自评委显示，未知不展示成未调用', () => {
 const fixedReview = { version:'service-fixed-v0.1',target:'mission',status:'evaluated',checks:[{id:'B03',label:'前后一致',status:'partial',note:'两处成本口径不同',evidenceRefs:[{source:'answer',quote:'成本原文'}]}],
   execution:{kind:'code_execution'}, teams:[{id:'one',name:'代码团队',adoption:'partial'},{id:'two',name:'代码团队',adoption:'unclear'}],recovery:{status:'observed',note:'团队内部重试'} };
 const html = render({deepSeekScore:{status:'ready',quality:{version:'evaluation-v1',total:80,fixedReview}},qwenScore:{status:'ready',quality:{version:'evaluation-v1',total:78}}});
 const fixedChapter = html.split('<h3>固定标准</h3>')[1]?.split('</section>')[0] || "";
 assert.match(fixedChapter,/DeepSeek/); assert.match(fixedChapter,/前后一致/); assert.match(fixedChapter,/部分符合/);
 assert.match(fixedChapter,/千问/); assert.match(fixedChapter,/未评估 · 需按新版标准重新评分/); assert.doesNotMatch(fixedChapter,/已记录 2 段/);
 assert.match(html,/已记录 2 段/); assert.match(html,/部分采用 \/ 无法确认/); assert.match(html,/团队内部重试/);
 const empty = render({deepSeekScore:{status:'ready',quality:{version:'evaluation-v1',fixedReview:{...fixedReview,teams:[]}}}});
 assert.match(empty,/调用情况无法确认/); assert.doesNotMatch(empty,/>未调用</);
});
test('旧 Mission 评分也常显固定审查清单及过程项，不用机检通过代替尚未评估的检查', () => {
 const html=render({deepSeekScore:{status:'ready',quality:{version:'evaluation-v1',total:73}}},{scoring:{version:'evaluation-v1'},details:{productSession:{conversationId:'fixture'}},markdownSyntax:{status:'passed'}});
 for(const label of ['表达清楚','前后一致','依据可追溯','执行与交付真实','文件可用','边界说明','执行方式','团队输出','结果采用','补救过程']) assert.ok(html.includes(label),label);
 assert.match(html,/需按新版标准重新评分/);
 assert.doesNotMatch(html,/>未调用</);
});
test('服务失败且没有评分时明确显示未评分，已有评委结果仍可见', () => {
 const renderFailed = scores => renderToStaticMarkup(React.createElement(UnifiedScores, { scores, executionStatus: 'failed', run: { scoring: { version: 'evaluation-v1' } } }));
 assert.match(renderFailed({ quality: { status: 'absent' } }), /本轮执行失败，未生成评分/);
 assert.match(renderFailed({ qwenScore: { status: 'failed', error: '仅取得 2\/3 份有效评分' } }), /仅取得 2\/3 份有效评分/);
});
const quality = { version: 'evaluation-v1', total: 0, dimensions: { readability: { label: '可读性', score: 0, weight: .5, applicable: true, note: '信息不足' }, visualAids: { label: '图文辅助', score: null, weight: 0, applicable: false, note: '不需要配图' } }, comment: '<script>unsafe</script>', highlights: ['单位清楚'], gaps: ['条件缺失'], suggestions: ['补充温度条件'], taskCompletion: { status: 'partial', qualified: false, requirements: [{ id: 'R1', critical: true, status: 'missing', requirement: '报告温度条件', evidence: '原文片段' }] }, source: { truncated: true }, limitations: ['未独立科学核验'] };
test('评分展示零分、不适用、参考分、不足与两家不同状态，不执行HTML', () => {
 const html = render({ deepSeekScore: { status: 'ready', model: 'deepseek-test', quality }, qwenScore: { status: 'failed', error: '模型超时' } }, { scoring: { version: 'evaluation-v1', attemptId: 'round-1' }, markdownSyntax: { status: 'failed', coverage: 'full', issues: [{ line: 3, severity: 'error', detail: '公式无法渲染', snippet: '$bad$', suggestion: '检查括号' }] } });
 for (const value of ['0 / 100', '不适用', '评分失败', '仅供参考', '条件缺失', '补充温度条件', '不取平均']) assert.ok(html.includes(value), value);
 assert.ok(!html.includes('<script>')); assert.ok(html.includes('&lt;script&gt;'));
 assert.doesNotMatch(html, /仅检查保存内容的语法规则/);
});
test('评分卡按评委显示实际发送图片的数量与未读取状态', () => {
 const withImages={...quality,source:{truncated:false,imageCoverage:{found:3,sent:3,overflow:false}}};
 const partial={...quality,source:{truncated:true,imageCoverage:{found:3,sent:0,overflow:false}}};
 const html=render({deepSeekScore:{status:'ready',quality:withImages},qwenScore:{status:'ready',quality:partial}},{scoring:{version:'evaluation-v1'}});
 assert.match(html,/已发送 3 \/ 3 张图片给模型/);assert.match(html,/发现 3 张图片，未发送给模型/);assert.match(html,/输入不完整/);
});
test('正文外部引用图片单独计数，不显示输入不完整', () => {
 const external={...quality,source:{truncated:false,imageCoverage:{found:1,sent:1,overflow:false,external:2}}};
 const html=render({deepSeekScore:{status:'ready',quality:external}},{scoring:{version:'evaluation-v1'}});
 assert.match(html,/已发送 1 \/ 1 张图片给模型；另有 2 张正文引用的外部图片未纳入评分/);
 assert.ok(!html.includes('输入不完整'));
 assert.match(html,/评分完成/);
});
test('评分清单摘要区分未评分、未配置、失败和真实零分', () => {
 const summary = scores => renderToStaticMarkup(React.createElement(ScoreSummary, { scores }));
 assert.match(summary(null), /未评分/);
 const html = summary({ deepSeekScore: { status: 'ready', total: 0 }, qwenScore: { status: 'unavailable' } }); assert.match(html, /DeepSeek：0/); assert.match(html, /千问：未配置/);
 assert.match(summary({deepSeekScore:{status:'failed'}}), /失败/);
});
test('缺少冻结清单时使用已保存的评委要求，并提示可能不完整', () => {
 const html = render({ deepSeekScore: {status:'ready',quality}, qwenScore: {status:'unavailable'} }, {scoring:{version:'evaluation-v1',history:[{attemptId:'old',startedAt:'2026-01-01',scores:{deepSeekScore:{status:'ready',quality}},markdownSyntax:{status:'observe',issues:[]}}]},markdownSyntax:{status:'failed',issues:[{line:3,detail:'公式无法渲染'}]}});
 assert.match(html, /补充温度条件/); assert.match(html, /条件缺失/);
 assert.match(html, /查看本次评判标准/); assert.match(html, /报告温度条件/); assert.match(html, /可能不完整/);
 for (const value of ['历史评分', 'Markdown 机检', '第 3 行', '查看评分详情']) assert.ok(!html.includes(value), value);
});
test('评分卡显示已保存的规则与不达标原因，不展示效率依据',()=>{
 const q={...quality,source:{truncated:false},qualification:{status:'not_qualified',passScore:65},deliveryReview:{status:'not_delivered',note:'只有准备说明',evidence:'先装依赖'},experienceReview:{status:'issue',coverage:'answer_only',checks:[{label:'无关实现细节',status:'issue',note:'普通文档任务中无帮助',evidence:'<script>bad</script>'}]}};
 const html=render({deepSeekScore:{status:'ready',quality:q}},{scoring:{version:'evaluation-v1',ruleSnapshot:{name:'定制版',id:'one',version:3,config:{weights:{readability:20,professionalism:60,visualAids:20}}},efficiency:{status:'not_evaluable',elapsedMs:0,rows:[{label:'团队查询',status:'not_evaluable',durationMs:null,note:'没有阶段起止时间'}]}}});
 for(const s of ['可读性 · 50%','不适用','未达标','合格线 65 分','条件缺失','补充温度条件','定制版','未达标原因','关键要求缺失'])assert.ok(html.includes(s),s);
 for(const s of ['阶段效率','交付体验','没有阶段起止时间','查看评分详情'])assert.ok(!html.includes(s),s);
 assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;script&gt;'));
});
test('分数超过合格线仍可因关键约束缺失而未达标，并展示冻结要求与双评委判定', () => {
 const requirement = { id:'R1', requirement:'仅使用四种指定元素', critical:true, kind:'constraint' };
 const q = {...quality,total:70,source:{truncated:false},qualification:{status:'not_qualified',passScore:60,markdownGate:false},taskCompletion:{status:'completed',requirements:[{...requirement,status:'missing',note:'候选包含其他元素'}]}};
 const second = {...q,qualification:{status:'qualified',passScore:60},taskCompletion:{status:'completed',requirements:[{...requirement,status:'met',note:'符合条件'}]}};
 const html=render({deepSeekScore:{status:'ready',quality:q},qwenScore:{status:'ready',quality:second}},{scoring:{version:'evaluation-v1',rubric:{requirements:[requirement],visualAidsApplicable:false,visualAidsReason:'不需要图表'},ruleSnapshot:{id:'builtin-v1',name:'内置规则',config:{passScore:60,weights:{readability:40,professionalism:40,visualAids:20},contentInstructions:'检查专业性',completionInstructions:'核验交付'}}}});
 for(const value of ['70','任务完成度 · 已完成','未达标原因','关键要求缺失','仅使用四种指定元素','DeepSeek：','千问：','符合条件','不需要图表','原始权重','核验交付']) assert.ok(html.includes(value),value);
 assert.doesNotMatch(html,/总分低于合格线/);
});
test('历史记录没有标准或缺失判定原因时明确提示，不套用当前规则', () => {
 const q={...quality,total:70,source:{truncated:false},qualification:{status:'not_qualified',passScore:60},taskCompletion:{status:'completed',requirements:[]}};
 const html=render({deepSeekScore:{status:'ready',quality:q}},{scoring:{version:'evaluation-v1'}});
 assert.match(html,/本次记录未保存题目要求/); assert.match(html,/未保存可明确展示的触发原因/); assert.doesNotMatch(html,/原始权重/);
});
test('规则正文的无法判断与当轮实际判定分开呈现', () => {
 const q = {...quality, total: 85, source: {truncated: false}, qualification: {status: 'qualified', passScore: 60}, taskCompletion: {status: 'completed', requirements: []}};
 const ruleSnapshot = {id: 'builtin-v1', name: '默认评分规则', config: {completionInstructions: '缺少必要证据时标为无法判断。'}};
 const html = render({deepSeekScore: {status: 'ready', quality: q}}, {scoring: {version: 'evaluation-v1', ruleSnapshot}});
 assert.match(html, /交付判定条件<\/h4><p>缺少必要证据时标为无法判断。/);
 assert.match(html, /内容判定 · 合格/);
 assert.doesNotMatch(html, /无法判断的原因/);
});
test('无法判断时按评委显示输入覆盖或实际核验原因', () => {
 const base = {...quality, total: 85, qualification: {status: 'unclear', passScore: 60}, taskCompletion: {status: 'unclear', requirements: []}};
 const deep = {...base, source: {truncated: true, imageCoverage: {found: 2, sent: 1}}, deliveryReview: {status: 'unclear', note: '已交付全部成果'}};
 const qwen = {...base, source: {truncated: false}, deliveryReview: {status: 'unclear', note: '只收到文件名，无法检查报告正文。'}, evaluationIssues: [{code: 'EVIDENCE_INVALID', path: 'requirements.R1'}], taskCompletion: {status: 'unclear', requirements: [{id: 'R1', critical: true, status: 'unclear', requirement: '提供完整报告'}]}};
 const html = render({deepSeekScore: {status: 'ready', quality: deep}, qwenScore: {status: 'ready', quality: qwen}});
 const [, deepCard, qwenCard] = html.split('<div class="score-judge">');
 assert.match(html, /已发送 1 \/ 2 张图片给模型/);
 assert.match(deepCard, /无法判断的原因/);
 assert.match(deepCard, /本次评分输入不完整.*仅供参考/);
 assert.doesNotMatch(deepCard, /已交付全部成果|未通过核验/);
 assert.match(qwenCard, /无法判断的原因.*评委引用的依据未通过核验/);
 assert.match(qwenCard, /只收到文件名，无法检查报告正文/);
 assert.match(qwenCard, /关键要求待确认「提供完整报告」/);
 assert.doesNotMatch(html, /EVIDENCE_INVALID/);
});
test('无法判断的历史评分不推测未保存的原因', () => {
 const q = {...quality, source: {truncated: false}, qualification: {status: 'unclear', passScore: 60}};
 const html = render({deepSeekScore: {status: 'ready', quality: q}});
 assert.match(html, /无法判断的原因.*当前记录未保存具体原因/);
});
test('附件和可选图片的覆盖缺口不会显示为整轮输入不完整', () => {
 const q = {...quality, source: {truncated: false, outputTruncated: false, imageCoverage: {found: 1, sent: 0, blocked: 1}, attachmentCoverage: {files: [{state: 'included'}, {state: 'partial'}, {state: 'blocked'}]}}};
 const html = render({deepSeekScore: {status: 'ready', quality: q}});
 assert.match(html, /发现 1 张图片，未发送给模型；其中 1 张来源不可读取/);
 assert.match(html, /附件文本已纳入 2 \/ 3 份 · 1 份部分读取 · 1 份来源不可读取/);
 assert.doesNotMatch(html, /输入不完整|参考分/);
 const geometry = {...quality, source: {truncated: false, outputTruncated: false, attachmentCoverage: {files: [
   {state: 'included'}, {state: 'partial', geometryInspection: {status: 'partial'}}, {state: 'geometry_unverified', geometryInspection: {status: 'geometry_unverified'}},
 ]}}};
 const geometryHtml = render({deepSeekScore: {status: 'ready', quality: geometry}});
 assert.match(geometryHtml, /附件文本已纳入 1 \/ 3 份 · 2 份已记录几何检查结果/);
});
test('规则表单校验和完整文档保留实际配置，不生成另一套标准',()=>{
 const value={name:'验收规则',changeNote:'测试',config:{weights:{readability:40,professionalism:40,visualAids:20},passScore:60,markdownGate:false,contentInstructions:'内容说明',completionInstructions:'检查实际交付',experienceInstructions:'结合排障上下文',efficiencyRules:[{serviceKey:'*',phaseKey:'team-discovery',label:'团队查询',warningSeconds:60,criticalSeconds:180}]}};
 assert.equal(validateRuleForm(value),'');const md=ruleDocument({...value,id:'test',version:2});for(const s of ['可读性：40%','检查实际交付','180秒','v2'])assert.ok(md.includes(s),s);
 assert.match(ruleDocument({...value,id:'test',version:2},{draft:true}),/草稿（未发布）/);
 assert.ok(validateRuleForm({...value,config:{...value.config,weights:{readability:50,professionalism:40,visualAids:20}}}));
 const changed=structuredClone(value);changed.config.efficiencyRules[0].criticalSeconds=30;assert.ok(validateRuleForm(changed));
 changed.config.efficiencyRules[0].criticalSeconds=180;changed.config.efficiencyRules.push({...changed.config.efficiencyRules[0]});assert.ok(validateRuleForm(changed));
});

test('一致性复核在评委卡显示对应要求，并保留已满足状态和原分', () => {
  const q = {...quality, total:69, evaluationIssues:[{path:'requirements.R1',code:'MET_WITH_UNSUPPORTED_CONCLUSION'}],
    taskCompletion:{status:'completed',requirements:[{id:'R1',requirement:'判断路由是否错误',status:'met'}]}};
  const html = render({deepSeekScore:{status:'ready',quality:q}},{scoring:{version:'evaluation-v1'}});
  assert.match(html,/需要复核/);
  assert.match(html,/R1「判断路由是否错误」标为“已满足”/);
  assert.match(html,/69<\/strong>/);
});

test('三评明细展示每轮得分，非中位数轮的复核原因可见', () => {
  const item = {status:'ready',quality:{...quality,total:65},medianRound:3,
    rounds:[75,61,65].map(total=>({status:'ready',quality:{...quality,total}})),
    reviewReasons:[{code:'MET_WITH_UNSUPPORTED_CONCLUSION',path:'requirements.R1',rounds:[1]},
      {code:'ROUND_STATUS_DISAGREEMENT',path:'requirements.R2',rounds:[1,2,3]}]};
  const html = render({deepSeekScore:item},{scoring:{version:'evaluation-v1'}});
  for (const value of ['75 / 61 / 65','三轮中位数','取自第 3 轮','需要复核 · R1 · 第 1 轮','R2 · 第 1、2、3 轮','同一项的逐轮状态不一致']) assert.ok(html.includes(value),value);
});

test('新版多轮展示阶段与聊天轮次，评分失败不显示残留的阶段通过', () => {
 const stage = { id:'S1', name:'结构设计', rounds:[3,4,5,6,7] };
 const run = { scoring:{version:'evaluation-v1',rubric:{conversationVersion:'conversation-stages-v1',stages:[stage],requirements:[{id:'R1',requirement:'结构设计：规划 PC 外壳',stageId:'S1'}]}}};
 const score = {status:'ready',quality:{version:'evaluation-v1',total:80,conversationReview:{version:'conversation-stages-v1',stages:[{...stage,status:'met'}]}}};
 const html=render({deepSeekScore:score,qwenScore:{...score,status:'failed'}},run);
 assert.match(html,/业务阶段验收/);assert.match(html,/第 3、4、5、6、7 轮/);assert.match(html,/已满足/);assert.match(html,/评分失败/);
 const old=render({deepSeekScore:score},{scoring:{version:'evaluation-v1',rubric:{requirements:run.scoring.rubric.requirements}}});
 assert.doesNotMatch(old,/业务阶段验收/);
});

test('评分失败直接展示具体原因，不只显示三评失败概述', () => {
 const html=render({deepSeekScore:{status:'failed',error:'图片尺寸超过评委上限（宽、高分别不得超过 4096 像素）'}},{scoring:{version:'evaluation-v1'}});
 assert.match(html,/图片尺寸超过评委上限/);assert.match(html,/4096/);
});
