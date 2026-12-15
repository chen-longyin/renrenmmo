-- 原有已建角色获得一次重塑机会。未建角的账号继续正常创建。
ALTER TABLE characters
  DROP CONSTRAINT characters_class_id_check,
  ADD CONSTRAINT characters_class_id_check CHECK (class_id IN ('adventurer', 'mage', 'knight', 'archer')),
  ADD COLUMN focus integer NOT NULL DEFAULT 100 CHECK (focus BETWEEN 0 AND 100),
  ADD COLUMN profession_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN profession_parcel jsonb NOT NULL DEFAULT '[]'::jsonb;
UPDATE characters SET profession_pending = true WHERE appearance IS NOT NULL AND faction IS NOT NULL;
CREATE TABLE profession_history (
  character_id integer PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  original jsonb NOT NULL,
  chosen text NOT NULL,
  converted_at timestamptz NOT NULL DEFAULT now()
);
