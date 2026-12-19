import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { worldBuild } from '../config/world-extension/worldBuild';
import catalog from '../../../docs/space.worlds.json';
import example from '../../../docs/space.example.json';

function build(space: unknown) {
  const world = catalog[0]!;
  const digest = createHash('sha256').update(JSON.stringify([world.revision, world.seed, space])).digest('hex');
  return worldBuild({
    MMO_WORLDS: JSON.stringify([{ ...world, digest }]),
    MMO_WORLD: world.id, MMO_SPACE: JSON.stringify(space),
  });
}

it('构建定义只含公开世界字段，测试选项和服务器连接信息不改变构建', () => {
  const privateEnv = {
    MMO_QA_BUILD: '1', MMO_TEST_DATABASE_URL: 'only-on-server', MMO_DIRECTORY_URL: 'only-on-server',
    DATABASE_URL: 'only-on-server', REDIS_URL: 'only-on-server', MMO_GEOMETRY_MODULE: 'only-on-server',
  };
  for (const config of [{}, {
    MMO_WORLDS: JSON.stringify(catalog), MMO_WORLD: catalog[0]!.id, MMO_SPACE: JSON.stringify(example),
  }]) {
    const result = worldBuild({ ...config, ...privateEnv });
    expect(result).toEqual(worldBuild(config));
    expect(Object.keys(result.define).sort()).toEqual([
      '__MMO_THEME__', 'import.meta.env.WORLD_AVATAR', 'import.meta.env.WORLD_ENTRY',
      'import.meta.env.WORLD_ENVIRONMENT', 'import.meta.env.WORLD_GEOMETRY',
    ]);
    expect(JSON.stringify(result)).not.toContain('only-on-server');
  }
});

it('即使摘要匹配，空间配置也拒绝额外私有字段', () => {
  expect(() => build(example)).not.toThrow();
  for (const bad of [
    { ...example, privateNotes: 'unexpected' },
    { ...example, bounds: { ...example.bounds, credentials: 'unexpected' } },
    { ...example, places: example.places.map(p => ({ ...p, debug: true })) },
    { ...example, blocks: example.blocks.map(b => ({ ...b, internal: 'unexpected' })) },
    { ...example, encounters: [{ place: 'a', kind: 'wolf', level: 1, account: {} }] },
  ]) expect(() => build(bad)).toThrow('Unexpected MMO_SPACE fields');
});
