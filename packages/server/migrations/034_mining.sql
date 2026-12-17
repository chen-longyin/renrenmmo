-- 冷却和轮次复用 world_chests，矿脉使用独立的世界键和永久角色编号。
ALTER TABLE characters
  ADD COLUMN pickaxe text NOT NULL DEFAULT 'bronze' CHECK (pickaxe IN ('bronze','steel')),
  ADD COLUMN weapon_gem text CHECK (weapon_gem ~ '^gem_(red|green|blue)_[123]$');
ALTER TABLE pvp_drops ADD COLUMN gem text CHECK (gem ~ '^gem_(red|green|blue)_[123]$');
