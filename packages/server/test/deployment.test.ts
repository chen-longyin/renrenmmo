import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { renderLoginRelease } from '../../client/loginRelease';

const temporary: string[] = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });

function installation() {
  const root = mkdtempSync(join(tmpdir(), 'mmo-deploy-'));
  temporary.push(root);
  const repo = join(root, 'repo'), bin = join(root, 'bin'), state = join(root, 'state');
  const app = join(root, 'opt/renrenmmo'), oldApp = join(root, 'opt/renrengame');
  const envDir = join(root, 'etc/renrenmmo'), oldEnvDir = join(root, 'etc/renrengame');
  const units = join(root, 'etc/systemd/system');
  for (const dir of [bin, state, units, oldEnvDir, join(repo, 'deploy'), join(repo, 'packages/server')]) mkdirSync(dir, { recursive: true });
  const source = fileURLToPath(new URL('../../../deploy/', import.meta.url));
  const script = readFileSync(join(source, 'deploy.sh'), 'utf8')
    .replaceAll('/opt/renrenmmo', app).replaceAll('/opt/renrengame', oldApp)
    .replaceAll('/etc/renrenmmo', envDir).replaceAll('/etc/renrengame', oldEnvDir)
    .replaceAll('/etc/systemd/system', units);
  writeFileSync(join(repo, 'deploy/deploy.sh'), script);
  writeFileSync(join(repo, 'deploy/retain-client-assets.sh'), readFileSync(join(source, 'retain-client-assets.sh')));
  writeFileSync(join(repo, 'packages/server/.env'), 'DATABASE_URL=development\nREDIS_URL=development\n');
  writeFileSync(join(repo, '.gitignore'), '.env\n');
  const config = 'DATABASE_URL=production\nREDIS_URL=production\nHOST=::1\nPORT=5173\nMAP_SEED=20261127\n';
  writeFileSync(join(oldEnvDir, 'env'), config, { mode: 0o600 });
  const oldRelease = join(oldApp, 'releases/02');
  for (const name of ['01', '02']) {
    const assets = join(oldApp, 'releases', name, 'packages/client/dist/assets');
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, `game-${name}.js`), name);
  }
  symlinkSync(oldRelease, join(oldApp, 'current'));
  writeFileSync(join(state, 'active-renrengame'), '');
  writeFileSync(join(state, 'enabled-renrengame'), '');

  function command(name: string, body: string) {
    writeFileSync(join(bin, name), '#!/usr/bin/env bash\nset -eu\n' + body, { mode: 0o755 });
  }
  command('id', 'echo 0\n');
  command('sleep', ':\n');
  command('date', `if [ "$1" = '+%Y-%m-%d %H:%M' ]; then
  test "$TZ" = Asia/Shanghai
  echo '2026-12-03 08:30'
  exit
fi
n=$(cat "$DEPLOY_TEST_STATE/date" 2>/dev/null || echo 0)
n=$((n + 1)); echo "$n" > "$DEPLOY_TEST_STATE/date"
printf '20261203-0000%02d\\n' "$n"
`);
  command('ss', 'if [ -f "$DEPLOY_TEST_STATE/active-renrengame" ] || [ -f "$DEPLOY_TEST_STATE/active-renrenmmo" ]; then echo LISTEN; fi\n');
  command('journalctl', 'echo 模拟服务日志\n');
  command('systemctl', `action=$1; shift
if [ "\${1:-}" = '--quiet' ]; then shift; fi
service=\${1:-}
echo "$action $service" >> "$DEPLOY_TEST_STATE/events"
case "$action" in
  is-active) test -f "$DEPLOY_TEST_STATE/active-$service" ;;
  is-enabled) test -f "$DEPLOY_TEST_STATE/enabled-$service" ;;
  enable) touch "$DEPLOY_TEST_STATE/enabled-$service" ;;
  disable) rm -f "$DEPLOY_TEST_STATE/enabled-$service" ;;
  stop) rm -f "$DEPLOY_TEST_STATE/active-$service" ;;
  start|restart)
    if [ "$service" = renrenmmo ]; then
      test ! -f "$DEPLOY_TEST_STATE/active-renrengame"
      if [ "\${FAIL_START_ONCE:-0}" = 1 ] && [ ! -f "$DEPLOY_TEST_STATE/start-failed" ]; then
        touch "$DEPLOY_TEST_STATE/start-failed"; exit 1
      fi
    else
      test ! -f "$DEPLOY_TEST_STATE/active-renrenmmo"
    fi
    touch "$DEPLOY_TEST_STATE/active-$service" ;;
  daemon-reload) : ;;
  *) exit 2 ;;
esac
`);
  command('curl', `if [ "\${FAIL_HEALTH:-0}" = 1 ] && [ -f "$DEPLOY_TEST_STATE/active-renrenmmo" ]; then exit 1; fi
test -f "$DEPLOY_TEST_STATE/active-renrengame" || test -f "$DEPLOY_TEST_STATE/active-renrenmmo"
if [ -f "$DEPLOY_TEST_STATE/verified" ] && [ -n "\${TEST_STATS_AFTER_BACKUP:-}" ]; then
  if [ "$TEST_STATS_AFTER_BACKUP" = offline ]; then exit 1; fi
  echo "$TEST_STATS_AFTER_BACKUP"
  exit 0
fi
printenv TEST_STATS || echo '{"players":0}'
`);
  command('pnpm', `echo "pnpm $1" >> "$DEPLOY_TEST_STATE/events"
test -z "\${DATABASE_URL:-}"; test -z "\${REDIS_URL:-}"
test -z "\${RENRENMMO_ALLOW_SAME_VERSION:-}"
if [ "$1" = build ]; then
  test "\${FAIL_BUILD:-0}" != 1
  mkdir -p packages/client/dist/assets
  echo "\${TEST_ENTRY:-新版}" > packages/client/dist/index.html
  echo 新版 > packages/client/dist/assets/game-new.js
fi
`);

  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=部署测试', '-c', 'user.email=deployment@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, stdio: 'pipe' });
  git('init', '-q'); git('add', '.'); git('commit', '-qm', '部署测试夹具');
  const run = (extra: Record<string, string> = {}, ref = 'HEAD') => spawnSync('bash', [join(repo, 'deploy/deploy.sh'), ref], {
    cwd: repo, encoding: 'utf8', timeout: 10_000,
    env: { ...process.env, PATH: bin + ':' + process.env.PATH, DEPLOY_TEST_STATE: state, RENRENMMO_ALLOW_SAME_VERSION: '', ...extra },
  });
  const active = (service: string) => existsSync(join(state, 'active-' + service));
  const enabled = (service: string) => existsSync(join(state, 'enabled-' + service));
  const events = () => readFileSync(join(state, 'events'), 'utf8');
  const addCompactMigration = (version = '027') => {
    const dir = join(repo, 'packages/server/migrations');
    mkdirSync(dir);
    writeFileSync(join(dir, '026_river_valley.sql'), '');
    writeFileSync(join(dir, '027_compact_valley.sql'), '');
    if (version >= '028') writeFileSync(join(dir, '028_professions.sql'), '');
    if (version >= '029') writeFileSync(join(dir, '029_ranger_weapons.sql'), '');
    if (version >= '033') writeFileSync(join(dir, '033_character_attributes.sql'), '');
    if (version >= '034') writeFileSync(join(dir, '034_mining.sql'), '');
    if (version >= '035') writeFileSync(join(dir, '035_iron_isle.sql'), '');
    writeFileSync(join(repo, 'deploy/backup-world.mjs'), readFileSync(join(source, 'backup-world.mjs')));
    git('add', '.'); git('commit', '-qm', '模拟河谷缩图升级');
    const previous = join(app, 'current/packages/server/migrations');
    mkdirSync(previous, { recursive: true });
    writeFileSync(join(previous, '026_river_valley.sql'), '');
    if (version >= '029') {
      writeFileSync(join(previous, '027_compact_valley.sql'), '');
      writeFileSync(join(previous, '028_professions.sql'), '');
    }
    if (version >= '033') writeFileSync(join(previous, '029_ranger_weapons.sql'), '');
    if (version >= '034') writeFileSync(join(previous, '033_character_attributes.sql'), '');
    if (version >= '035') writeFileSync(join(previous, '034_mining.sql'), '');
    writeFileSync(join(envDir, 'env'), config.replace('DATABASE_URL=production', 'DATABASE_URL=postgres://test:private@localhost/world?options=-c%20search_path%3Ddev'));
    command('pg_dump', `test "$PGPASSWORD" = private && [[ "$*" != *private* && "$*" == *-c%20search_path* ]] || exit 1
test "\${FAIL_DUMP:-0}" != 1
while [ "$1" != --file ]; do shift; done
echo 存档 > "$2"
echo backup >> "$DEPLOY_TEST_STATE/events"
`);
    command('pg_restore', `test "$1" = --list
test -s "$2"
touch "$DEPLOY_TEST_STATE/verified"
`);
  };
  const addManaMigration = () => {
    const dir = join(repo, 'packages/server/migrations');
    mkdirSync(dir);
    for (const name of ['019_mage_class.sql', '023_expand_world.sql', '025_fractional_mana.sql']) writeFileSync(join(dir, name), '');
    git('add', '.'); git('commit', '-qm', '模拟小数法力升级');
    const previous = join(app, 'current/packages/server/migrations');
    mkdirSync(previous, { recursive: true });
    writeFileSync(join(previous, '019_mage_class.sql'), '');
    writeFileSync(join(previous, '023_expand_world.sql'), '');
  };
  return { repo, git, run, active, enabled, events, app, oldApp, envDir, oldEnvDir, units, config, oldRelease, addManaMigration, addCompactMigration };
}

