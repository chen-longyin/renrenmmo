-- 旧角色从零分配开始。可用点数按已经获得的经验推导，不单独存余额。
ALTER TABLE characters
  ADD COLUMN strength_points smallint NOT NULL DEFAULT 0 CHECK (strength_points BETWEEN 0 AND 29),
  ADD COLUMN dexterity_points smallint NOT NULL DEFAULT 0 CHECK (dexterity_points BETWEEN 0 AND 20),
  ADD COLUMN intelligence_points smallint NOT NULL DEFAULT 0 CHECK (intelligence_points BETWEEN 0 AND 29),
  ADD COLUMN attribute_revision smallint NOT NULL DEFAULT 0 CHECK (attribute_revision BETWEEN 0 AND 29),
  ADD CONSTRAINT character_attribute_budget CHECK (
    -- 从 1 级升 n 级需要 500n + 100n(n-1) 点经验。
    xp >= 100 * (strength_points + dexterity_points + intelligence_points)::integer
              * (strength_points + dexterity_points + intelligence_points + 4)
    AND attribute_revision <= strength_points + dexterity_points + intelligence_points
    AND (attribute_revision > 0 OR strength_points + dexterity_points + intelligence_points = 0)
    AND (NOT profession_pending OR attribute_revision = 0)
    AND (class_id = 'mage' OR intelligence_points = 0)
    AND dexterity_points <= CASE class_id WHEN 'archer' THEN 12 WHEN 'knight' THEN 16 ELSE 20 END
  );

CREATE FUNCTION guard_permanent_attributes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.strength_points < OLD.strength_points OR NEW.dexterity_points < OLD.dexterity_points
     OR NEW.intelligence_points < OLD.intelligence_points OR NEW.attribute_revision <> OLD.attribute_revision + 1
     OR NEW.profession_pending OR NEW.strength_points + NEW.dexterity_points + NEW.intelligence_points =
         OLD.strength_points + OLD.dexterity_points + OLD.intelligence_points THEN
    RAISE EXCEPTION '永久属性只能逐次增加' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER permanent_attributes BEFORE UPDATE OF
  strength_points, dexterity_points, intelligence_points, attribute_revision ON characters
  FOR EACH ROW EXECUTE FUNCTION guard_permanent_attributes();
