-- db.migrate 在同一事务和迁移锁内执行 migrateRiverValley，再记入 schema_migrations。
-- 锁定三张表后，由 migrateRiverValley 按当前地图种子先放下在途物资，再校正坐标。
LOCK TABLE characters, pvp_drops, relic_cargo IN SHARE ROW EXCLUSIVE MODE;