it('登录页只在待发布时写入切换时的北京时间，重发已有记录的版本保留原时间', () => {
  const f = installation();
  const entry = join(f.app, 'current/packages/client/dist/index.html');
  const template = readFileSync(new URL('../../client/index.html', import.meta.url), 'utf8');
  const deploy = (status: string) => {
    const html = renderLoginRelease(template, [
      '## v1.0.0', status, '> - 营火',
      '## v0.9.0', '2026 年 12 月 1 日 09:10 上线', '> - 林场',
      '## v0.8.0', '2026 年 11 月 30 日 12:30 上线', '> - 采集',
    ].join('\n'));
    expect(f.run({ TEST_ENTRY: html }).status).toBe(0);
    const page = readFileSync(entry, 'utf8');
    expect(page).not.toContain('data-release-pending');
    const times = [...page.matchAll(/北京时间 <time datetime="([^"]+)">([^<]+)<\/time>/g)];
    expect(times.slice(1).map(time => time[2])).toEqual(['2026-12-01 09:10', '2026-11-30 12:30']);
    return times[0][0];
  };
  expect(deploy('待发布')).toBe('北京时间 <time datetime="2026-12-03T08:30:00+08:00">2026-12-03 08:30</time>');
  expect(deploy('2026 年 12 月 2 日 21:35 上线')).toContain('2026-12-02 21:35');
});

