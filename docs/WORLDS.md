# 可选世界目录

每个进程只提供一个世界。没有配置时沿用原版河谷。示例清单位于 [worlds.example.json](worlds.example.json)，两个世界故意同种子，便于检查身份隔离。

清单由部署者提供，标签仅供显示。id 选择一个世界，instance 标识其存档实例。version 使用三段数字。当前 SDK 为 1.0。required 必须包含 valley，未知必需能力拒绝，未知可选能力忽略。revision 表示地图修订，digest 标识生成配方。目录内 ID 不可重复。清单只允许数据，不能提供 URL、模块路径或凭据。
