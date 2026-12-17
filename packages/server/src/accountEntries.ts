/**
 * 同一账号的读取、补领和入场必须连续完成。排到当前请求时才判断在线状态，
 * 在线角色直接换连接，不能把等待数据库期间过期的背包带回世界。
 */
export class AccountEntries<Player> {
  private readonly pending = new Map<number, Promise<void>>();

  constructor(private readonly online: ReadonlyMap<number, Player>) {}

  async run(accountId: number, resume: (player: Player) => void, enterOffline: () => Promise<void>): Promise<void> {
    const enter = () => {
      const current = this.online.get(accountId);
      if (current !== undefined) return resume(current);
      return enterOffline();
    };
    const previous = this.pending.get(accountId) ?? Promise.resolve();
    // 前一个连接失败只影响自己的请求，后续连接重新检查在线状态。
    const task = previous.then(enter, enter);
    this.pending.set(accountId, task);
    try {
      await task;
    } finally {
      if (this.pending.get(accountId) === task) this.pending.delete(accountId);
    }
  }
}
