-- 领取时锁定实际军衔。旧记录缺少领取时快照，不能用当前军衔反推。
ALTER TABLE military_events ADD COLUMN supply_rank smallint
  CHECK (supply_rank IS NULL OR (source = 'supply' AND supply_rank BETWEEN 0 AND 14));
