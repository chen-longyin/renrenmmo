-- 大元帅的每周军需按领取时的第 16 个军衔记录。
-- 031 的 CHECK 同时引用 source 和 supply_rank，PostgreSQL 会自动命名为表级约束。
DO $$
DECLARE old_name text;
BEGIN
  SELECT c.conname INTO STRICT old_name FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'military_events'::regclass AND c.contype = 'c' AND a.attname = 'supply_rank';
  EXECUTE format('ALTER TABLE military_events DROP CONSTRAINT %I', old_name);
END $$;
ALTER TABLE military_events ADD CONSTRAINT military_events_supply_rank_check
    CHECK (supply_rank IS NULL OR (source = 'supply' AND supply_rank BETWEEN 0 AND 15));
