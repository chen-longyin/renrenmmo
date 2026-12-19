# 世界扩展的构建边界

常规构建始终使用同一套客户端入口。旧版 MMO_QA_BUILD 变量已移除，设置该变量或修改地址栏均不能导出游戏实例。自动化需要观察内部状态时，从独立测试工作区生成临时测试包。测试产物须与部署目录、数据库及资源目录分开。不要向用户提供观察构建。

| 使用范围 | 配置与约束 |
| --- | --- |
| 公开数据 | MMO_WORLD 和 MMO_WORLDS 选择单个世界。选中世界的标识、标签、种子、版本和空间描述可在浏览器查看。MMO_SPACE 及其子对象仅允许约定字段，即使摘要匹配也拒绝附带的额外信息。不得把秘密写入标签或其他公开字段。 |
| 客户端 | MMO_THEME、MMO_AVATAR、MMO_ENVIRONMENT 是公开显示数据。MMO_CLIENT_MODULE 只在构建时解析受信任的本地代码。不要把密钥交给构建进程或放在 VITE_ 前缀变量里。 |
| 服务端 | MMO_DIRECTORY_URL、DATABASE_URL、REDIS_URL 和 MMO_GEOMETRY_MODULE 留在服务器。扩展不能从玩家输入解析模块。不要用测试数据库接入部署服务。 |
| 仅测试 | MMO_TEST_DATABASE_URL 指向隔离库。MMO_AUTH_TEST_CHROMIUM 和 MMO_CHAT_TEST_CHROMIUM 仅供浏览器测试。测试代码放在各包的 test 目录，勿从 src 或公开资源引用。 |

运行 pnpm exec vitest run buildIsolation.test.ts worldBoundary.test.ts 可复核构建参数。再执行 pnpm typecheck、pnpm build 和 pnpm test。默认构建无需外部世界、素材库、浏览器或测试数据库。使用第三方世界模块时，另行核对其依赖、静态资源和网络请求。只发布经过检查的客户端构建产物和受信任的服务器模块。
