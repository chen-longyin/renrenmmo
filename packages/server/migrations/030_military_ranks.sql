-- 每人每笔事务最多一条记录。独立于可消费的功勋，也不随短期背包回执清理。
CREATE TABLE military_events (
  transfer_id uuid NOT NULL,
  character_id integer NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  faction text NOT NULL CHECK (faction IN ('stonewatch','tidebound')),
  week text NOT NULL,
  at_ms bigint NOT NULL,
  source text NOT NULL CHECK (source IN ('kill','assist','delivery','escort','dragon','weekly','supply')),
  points integer NOT NULL CHECK (points BETWEEN 0 AND 20),
  opponent integer,
  PRIMARY KEY (transfer_id, character_id),
  CHECK ((opponent IS NOT NULL) = (source IN ('kill','assist')))
);
CREATE UNIQUE INDEX military_once_per_week ON military_events(character_id,week,source)
  WHERE source IN ('supply','weekly');
CREATE INDEX military_by_week ON military_events(week);
CREATE INDEX military_by_pair_time ON military_events(at_ms) WHERE opponent IS NOT NULL;
CREATE INDEX military_by_character ON military_events(character_id);
-- 保存每周实际获奖名单，日后调整资格或排名规则不会改写往届结果。
CREATE TABLE military_results (
  week text PRIMARY KEY,
  winners jsonb NOT NULL
);