it('发布新玩法要递增小版本号，重发、仅补说明和回退保留版本号', () => {
  const f = installation();
  const shared = join(f.repo, 'packages/shared/src');
  mkdirSync(shared, { recursive: true });
  const setVersion = (version: string) =>
    writeFileSync(join(shared, 'constants.ts'), "export const GAME_VERSION = '" + version + "';\n");
  const commit = (title: string) => {
    f.git('add', '.');
    f.git('commit', '-qm', title);
  };
  setVersion('1.9.0');
  commit('发布原版本');
  expect(f.run().status).toBe(0);
  expect(f.run().status).toBe(0);
  writeFileSync(join(f.repo, 'README.md'), '补记上线时间');
  commit('仅更新文档');
  expect(f.run().status).toBe(0);
  const before = realpathSync(join(f.app, 'current'));
  writeFileSync(join(shared, 'military.ts'), 'export const level = 15;');
  commit('增加军衔');
  expect(f.run().stderr).toContain('递增游戏小版本号');
  expect(realpathSync(join(f.app, 'current'))).toBe(before);
  expect(f.active('renrenmmo')).toBe(true);
  setVersion('1.10.0');
  commit('递增小版本号');
  expect(f.run().status).toBe(0);
  expect(f.run({}, 'HEAD~2').status).toBe(0);
});

