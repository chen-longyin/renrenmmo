# 第一个独立世界 · 芦苇渡

目标是在原版客户端里走过一座桥，见到另一名玩家，在东岸打狼，再回到原来的河谷角色。全部地图和规则选择都在 [world.json](../examples/reed-ford/world.json)。[run.mjs](../examples/reed-ford/run.mjs) 只负责本机配置、构建和启动。宿主沿用原版输入、物理、职业、动作、背包、战斗和保存。

## 1. 干净检出与离线检查

使用包含本文和 `packages/*/src/world-extension` 的代码版本。需要 Node.js 22 或更高、pnpm 10.6.5、支持 WebGL 2 的浏览器。命令均在仓库根目录执行。安装依赖需要公共 npm 源或已填充的缓存。无须单独下载模型、地图、声音或动作包。

```sh
pnpm install --frozen-lockfile
node examples/reed-ford/run.mjs check default
node examples/reed-ford/run.mjs check examples/reed-ford/world.json
```

预期依次打印 `default` 和 `芦苇渡 v1.reed-ford.demo.…i32`。`check` 会经过客户端构建配置及服务端遭遇校验，不连数据库，不验证凭据、库归属和浏览器呈现。路径可用相对或绝对路径，配置只能是 UTF-8 JSON。

## 2. 准备本地存储

使用专门的开发 PostgreSQL 和 Redis，建议 PostgreSQL 17 和 Redis 8。空库由能在 public 建表的非超级用户拥有，使用直连。不要复用真实存档、生产凭据、事务池或带有 `packages/server/.env` 的工作目录。以下假定本地测试角色 `ford` 已有建库权限，凭据通过 PostgreSQL 客户端配置提供。也可请数据库管理员预建这些库并将所有权给开发角色，运行游戏无需建库权限。第四个库只供第 4 步的新地图。

```sh
createdb -h 127.0.0.1 -U ford ford_valley
createdb -h 127.0.0.1 -U ford ford_directory
createdb -h 127.0.0.1 -U ford ford_reed
createdb -h 127.0.0.1 -U ford ford_pine
```

在当前终端选择一组命令。先由本机私有环境提供以下变量，勿将连接信息写入仓库。VALLEY_URL、DIRECTORY_URL、REED_URL 和 PINE_URL 分别指向 ford_valley、ford_directory、ford_reed 和 ford_pine，各自为可丢弃的本地 PostgreSQL 数据库。CACHE_URL 指向测试专用 Redis。示例进程逐个启动。默认服保存本地账号和角色，命名服共享账号目录，各用独立角色库和会话命名空间。

```powershell
$env:FORD_DEFAULT_DB = $env:VALLEY_URL
$env:FORD_ACCOUNTS_DB = $env:DIRECTORY_URL
$env:FORD_WORLD_DB = $env:REED_URL
$env:FORD_REDIS = $env:CACHE_URL
```

```sh
export FORD_DEFAULT_DB="${VALLEY_URL:?}"
export FORD_ACCOUNTS_DB="${DIRECTORY_URL:?}"
export FORD_WORLD_DB="${REED_URL:?}"
export FORD_REDIS="${CACHE_URL:?}"
```

## 3. 默认 → 示例 → 默认

逐条运行，看到 listening 后打开 http://127.0.0.1:8110/ 。如端口被占，预先设置 `FORD_PORT` 为 1024 到 65535 的空闲端口。每次换服都先从菜单退出账号，等 `/stats` 中 players 和 unsavedCharacters 归零，按 Ctrl+C 等进程结束，再运行下一条。在同一地址重新打开页面，避免沿用旧页面和令牌。非交互管道可发送一行 `stop` 正常关服。每次会重新构建到独立临时目录，正常退出清理，不改原 dist。

```sh
node examples/reed-ford/run.mjs start default
```

在河谷注册测试账号，选阵营并移动，记下位置。关闭服务。

```sh
node examples/reed-ford/run.mjs start examples/reed-ford/world.json
```

在两个独立浏览器配置或普通与无痕窗口注册两个不同账号。可与河谷同名，使用不同测试口令。双方应在桥头互见，朝中间走到桥上。尝试向桥外水面走，角色不能穿水。向东找狼，实际命中后安全退出并重新登录，检查背包。重复十轮，核对位置、药水和 `/stats`，不应每次都发奖。关闭服务。

```sh
node examples/reed-ford/run.mjs start default
```

用最初的河谷口令登录，确认位置和背包保持独立。若要彻底移除示例，停止进程，恢复原服务、原连接配置和默认构建。无需改宿主代码。另存账号目录、命名角色库与对应版本配置的同一时点备份。不要删除归属标记或倒灌到默认库。

## 4. 用自己的地图验证接入

关闭上一进程。以下命令把地图复制为 `pine.json`，更改身份、种子、出生点和光照，拒绝覆盖已有文件。命令可在 PowerShell 或 Bash 原样执行。

