// 首次切换涉及地图、职业或永久属性的存档格式时调用。读取发布配置，不加载工作区的 .env。
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const [, , envFile, directory, previous] = process.argv;
const config = parseEnv(readFileSync(envFile, 'utf8'));
const dump = join(directory, 'world.dump');
const url = URL.parse(config.DATABASE_URL);
if (!url || !['postgresql:', 'postgres:'].includes(url.protocol)) throw new Error('数据库连接配置无效');
// 密码不进入命令行、文件名或发布日志。
const password = url.searchParams.get('password') ?? decodeURIComponent(url.password);
url.password = '';
url.searchParams.delete('password');
// libpq 的连接串使用 %20 表示空格，不能让 URLSearchParams 把 options 中的空格写成加号。
url.search = url.searchParams.toString().replaceAll('+', '%20');
const result = spawnSync('pg_dump', ['--no-password', '--format=custom', '--file', dump, '--dbname', url.href], {
  env: { ...process.env, PGPASSWORD: password }, stdio: ['ignore', 'ignore', 'inherit'],
});
if (result.status !== 0) throw new Error('pg_dump 导出失败，请检查数据库连接、权限和客户端版本');
if (spawnSync('pg_restore', ['--list', dump], { stdio: ['ignore', 'ignore', 'inherit'] }).status !== 0) {
  throw new Error('pg_restore 无法读取备份目录');
}
writeFileSync(join(directory, 'world.json'), JSON.stringify({
  mapSeed: Number(config.MAP_SEED) || 20261127, previous, savedAt: new Date().toISOString(),
}, null, 2) + '\n');
