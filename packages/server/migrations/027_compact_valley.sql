-- 由 db.migrate 在同一事务内还原布局 12，再按布局 13 的通行格搬迁。不能只执行本文件。
LOCK TABLE characters, pvp_drops, relic_cargo IN SHARE ROW EXCLUSIVE MODE;