it('显式同版本发布只接受完整相同的版本号，并继续运行部署检查', () => {
  const f = installation();
  const shared = join(f.repo, 'packages/shared/src');
  mkdirSync(shared, { recursive: true });
  const setVersion = (version: string) =>
    writeFileSync(join(shared, 'constants.ts'), "export const GAME_VERSION = '" + version + "';\n");
  const commit = (title: string) => {
    f.git('add', '.');
    f.git('commit', '-qm', title);
  };
  setVersion('1.9.0');
  commit('发布原版本');
  expect(f.run().status).toBe(0);
  const previous = realpathSync(join(f.app, 'current'));
  writeFileSync(join(shared, 'military.ts'), 'export const level = 15;');
  commit('更新同版本内容');
  expect(f.run().stderr).toContain('递增游戏小版本号');
  expect(f.run({ RENRENMMO_ALLOW_SAME_VERSION: 'true' }).stderr).toContain('递增游戏小版本号');
  expect(realpathSync(join(f.app, 'current'))).toBe(previous);
  const allowed = f.run({ RENRENMMO_ALLOW_SAME_VERSION: '1' });
  expect(allowed.status, allowed.stdout + allowed.stderr).toBe(0);
  expect(allowed.stdout).toContain('已确认同版本发布 1.9.0');
  const current = realpathSync(join(f.app, 'current'));
  expect(current).not.toBe(previous);
  expect(f.events().match(/pnpm typecheck/g)).toHaveLength(2);
  expect(f.events().match(/pnpm test/g)).toHaveLength(2);
  expect(f.events().match(/pnpm build/g)).toHaveLength(2);
  setVersion('1.9.1');
  commit('尝试修改修订号');
  expect(f.run({ RENRENMMO_ALLOW_SAME_VERSION: '1' }).stderr).toContain('递增游戏小版本号');
  expect(realpathSync(join(f.app, 'current'))).toBe(current);
});

it('更名复用线上配置，验证构建后交接端口，并保留跨目录的旧资源', () => {
  const f = installation(), result = f.run();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(f.active('renrenmmo')).toBe(true);
  expect(f.enabled('renrenmmo')).toBe(true);
  expect(f.active('renrengame')).toBe(false);
  expect(f.enabled('renrengame')).toBe(false);
  expect(readFileSync(join(f.envDir, 'env'), 'utf8')).toBe(f.config);
  expect(statSync(join(f.envDir, 'env')).mode & 0o777).toBe(0o600);
  expect(realpathSync(join(f.oldApp, 'current'))).toBe(f.oldRelease);
  const unit = readFileSync(join(f.units, 'renrenmmo.service'), 'utf8');
  expect(unit).toContain('WorkingDirectory=' + f.app + '/current/packages/server');
  expect(unit).toContain('EnvironmentFile=' + f.envDir + '/env');
  for (const name of ['game-01.js', 'game-02.js', 'game-new.js']) expect(existsSync(join(f.app, 'current/packages/client/dist/assets', name))).toBe(true);
  const events = f.events();
  expect(events.indexOf('pnpm build')).toBeLessThan(events.indexOf('stop renrengame'));
  expect(events.indexOf('stop renrengame')).toBeLessThan(events.indexOf('restart renrenmmo'));
  expect(events.indexOf('restart renrenmmo')).toBeLessThan(events.indexOf('disable renrengame'));
});

