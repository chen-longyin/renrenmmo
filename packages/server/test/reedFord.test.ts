import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const script = 'examples/reed-ford/run.mjs';
const example = 'examples/reed-ford/world.json';
const guide = readFileSync(join(root, 'docs/WORLD_QUICKSTART.md'), 'utf8');

function run(file: string, action = 'check') {
  const result = spawnSync(process.execPath, [script, action, file], {
    cwd: root, encoding: 'utf8', timeout: 20000,
    env: { ...process.env, FORD_WORLD_DB: '', FORD_DEFAULT_DB: '' },
  });
  if (result.error) throw result.error;
  return result;
}

test.each(['default', example])('documented offline check for %s', file => {
  expect(guide.split(/\r?\n/)).toContain('node ' + script + ' check ' + file);
  const result = run(file);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toMatch(file === 'default' ? /^default$/ : /^芦苇渡 v1\.reed-ford\..+\.i32$/);
}, 25000);

test('start requires explicit storage, even when a developer has DATABASE_URL set', () => {
  const result = run(example, 'start');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('FORD_WORLD_DB');
}, 25000);

test('a second recipe can live outside the repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'world test-'));
  try {
    const file = join(dir, 'data.json');
    const data = JSON.parse(readFileSync(join(root, example), 'utf8'));
    data.id = 'pine';
    data.label = '松溪';
    data.seed = 59173;
    delete data.avatar;
    delete data.environment;
    writeFileSync(file, JSON.stringify(data));
    const result = run(file);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('松溪 v1.pine.demo.1.0.0.59173.');

    for (const [change, reason] of [
      [{ password: 'must-not-appear' }, 'Unexpected recipe fields'],
      [{ space: { ...data.space, url: 'must-not-appear' } }, 'Unexpected MMO_SPACE fields'],
      [{ environment: { provider: 'unknown' } }, 'Invalid MMO_ENVIRONMENT'],
      [{ space: { ...data.space, encounters: [{ place: 'west', kind: 'wolf', level: 1 }] } },
        'Unsafe encounter spacing'],
      [{ space: { ...data.space, places: [{ ...data.space.places[0], x: 0, z: 10 }] } }, 'Invalid place'],
    ] as const) {
      writeFileSync(file, JSON.stringify({ ...data, ...change }));
      const bad = run(file);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain(reason);
      expect(bad.stderr).not.toContain('must-not-appear');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 150000);
