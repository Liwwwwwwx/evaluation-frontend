# Science 评测前端项目规则

## GitHub 代码审查语言

- 对 GitHub Pull Request 进行代码审查时，使用简体中文撰写问题标题、问题描述、修复建议和审查总结；代码标识符、文件路径、命令和错误信息保留原文。

## 功能开发与维护

- 以一个完整的用户需求为单位。动手前明确用户要完成的操作、预期结果和验收条件，沿调用链查清现有实现、可复用能力、受影响的入口及将被替代的行为。涉及前后端联动时同时核对两个仓库。
- 优先复用或重构现有实现，先定位根因，避免叠加特例、复制业务规则或长期并存两套实现。确需分阶段迁移时，注明旧实现的使用者、保留原因和移除条件。
- 调整或下线功能时，随改动清理本次替代的代码、配置和依赖。删除前核对动态引用、外部调用、历史数据和兼容路径。只清理本次需求涉及的内容，不顺带改动无关模块。
- 同步更新受影响的测试和文档。测试应验证用户可见行为或接口结果，覆盖关键边界和失败路径。不得用空异常处理、放宽断言或跳过测试掩盖问题。

## 前端开发与检查

- 复用已有组件、样式变量、请求封装和错误处理。页面展示与输入提示遵循接口契约，权限、可执行条件和评分口径以服务端为准。变更接口时同步核对类型、代理、请求参数和响应展示。
- 替换页面或交互时，检查旧路由和深链、组件、状态、事件监听、样式、静态资源及代理接口。保留仍需支持的历史记录入口。
- 按影响范围验证主流程、加载、空状态、失败重试、重复提交和未保存输入。页面改动执行下方设计规范的检查，功能收尾时汇总结果。
- 前端功能收尾按项目脚本执行 `yarn lint`、`yarn type-check`、`yarn check:unused`、`node --test test/*.test.mjs` 和 `yarn build`。涉及交互时实际走查受影响流程，区分自动化检查与页面实测。

## 完整功能统一验收与汇报

- 开发过程中随改随测。同一功能的分步实现、需求微调、联调、修复和多次提交不单独出具验收报告。遇到阻塞、重大风险或需要用户决策时及时说明。
- 整个功能实现后，统一审查本次全部改动，逐项核对验收条件，检查冗余代码并回归测试受影响的原有功能。发现本次引入的问题先修复再复测。涉及两个仓库时，沿同一条用户流程联调，前后端统一验收，只汇报一次。
- 最终汇报简明说明功能完成情况、架构与代码质量、冗余清理及兼容保留项、前后端契约一致性、测试与回归结果、遗留问题与风险。明确失败、跳过和未验证项，不把未验证的行为写成已通过。
- 独立的小修复、文案或样式微调只需简述改动和必要的验证结果，无需完整报告。

## 产品界面设计规范（强制）

- 开始任何页面、组件、样式或交互的设计、实现与修改前，必须阅读并遵循 [产品界面设计规范](docs/产品界面设计规范.md) 的当前版本；本规则适用于登录、工作台及所有后续页面。
- 按规范统一布局、间距、字号、颜色、控件状态、响应式、评分展示和验收，不得因个人习惯随意偏离。规范中的待确认项应先结合现有业务契约核实；规范提出但尚未实现的内容不得描述为已完成。
- 全站操作的短时反馈统一使用顶部 Ant Design Message，按产品界面规范 5.4 处理即时反馈、确认和持续状态。
- 文本输入控件聚焦时不显示额外焦点标记；其他控件的键盘焦点、可访问性和已知限制按规范处理。
- 如用户最新明确要求与规范冲突，以用户要求为准；若需长期改变规范，先更新规范文档并说明原因，再执行页面改动。
- 页面开发过程中按规范清单检查受影响页面和状态，完整功能验收时统一说明已验证与未验证范围。不得虚构业务数据或评分真实性。

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