it('准备失败保持旧服务在线，不读取开发配置或切换链接', () => {
  const f = installation(), result = f.run({ FAIL_BUILD: '1' });
  expect(result.status).not.toBe(0);
  expect(f.active('renrengame')).toBe(true);
  expect(f.enabled('renrengame')).toBe(true);
  expect(f.events()).not.toContain('stop renrengame');
  expect(existsSync(join(f.app, 'current'))).toBe(false);
});

it.each(['FAIL_START_ONCE', 'FAIL_HEALTH'])('%s 时停止新服务并恢复旧服务及开机启动', failure => {
  const f = installation(), result = f.run({ [failure]: '1' });
  expect(result.status).not.toBe(0);
  expect(f.active('renrengame')).toBe(true);
  expect(f.enabled('renrengame')).toBe(true);
  expect(f.active('renrenmmo')).toBe(false);
  expect(f.enabled('renrenmmo')).toBe(false);
  expect(existsSync(join(f.app, 'current'))).toBe(false);
  expect(readFileSync(join(f.oldEnvDir, 'env'), 'utf8')).toBe(f.config);
  expect(result.stdout).toContain('旧服务已恢复');
});

it('新旧配置冲突时不覆盖配置，也不停止线上服务', () => {
  const f = installation();
  mkdirSync(f.envDir, { recursive: true });
  writeFileSync(join(f.envDir, 'env'), '不同的配置');
  const result = f.run();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('新旧线上配置不一致');
  expect(readFileSync(join(f.envDir, 'env'), 'utf8')).toBe('不同的配置');
  expect(f.active('renrengame')).toBe(true);
  expect(f.events()).not.toContain('stop renrengame');
});

it('旧线上配置缺失时拒绝以开发配置代替', () => {
  const f = installation();
  rmSync(join(f.oldEnvDir, 'env'));
  const result = f.run();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('不能使用开发配置代替');
  expect(existsSync(join(f.envDir, 'env'))).toBe(false);
  expect(f.active('renrengame')).toBe(true);
  expect(f.events()).not.toContain('stop renrengame');
});

it('完成更名后的普通部署启动失败仍回到上一个新名称版本', () => {
  const f = installation();
  expect(f.run().status).toBe(0);
  const previous = realpathSync(join(f.app, 'current'));
  const result = f.run({ FAIL_START_ONCE: '1' });
  expect(result.status).not.toBe(0);
  expect(realpathSync(join(f.app, 'current'))).toBe(previous);
  expect(f.active('renrenmmo')).toBe(true);
  expect(f.active('renrengame')).toBe(false);
  expect(result.stdout).toContain('上一个版本已经恢复运行');
});

it('小数法力首次升级遇到积压时保留旧进程，切换后失败不启动旧写入器', () => {
  const f = installation();
  expect(f.run().status).toBe(0);
  const previous = realpathSync(join(f.app, 'current'));
  f.addManaMigration();
  for (const [unsavedCharacters, pendingPvpTransfers] of [[4, 0], [0, 1]]) {
    const result = f.run({ TEST_STATS: JSON.stringify({ unsavedCharacters, pendingPvpTransfers }) });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('未确认的存档');
    expect(realpathSync(join(f.app, 'current'))).toBe(previous);
    expect(f.active('renrenmmo')).toBe(true);
    expect(f.events().match(/restart renrenmmo/g)).toHaveLength(1);
  }
  const result = f.run({ TEST_STATS: '{"unsavedCharacters":0,"pendingPvpTransfers":0}', FAIL_START_ONCE: '1' });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toContain('小数法力迁移，不能自动回退');
  expect(realpathSync(join(f.app, 'current'))).not.toBe(previous);
  expect(f.events().match(/restart renrenmmo/g)).toHaveLength(2);
});

