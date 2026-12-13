import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from './combat-manifest.json' with { type: 'json' };

/** 只在构建、开发服务器和资源测试中读取本机动作。一次只接入一套完整且与提交匹配的资源。 */
export function readCombatPack(configured = process.env.RENRENMMO_COMBAT_DIR): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const directory = configured || fileURLToPath(new URL('../../local-assets/combat/', import.meta.url));
  if (directory === 'off' || (!configured && !existsSync(directory))) return files;
  if (!isAbsolute(directory)) throw new Error('RENRENMMO_COMBAT_DIR 请使用绝对路径或 off');
  for (const { file, bytes, sha256 } of manifest.assets) {
    if (!/^(staff|two-hand)\/human_(male|female)(_regular|_teen)?\.glb$/.test(file) || files.has(file))
      throw new Error('持械动作清单路径无效或重复 ' + file);
    const data = readFileSync(join(directory, file));
    if (data.length !== bytes || createHash('sha256').update(data).digest('hex') !== sha256)
      throw new Error('本机动作与当前版本清单不一致 ' + file);
    files.set(file, data);
  }
  if (files.size !== 12) throw new Error('持械动作清单应包含六种体型各两份动作');
  return files;
}
