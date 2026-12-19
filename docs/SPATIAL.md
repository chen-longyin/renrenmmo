# 可选空间协议

河谷沿用宿主的 GAME_PROTOCOL_VERSION、MAP_LAYOUT_VERSION 和 SNAPSHOT_VERSION，值见 [共享常量](../packages/shared/src/constants.ts)。当前接入基线为协议 50、地图布局 16、快照 v3。命名世界清单的 required 加入 wide 后，客户端与服务端须一起更新，join 和 welcome 显式携带 snapshot 4，世界绑定追加 i32。缺失或错配时拒绝，不能按包长度猜格式。见 [世界部署](WORLDS.md) 和 [示例](worlds.example.json)。

头部为 20 字节，小端。v3 每实体 13 字节，v4 每实体 17 字节。编号及生命为无符号 32 位，状态一字节。X、Z 单位为米，按 round(米 × 50) 编码，旧版为无符号 16 位，新版为有符号 32 位。编码前检查范围与有限性，不允许回绕。关键帧、增量、线程和重建帧格式相同。撤回时停止宽图服务，保留配套档案和静态文件，恢复原版的配置、客户端和数据库。
