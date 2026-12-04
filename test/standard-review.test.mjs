import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const source = fs.readFileSync(new URL("../src/lib/standard-review.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { standardChanges, supplementEvidence } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const row = { name: "求解器", description: "检查计算方法", howToJudge: "核对容差", category: "required", points: 10, source: "收敛容差为 1e-30" };
const base = { domain: "物理", taskType: "求解", explicitRequirements: [], evaluationCriteria: [row], missingInformation: ["约束条件"] };
test("编号和顺序不影响版本比较，修改展示原值和新值", () => {
  const initial = { ...base, evaluationCriteria: [row, row] };
  assert.deepEqual(standardChanges(initial, { ...initial, evaluationCriteria: [{ ...row, id: "C2" }, { ...row, id: "C1" }] }), []);
  const changes = standardChanges(base, { ...base, evaluationCriteria: [{ ...row, name: "求解方法", points: 0 }, { ...row, name: "新任务", source: "新出处" }], missingInformation: [] });
  assert.deepEqual(changes.map(x => x.action), ["调整", "新增", "移除"]);
  assert.deepEqual(changes[0].fields.find(f=>f.label==="分值"), {label:"分值",before:"10",after:"0"});
});
test("只显示新条文里的文字依据，区分完整命中、片段和数值前缀", () => {
  assert.deepEqual(supplementEvidence("1e-3",base),[]);
  assert.equal(supplementEvidence("1e-30",base)[0].direct,true);
  assert.equal(supplementEvidence("收敛容差为 1e-30，另须给出网格敏感性",base)[0].direct,false);
  assert.deepEqual(supplementEvidence("约束条件",base),[]);
});