it.each([
  '{"unsavedCharacters":1,"pendingPvpTransfers":0}',
  '{"unsavedCharacters":0,"pendingPvpTransfers":1}',
  'offline',
])('缩图备份验证完毕后复查旧服，遇到 %s 时不切换链接或重启', after => {
  const f = installation();
  expect(f.run().status).toBe(0);
  const previous = realpathSync(join(f.app, 'current'));
  f.addCompactMigration();
  const result = f.run({ TEST_STATS: '{"unsavedCharacters":0,"pendingPvpTransfers":0}', TEST_STATS_AFTER_BACKUP: after });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('未确认的存档');
  expect(f.events()).toContain('backup');
  expect(realpathSync(join(f.app, 'current'))).toBe(previous);
  expect(f.active('renrenmmo')).toBe(true);
  expect(f.events().match(/restart renrenmmo/g)).toHaveLength(1);
});

it('首次缩图校验积压、备份和种子，失败不丢旧存档，切换之后不启用旧坐标版本', () => {
  const f = installation();
  expect(f.run().status).toBe(0);
  const previous = realpathSync(join(f.app, 'current'));
  f.addCompactMigration();
  const stats = { TEST_STATS: '{"unsavedCharacters":0,"pendingPvpTransfers":0}' };
  expect(f.run({ TEST_STATS: '{"unsavedCharacters":1,"pendingPvpTransfers":0}' }).stderr).toContain('未确认的存档');
  expect(f.run({ ...stats, FAIL_DUMP: '1' }).stderr).toContain('备份失败');
  expect(realpathSync(join(f.app, 'current'))).toBe(previous);
  expect(f.active('renrenmmo')).toBe(true);
  const result = f.run({ ...stats, FAIL_START_ONCE: '1' });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toContain('河谷缩图坐标迁移，不能自动回退');
  const dir = result.stdout.match(/已备份到 (.+)。/)![1];
  expect(JSON.parse(readFileSync(join(dir, 'world.json'), 'utf8'))).toMatchObject({ mapSeed: 20261127, previous });
  expect(statSync(join(dir, 'world.dump')).mode & 0o777).toBe(0o600);
  expect(f.run({ FAIL_DUMP: '1' }).status).toBe(0);
  expect(f.events().match(/backup/g)).toHaveLength(1);
});

it.each([['028', '四职业存档'], ['029', '游侠武器'], ['033', '永久属性'], ['034', '矿镐与武器宝石'], ['035', '铁心洲与河谷坐标']])('首次升级 %s 前验证备份，切换失败后不自动退回不兼容的旧服', (version, name) => {
  const f = installation();
  expect(f.run().status).toBe(0);
  const previous = realpathSync(join(f.app, 'current'));
  f.addCompactMigration(version);
  const stats = { TEST_STATS: '{"unsavedCharacters":0,"pendingPvpTransfers":0}' };
  expect(f.run({ ...stats, FAIL_DUMP: '1' }).stderr).toContain('备份失败');
  expect(realpathSync(join(f.app, 'current'))).toBe(previous);
  const result = f.run({ ...stats, FAIL_START_ONCE: '1' });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toContain(name + '迁移，不能自动回退');
  expect(result.stdout).toContain('before-' + version + '-');
  expect(realpathSync(join(f.app, 'current'))).not.toBe(previous);
});

it('永久属性升级后可重发，拒绝回退到会截断生命与法力的版本', () => {
  const f = installation();
  expect(f.run().status).toBe(0);
  f.addCompactMigration('033');
  expect(f.run({ TEST_STATS: '{"unsavedCharacters":0,"pendingPvpTransfers":0}' }).status).toBe(0);
  expect(f.run({ FAIL_DUMP: '1' }).status).toBe(0);
  expect(f.events().match(/backup/g)).toHaveLength(1);
  const current = realpathSync(join(f.app, 'current'));
  const old = f.run({}, 'HEAD~1');
  expect(old.status).not.toBe(0);
  expect(old.stderr).toContain('永久属性');
  expect(realpathSync(join(f.app, 'current'))).toBe(current);
});
