import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const source = fs.readFileSync(new URL("../src/lib/moe-proposal-overview.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { proposalOverview } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

test("区分训练目标、目录缺口和原文验收要求", () => {
  const summary = proposalOverview("训练一个接触专家：实现单边接触求解器；完成镜像验证；报告独立测试误差。", "任务包含物理求解。现有目录未覆盖接触问题；建议新增。");
  assert.deepEqual(summary, { goal: "实现单边接触求解器", reason: "现有目录未覆盖接触问题", checks: ["完成镜像验证", "报告独立测试误差"] });
});

test("只读出明确验收段，保留小数阈值并排除历史评估", () => {
  const text = "目标：改善热场。原因：旧模型超限。已确认验收准则：\n误差 ≤ 0.07\n必须生成热图\n本轮评估未满足：此前未生成热图";
  assert.deepEqual(proposalOverview(text, text), { goal: "改善热场", reason: "旧模型超限", checks: ["误差 ≤ 0.07", "必须生成热图"] });
});

test("空提案和未提供验证数据的描述均不生成验收条件", () => {
  assert.deepEqual(proposalOverview("", ""), { goal: "", reason: "", checks: [] });
  assert.deepEqual(proposalOverview("尚未提供验证数据", "").checks, []);
});