```sh
node -e "const fs=require('node:fs'),w=require('./examples/reed-ford/world.json'); Object.assign(w,{id:'pine',label:'松溪',seed:59173}); w.space.places[0].x=-9; w.environment.hour=18; fs.writeFileSync('pine.json',JSON.stringify(w,null,2),{flag:'wx'})"
node examples/reed-ford/run.mjs check pine.json
```

切换到新角色库。PowerShell 使用 `$env:FORD_WORLD_DB = $env:PINE_URL`，Bash 使用 `export FORD_WORLD_DB="${PINE_URL:?}"`。账号目录不变。

```sh
node examples/reed-ford/run.mjs start pine.json
```

用芦苇渡账号登录松溪，应重新选择阵营并得到新角色。重新指定原角色库和原配置才可返回芦苇渡。自制 JSON 可移出仓库。只需换命令最后的文件路径，含空格请加引号。

## 5. 开发接口和兼容范围

| 接入项 | 本例的约定 | 自定义边界 |
| --- | --- | --- |
| [世界注册](WORLDS.md) | SDK 1.0，内容版本 1.0.0。脚本生成单项 MMO_WORLDS，以 MMO_WORLD 选中，客户端和服务端共享 MMO_SPACE | id 和 instance 使用小写字母开头的字母、数字或短横线，最长 32 位，default 保留。种子为 1 到 4294967295 的整数 |
| [地形](SPATIAL.md) | space + wide，快照 4。X 向东，Z 向南，单位米。bounds 可走，display 用于大地图，scenery 提供远景，矩形左闭右开 | 96 × 64 米，河占 X 从 −3 到 3，Z 从 −2 到 2 留桥。障碍用整数米，预留 0.32 米角色余量。高度沿 X 变化，客户端预测，服务器裁定碰撞、路径与命中 |
| [表现](ENVIRONMENT.md) | 构建时 MMO_ENVIRONMENT 选择 shore 修订 1，固定 15 时。删除 environment 可用基本地表 | 每次入场新建场景子树，随宿主帧更新光色、音区和树木。退出时取消异步加载，释放子树、材质、音频引用。不要接管相机、WebGL 上下文或另开帧循环 |
| [人物](AVATAR.md) | MMO_AVATAR 选择 human-v2 修订 1，ranger 便装。可删除 avatar | 普通武器和杖用 Weapon_R，手枪用 Pistol_R，盾和弓用 Shield_L，箭袋用 spine_02。真实装备覆盖便装，外观不决定伤害 |
| [遭遇](CONTENT.md)与[战技](SKILL_SOURCE.md) | encounters 以地点 ID 引用一级狼，blade-v1 读取实际装备 | 生成点距出生点至少 10 米。宿主控制仇恨、属性、职业、技能时序、掉落。示例开启有限的野外玩法，完整河谷剧情只在默认服 |
| [事件和存档](JOURNAL.md) | first-hit-v1 仅接受服务器确认的首次对怪有效伤害。下一次完整入场时通过原背包事务结算一瓶治疗药水，满包暂缓 | training 的版本 0 记录 hits，版本 1 记录 firstHit。已完成的旧档迁移不重发。未知版本拒绝写回。奖励、事件收据和进度一并提交 |

脚本根据 `JSON.stringify([revision, seed, space])` 的 UTF-8 字节计算 SHA-256，绑定含布局版本和快照格式。键顺序也会影响摘要。编辑地形、位置、种子、规则或修订后，换用新实例和空角色库，已有档案需另做迁移。外观和光照不参与空间摘要，重建即可。脚本固定上述五项规则能力，删除必填规则时会拒绝配置。完整的多世界部署、外部几何与自定义主题分别见[世界目录](WORLDS.md)、[几何接口](GEOMETRY.md)、[界面主题](THEME.md)。

## 6. 排错和复测

| 症状 | 处理 |
| --- | --- |
| Invalid place 或 Missing spawn | 检查重复 ID、越界、落在水中或忘记 spawn |
| Unsafe encounter spacing | 把狼移出两岸出生点的警戒范围，多个怪也要保持间距 |
| Missing or invalid FORD_* | 在运行命令的终端检查变量名、数据库名、端口与协议，不要把连接串放进 JSON 或客户端 |
| Wrong world database 或拒绝非空库 | 停服，核对目录和角色库是否配对。新地图使用全新角色库，不清空旧库 |
| 客户端无法入场 | 关旧标签，确认打开当前进程的端口，核对启动时打印的绑定，检查数据库与 Redis 是否可用 |
| 模型或音效缺失 | 检查同源静态请求及浏览器音频许可。可先去掉两个可选字段排查，不需要外部美术目录 |

回归用例直接执行本页的检查命令。完整浏览器和数据库步骤按第 3、4 节复验。常规项目检查见[主文档](../README.md)。

```sh
pnpm exec vitest run reedFord.test.ts
```
