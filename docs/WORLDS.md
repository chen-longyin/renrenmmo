# 可选的世界目录

从一份 JSON 创建独立测试服见[第一个独立世界](WORLD_QUICKSTART.md)。下面介绍手动部署和登记多个世界。

单服按 [README](../README.md) 启动即可。保持 `MMO_WORLDS`、`MMO_WORLD`、`MMO_SPACE` 和 `MMO_DIRECTORY_URL` 未设置，沿用默认河谷、原账号库、原认证路径和原客户端。空字符串会被视作显式配置，部署时请删除变量。

## 两个独立世界

[示例](worlds.example.json) 用同一河谷种子创建溪谷和山谷，便于验证两份角色档案互不影响。每个 Node 进程固定一个世界，每个前端产物也只绑定一个世界。默认使用内置 `valley`。另一种生成器 `space` 仅供[独立空间验证](SPATIAL.md)，需同时声明 `wide`。

1. 按主文档安装依赖，另备全新的 PostgreSQL 数据库三个，分别供账号目录、溪谷和山谷使用。两个服务共享账号目录和 Redis，角色库各自独占。禁止使用旧服数据库或经过事务池化的连接，独占锁需要固定会话。连接信息只在服务端注入。
2. 在仓库根目录运行以下命令。先构建公开客户端，再为相应服务注入连接信息。将示例中的环境变量替换成部署机提供的值。使用其他路径时保持静态目录为绝对路径。

```sh
export MMO_WORLDS="$(cat docs/worlds.example.json)"
export MMO_WORLD=brook
export STATIC_DIR="$PWD/packages/client/dist-brook"
pnpm --filter @mmo/client exec vite build --outDir "$STATIC_DIR"
export MMO_DIRECTORY_URL="${ACCOUNTS_URL:?}"
export DATABASE_URL="${BROOK_URL:?}"
export REDIS_URL="${CACHE_URL:?}"
HOST=127.0.0.1 PORT=8101 pnpm --filter @mmo/server start
```

3. 在新终端执行同一组命令，将 `brook` 改为 `ridge`，`BROOK_URL` 改为 `RIDGE_URL`，端口换成 8102。账号库与缓存地址保持相同。分别打开两个本地端口。开发模式下启动 Vite 前同样要提供目录和目标。机器人也需要同一目录与目标。
4. 在溪谷注册，创建角色后退出。用同一账号登录山谷，独立选阵营。重启两个服务，确认两处位置和背包分别保存。跨服同时在线时第二个连接会被拒绝，等原角色真正退出并完成保存后再重试。

## 接口边界

- `registerWorlds(json, factory)` 校验完整目录并提供只读 `entries`。只有 `open(id)` 会调用本地工厂。部署入口可按已知 ID 关联受信任的站点地址。禁止从清单加载脚本或读取路径。前端构建带入所选世界的公开启动参数。空间地图还包含完整几何和地点，切勿写入私密数据。
- `selectWorld(json, id)` 选择一个已注册的世界。当前目录限制为 64 项、65536 个 JS 字符单元，ID 唯一，`default` 保留。契约为 1.0，必需能力必须受支持，未知可选能力允许忽略。名称用于展示。目录的版本字段为三段数字。
- 内置河谷的 `revision` 为 `valley-` 加地图布局版本，`digest` 为 UTF-8 字符串 `revision:seed` 的 SHA-256 小写十六进制。它仅检查生成参数的一致性，不校验素材或代码。命名世界以清单种子为准。换种子或布局需使用新实例与新库，或另行设计迁移。
- 命名世界的注册、登录、改密、退出使用 `/api/worlds/<binding>/…`。浏览器令牌、Redis 会话和 join/welcome 同步使用世界绑定。绑定是公开的路由信息，授权仍由账号与服务端会话决定。客户端与服务器版本或世界不符时禁止入场。
- 首次启动在数据库中登记归属。目录保存共享凭据和实例到角色库的映射，角色库通过目录账号 ID 关联本地角色。目录复用账号表及其配套结构，跳过地图搬迁。角色库保存独立的地图、背包和进度。同一账号和实例分别使用 PostgreSQL 会话锁。失去锁连接时进程停止，可能丢失最后一个尚未持久化的时间片。

## 验证和回退

运行 `pnpm typecheck`、`pnpm build`、`pnpm fonts:check`、`pnpm test`。数据库测试只使用专用的临时 `MMO_TEST_DATABASE_URL`，不要对运行中的角色库执行测试。另应验证重复 ID、错服客户端、重复启动、错库及移除配置后重新构建的默认服。

回退前停止接入，等服务正常关闭。保留目录和各角色库的一致备份。删除上述世界变量，恢复旧服的数据库与 Redis 配置及默认静态目录，重新构建并启动默认服。旧版进程不得连接命名世界库。命名实例需要原目录、原角色库和对应清单一起恢复，禁止手工移除归属标记。

世界扩展的入口、模块归属和配置边界见[目录说明](WORLD_EXTENSION_STRUCTURE.md)。
