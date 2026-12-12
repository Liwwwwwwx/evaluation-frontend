# Science Evaluation Frontend

面向内部研发和测试的独立 AI 科学服务评测平台前端。

## 当前状态

- 已实现登录、工作台、题库（导入、删除、筛选）、新建测评（服务选择、题库随机/单选、直接输入、真实发起）、运行记录列表和运行详情（对话正文 + 右侧评分）。
- 已实现测评批次：批次列表、按服务的批次详情、问题清单和批次环比；正式入口 `/batches` 读取后端只读接口，`/preview/batches` 保留明确标注的演示数据。
- 运行记录只支持分页，暂无关键词搜索、状态筛选和批量发起；导出、人工复核未接入。
- 产品页面开发须遵循 [产品界面设计规范](docs/产品界面设计规范.md)。

## 本地运行

需要 Node.js 22.14 或更高的 22.x，以及 Yarn 1.22.22：

```bash
corepack yarn install --frozen-lockfile
corepack yarn dev
```

打开 http://localhost:6714。登录代理默认访问测评后端 `http://127.0.0.1:7714`，可通过 `SCIENCE_EVALUATION_BACKEND_URL` 指定；后端需配置数据库、会话表和对应的前端访问 origin。生产环境必须使用 HTTPS，参见 `.env.example` 和后端 README。

检查命令：`corepack yarn lint`、`corepack yarn type-check` 和 `corepack yarn build`。

## 项目边界

- 登录和题库使用独立测评后端，共享 Science Admin 的账号和权限；运行记录与评测代理仍指向旧管理端，不能使用新的测评登录会话，等待逐步迁移。
- 项目不包含凭据、真实评测数据或生产部署配置；模型评分不等于科学真实性验证。

## CI/CD 与服务器部署

`dev` 开发，经 PR 检查合入 `main` 后自动部署。CI 执行 lint、全部前端测试及生产构建；CI 校验 Next standalone 和静态资源，传输源码包后在服务器按 yarn.lock 构建并以 standalone 运行。部署目标 `http://36.103.177.195:1101`，独立 systemd 服务 `science-evaluation-frontend`；后端通过服务器回环地址代理。

服务器私有环境设置 `EVALUATION_ALLOW_HTTP=true` 以按当前要求支持 HTTP 登录；默认仍使用生产 Secure Cookie，HTTPS 请求始终保持 Secure。仅允许回环后端使用 HTTP，远程后端仍必须 HTTPS。

GitHub `production` 环境配置 `DEPLOY_SSH_KEY`、`DEPLOY_KNOWN_HOSTS` secrets 及 `DEPLOY_HOST`、`DEPLOY_USER` variables；应用凭据不进入 CI。服务安装、发布锁、健康回滚及运维见后端仓库 `ops/README.md`。只部署新平台，不修改旧管理端。

## 冗余代码检查

前端运行 `yarn check:unused`。Knip 根据 Next.js 路由和组件的导入关系检查 `src` 下的 TypeScript 源文件、依赖声明和无法解析的导入。独立的设计原型使用自己的 HTML 或生成脚本，保留在检查范围之外。

`yarn type-check` 同时检查未使用的局部变量和参数。

CI 会执行上述检查。出现报告时，先核对真实入口、动态引用和历史兼容路径。已废弃的实现连同专属测试和依赖一起处理。静态分析无法识别的真实入口应在 `knip.json` 中精确声明，并在这里说明来源。
