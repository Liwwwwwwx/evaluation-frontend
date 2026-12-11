import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source = fs.readFileSync(new URL('../src/lib/human-review.ts', import.meta.url), 'utf8');
const dependency = ts.transpileModule(fs.readFileSync(new URL("../src/lib/conversation-review.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText.replace('"./conversation-review"', JSON.stringify(`data:text/javascript;base64,${Buffer.from(dependency).toString("base64")}`));
const { buildHumanReviewContext } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const ready = quality => ({ status: 'ready', quality });
const run = { scoring: { rubric: { requirements: [{ id: 'R1', requirement: '给出重量计算', critical: true }] }, ruleSnapshot: { name: '规则', config: { passScore: 60 } } } };
test('按已保存要求并排展示判断、保留分歧和可定位的附件依据', () => {
 const out = buildHumanReviewContext({deepSeekScore:ready({taskCompletion:{requirements:[{id:'R1',status:'missing',note:'未找到'}]}}),qwenScore:ready({taskCompletion:{requirements:[{id:'R1',status:'met',note:'有表格',evidenceRefs:[{source:'attachment:1',quote:'质量 430g'}]}]},source:{attachmentCoverage:{files:[{id:'attachment:1',filename:'重量.csv',state:'included'}]}}})}, run);
 assert.equal(out.requirements[0].label,'给出重量计算');assert.equal(out.requirements[0].attention,true);assert.deepEqual(out.requirements[0].results.map(r=>r.label),['缺失','已满足']);assert.deepEqual(out.requirements[0].results[1].evidence,[{source:'重量.csv',quote:'质量 430g'}]);assert.equal(out.passScore,60);
});
test('评分失败或固定审查未评估时，不把残留结果展示成通过',()=>{
 const out=buildHumanReviewContext({deepSeekScore:{status:'failed',quality:{total:99,taskCompletion:{requirements:[{id:'R1',status:'met'}]}}},qwenScore:ready({fixedReview:{version:'service-fixed-v0.1',status:'not_evaluated',checks:[{id:'B03',status:'met'}]}})},run);
 assert.equal(out.judges[0].total,null);assert.equal(out.requirements[0].results[0].label,'评分失败');assert.equal(out.fixed.find(r=>r.id==='B03').results[1].label,'未评估');assert.equal(out.fixed.length,7);
});
test('题目标准缺失时明确恢复来源，不编造标准或合格线',()=>{
 const empty=buildHumanReviewContext(null,null);assert.equal(empty.requirements.length,0);assert.equal(empty.passScore,null);
 const recovered=buildHumanReviewContext({deepSeekScore:ready({taskCompletion:{requirements:[{id:'R1',requirement:'已保存要求',status:'met'}]}})},{});assert.equal(recovered.recovered,true);assert.equal(recovered.requirements[0].label,'已保存要求');
});
test('专项保留检查方法和分值，评判分歧和不完整附件进入待核对事项',()=>{
 const out=buildHumanReviewContext({deepSeekScore:{...ready({criteria:[{id:'C1',status:'partial'}],source:{truncated:true,attachmentCoverage:{files:[{id:'attachment:2',filename:'结果.csv',state:'partial'}]}}}),reviewReasons:[{code:'ROUND_STATUS_DISAGREEMENT',path:'criteria.C1',rounds:[1,2]}]}},{scoring:{rubric:{criteria:[{id:'C1',name:'计算结果',category:'required',points:30,howToJudge:'对照数值表'}]}}});
 assert.equal(out.requirements[0].method,'对照数值表');assert.equal(out.requirements[0].points,30);assert.ok(out.issues.some(i=>i.text.includes('结果.csv')));assert.ok(out.issues.some(i=>i.text.includes('计算结果：三次评分')));
});

test('人工复核展示多轮要求的用户原话和变更时点',()=>{
 const out=buildHumanReviewContext({}, {scoring:{rubric:{requirements:[{id:'R1',requirement:'使用 PC',sourceRound:3,sourceQuote:'选择 PC',supersededBy:{round:6,quote:'改为 ABS'}}]}}});
 assert.match(out.requirements[0].method,/用户第 3 轮：“选择 PC”/);
 assert.match(out.requirements[0].method,/第 6 轮变更：“改为 ABS”/);
});
