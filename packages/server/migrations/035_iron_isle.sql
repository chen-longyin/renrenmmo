-- 由 db.migrate 还原布局 14，按原岸迁移到布局 15。只执行本文件不会搬迁坐标。
LOCK TABLE characters, pvp_drops, relic_cargo IN SHARE ROW EXCLUSIVE MODE;
