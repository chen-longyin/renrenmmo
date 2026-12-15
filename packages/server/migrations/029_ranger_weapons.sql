-- 只转换已定职法师。尚在重塑页的角色由确认时所选职业决定武器归属。
-- 不用背包增删操作，原槽位、强化、符文、待领顺序和旧档的 NULL 均原样保留。
CREATE FUNCTION pg_temp.ranger_staff(id text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE
    WHEN id = 'apprentice_pistol' THEN 'mage_staff_1'
    WHEN id = 'dragon_pistol' THEN 'dragon_staff'
    WHEN id ~ '^(pistol_[1-7]|mage_pistol_[2-7])$' THEN 'mage_staff_' || right(id, 1)
    ELSE id
  END
$$;

CREATE FUNCTION pg_temp.ranger_slots(slots jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT coalesce(jsonb_agg(
    CASE WHEN pg_temp.ranger_staff(slot->>'item') <> slot->>'item'
      THEN jsonb_set(slot, '{item}', to_jsonb(pg_temp.ranger_staff(slot->>'item')))
      ELSE slot END ORDER BY position), '[]'::jsonb)
  FROM jsonb_array_elements(slots) WITH ORDINALITY AS a(slot, position)
$$;

DO $$
DECLARE
  c characters%ROWTYPE;
  converted jsonb;
  bag jsonb;
  bank jsonb;
  parcel jsonb;
  gear jsonb;
  main text;
  k text;
  next_item text;
BEGIN
  FOR c IN SELECT * FROM characters WHERE class_id = 'mage' AND NOT profession_pending
    AND faction IS NOT NULL AND appearance IS NOT NULL FOR UPDATE
  LOOP
    gear := c.equipment;
    main := pg_temp.ranger_staff(gear->>'mainHand');
    IF main IS NOT NULL THEN
      gear := jsonb_set(gear, '{mainHand}', to_jsonb(main));
    END IF;
    bag := pg_temp.ranger_slots(c.bag_slots);
    bank := pg_temp.ranger_slots(c.warehouse_slots);
    parcel := pg_temp.ranger_slots(c.profession_parcel);

    -- 多个旧编号可能对应同一根法杖，合并数量时保留已有法杖。
    converted := c.items;
    FOR k IN SELECT jsonb_object_keys(c.items) LOOP
      next_item := pg_temp.ranger_staff(k);
      IF next_item <> k THEN
        converted := jsonb_set(converted - k, ARRAY[next_item],
          to_jsonb(coalesce((converted->>next_item)::int, 0) + (c.items->>k)::int));
      END IF;
    END LOOP;
    IF (gear, pg_temp.ranger_staff(c.weapon), bag, bank, parcel, converted)
       IS NOT DISTINCT FROM (c.equipment, c.weapon, c.bag_slots, c.warehouse_slots, c.profession_parcel, c.items)
    THEN CONTINUE; END IF;

    -- 有格子时，受影响的物品数量必须和格子合计相同。异常交给外层迁移事务回滚。
    IF bag IS NOT NULL AND EXISTS (
      SELECT 1 FROM (SELECT 'mage_staff_' || generate_series(1, 7) UNION ALL SELECT 'dragon_staff') AS keys(id)
      WHERE coalesce((converted->>id)::int, 0) IS DISTINCT FROM
        (SELECT coalesce(sum((slot->>'count')::int), 0) FROM jsonb_array_elements(bag) slot WHERE slot->>'item' = id)
    ) THEN RAISE EXCEPTION '法杖数量与行囊格不一致，角色 %', c.id; END IF;

    UPDATE characters SET equipment = gear, weapon = pg_temp.ranger_staff(c.weapon),
      bag_slots = bag, items = converted, warehouse_slots = bank, profession_parcel = parcel,
      updated_at = now() WHERE id = c.id;
  END LOOP;
END $$;

DROP FUNCTION pg_temp.ranger_slots(jsonb);
DROP FUNCTION pg_temp.ranger_staff(text);
