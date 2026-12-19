# 世界扩展目录

先读 [世界注册](WORLDS.md)。宿主保留游戏循环、连接、战斗、角色与资产生命周期。扩展实现按所属工作区维护，同名目录不跨包共享可变状态。

| 位置 | 用途与入口 |
| --- | --- |
| [共享运行时](../packages/shared/src/world-extension/) | worldRegistry 解析身份，space 与 spaceProjection 处理空间和视野，skillSource 限定技能来源。对外仍由 @mmo/shared 导出。 |
| [服务端运行时](../packages/server/src/world-extension/) | geometry 加载可信几何，worldContent 读取内容，worldStorage 与 worldJournal 管理存档和事实，trainingProgress 提供示例规则。 |
| [客户端运行时](../packages/client/src/world-extension/) | regionView 与 noRenderer 提供视图边界，ground、spaceMap、spaceSurface 处理地面与地图，grove、shore 和 frameFinish 管理环境与输出，worldClothing 与 worldTheme 管理外观与界面。 |
| [客户端构建配置](../packages/client/config/world-extension/) | avatarConfig、environmentConfig、themeConfig 校验配置，供 Vite 构建使用。浏览器仅引用配置类型与校验后的数据。 |
| [空间配置](../packages/shared/config/world-extension/) | spaceConfig 供 Node 服务、机器人和构建器读取。与纯共享代码分离，避免将进程配置引入浏览器。 |

沿用文件小驼峰、配置文件 Config 后缀和原有测试目录。保持公开导入名与加载顺序。渲染模块由构建端绑定，客户端数据不能指定模块路径。世界私有模型、地图、存档与本机测试工具应放在宿主仓外。

改动时从仓库根目录运行 `pnpm typecheck`、`pnpm test` 和 `pnpm build`，按 [项目约定](../AGENTS.md) 验证数据库和机器人。涉及地表时还须分别验证无环境配置、指定可信模块、撤下模块后的客户端。

## 宿主调用边界

- [构建选择](../packages/client/config/world-extension/worldBuild.ts)只在指定外部几何时设置渲染器别名。未配置世界时保留默认河谷。清单缺项、未知世界或渲染器与几何不匹配时拒绝启动。
- [服务装配](../packages/server/src/world-extension/openWorld.ts)在接收连接前校验空间、账号目录与角色库归属。宿主负责连接、停服刷盘和释放租约。首击事件只在扣血确认后采样，仍进入宿主事务队列。
- [地形准备](../packages/client/src/world-extension/prepareSpace.ts)直接验证小型描述，外部几何异步装载。河谷栅格走原有地图线程。外部路径和线程返回的路径共用 validSpaceRoute，必须在当前空间复核。
- [大地图移动计时](../packages/client/src/world-extension/regionMovementClock.ts)只处理持键漏帧和停步校正上限。输入、位移和命中由宿主处理。默认河谷不实例化此计时器。
- 地点选择与手势共用宿主的 worldMap.ts。空间地图绘制、地表定位、服装绑定及环境光照在客户端扩展目录维护。世界包不能覆盖按键、网络包解码或伤害。保持 scene 对环境类型的既有导出。

可运行 `pnpm exec vitest run worldBoundary.test.ts spaceRoute.test.ts firstHit.test.ts localPlayer.test.ts`，再按项目约定完成全量验证。
