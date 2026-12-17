import { describe, expect, it, vi } from 'vitest';
import { AccountEntries } from '../src/accountEntries';

function pause() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

describe('同一账号进场', () => {
  it('升级钢镐后重连使用在线实体，不在异步查询矿脉期间缓存旧背包', async () => {
    const player = { pickaxe: 'steel', ingots: 0 };
    const online = new Map([[7, player]]);
    const entries = new AccountEntries(online);
    const readOldSave = vi.fn(async () => { online.set(7, { pickaxe: 'bronze', ingots: 6 }); });
    const resume = vi.fn();
    await entries.run(7, resume, readOldSave);
    expect(resume).toHaveBeenCalledWith(player);
    expect(online.get(7)).toBe(player);
    expect(readOldSave).not.toHaveBeenCalled();
  });

  it('同账号建角、读矿脉和补领完成前不重复读档，不同账号可独立入场', async () => {
    const online = new Map<number, string>();
    const entries = new AccountEntries(online);
    const mines = pause(), resume = vi.fn(), readAgain = vi.fn(async () => {});
    const first = entries.run(1, resume, async () => {
      await mines.wait;
      online.set(1, '已补领');
    });
    const second = entries.run(1, resume, readAgain);
    await entries.run(2, resume, async () => { online.set(2, '已登录'); });
    expect(online.get(2)).toBe('已登录');
    expect(resume).not.toHaveBeenCalled();
    expect(readAgain).not.toHaveBeenCalled();
    mines.release();
    await Promise.all([first, second]);
    expect(resume).toHaveBeenCalledExactlyOnceWith('已补领');
    expect(readAgain).not.toHaveBeenCalled();
  });

  it('离线或前一个请求失败时，后续请求重新读取当前存档', async () => {
    const online = new Map<number, string>();
    const entries = new AccountEntries(online);
    const resume = vi.fn(), log: string[] = [];
    const first = entries.run(3, resume, async () => { throw Error('查询失败'); });
    const second = entries.run(3, resume, async () => { log.push('重读'); });
    const third = entries.run(3, resume, async () => { log.push('再次读档'); });
    await expect(first).rejects.toThrow('查询失败');
    await Promise.all([second, third]);
    expect(log).toEqual(['重读', '再次读档']);
    expect(resume).not.toHaveBeenCalled();
    expect(entries['pending'].size).toBe(0);
  });
});
