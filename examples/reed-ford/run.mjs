// A local recipe adapter. The server, the browser build and all validators belong to the host.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const server = new URL('../../packages/server/', import.meta.url);
const client = new URL('../../packages/client/', import.meta.url);
const dependency = (base, name) => pathToFileURL(createRequire(base).resolve(name));
await import(dependency(server, 'tsx'));
const { worldBuild } = await import('../../packages/client/config/world-extension/worldBuild.ts');
const { spatialMap } = await import('../../packages/shared/src/world-extension/space.ts');
const { contentFor } = await import('../../packages/server/src/world-extension/worldContent.ts');

function world(file) {
  if (file === 'default') return {};
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const keys = ['id', 'instance', 'label', 'seed', 'revision', 'space', 'environment', 'avatar'];
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).some(k => !keys.includes(k))) throw new Error('Unexpected recipe fields');
  const { id, instance, label, seed, revision, space, environment, avatar } = data;
  const digest = createHash('sha256').update(JSON.stringify([revision, seed, space])).digest('hex');
  const manifest = {
    id, instance, label, seed, revision, digest,
    version: '1.0.0', sdk: { major: 1, minMinor: 0 },
    required: ['space', 'wide', 'encounters', 'blade-v1', 'first-hit-v1'], optional: [],
  };
  const env = { MMO_WORLDS: JSON.stringify([manifest]), MMO_WORLD: id, MMO_SPACE: JSON.stringify(space) };
  if (environment !== undefined) env.MMO_ENVIRONMENT = JSON.stringify(environment);
  if (avatar !== undefined) env.MMO_AVATAR = JSON.stringify(avatar);
  return env;
}

function connection(name, protocols) {
  const value = process.env[name];
  let url;
  try { url = new URL(value); } catch { throw new Error('Missing or invalid ' + name); }
  if (!protocols.includes(url.protocol) || !url.hostname ||
      (protocols.includes('postgres:') && url.pathname.length < 2))
    throw new Error('Missing or invalid ' + name);
  return value;
}

async function start(env, entry) {
  const pg = ['postgres:', 'postgresql:'];
  const database = connection(entry ? 'FORD_WORLD_DB' : 'FORD_DEFAULT_DB', pg);
  const redis = connection('FORD_REDIS', ['redis:', 'rediss:']);
  const directory = entry && connection('FORD_ACCOUNTS_DB', pg);
  const port = Number(process.env.FORD_PORT ?? 8110);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid FORD_PORT');
  if (directory && new URL(database).pathname === new URL(directory).pathname)
    throw new Error('Use distinct account and character database names');
  if (existsSync(new URL('.env', server))) throw new Error('Use a clean checkout without packages/server/.env');
  // Never reuse the output or environment of another world. Only recipe data goes to Vite.
  for (const key of Object.keys(process.env)) {
    if (/^(MMO_|VITE_|RENRENMMO_|FORD_|DATABASE_URL$|REDIS_URL$)/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, env);
  const outDir = mkdtempSync(join(tmpdir(), 'reed-ford-'));
  process.on('exit', () => rmSync(outDir, { recursive: true, force: true }));
  process.chdir(fileURLToPath(client));
  const { build } = await import(dependency(client, 'vite'));
  await build({ envFile: false, build: { outDir }, logLevel: 'warn' });

  process.chdir(fileURLToPath(server));
  Object.assign(process.env, {
    HOST: '127.0.0.1', PORT: String(port), STATIC_DIR: outDir,
    DATABASE_URL: database, REDIS_URL: redis, MAP_SEED: String(entry?.seed ?? 20261127),
  });
  if (directory) process.env.MMO_DIRECTORY_URL = directory;
  await import(new URL('src/index.ts', server));
  // Let local wrappers request the same graceful save as Ctrl+C, including on Windows.
  if (!process.stdin.isTTY) {
    createInterface({ input: process.stdin }).on('line', line => {
      if (line === 'stop') process.emit('SIGTERM');
    });
  }
}

async function main() {
  const [, , action, file] = process.argv;
  if (!['check', 'start'].includes(action) || !file || process.argv.length !== 4)
    throw new Error('Usage: node examples/reed-ford/run.mjs check|start default|world.json');
  const env = world(file);
  const entry = JSON.parse(worldBuild(env).define['import.meta.env.WORLD_ENTRY']);
  if (entry) contentFor(spatialMap(entry.seed, entry.space));
  console.log(entry ? entry.label + ' ' + entry.binding : 'default');
  if (action === 'start') await start(env, entry);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
