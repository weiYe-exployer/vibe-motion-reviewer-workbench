/** 文件锁：服务实例租约 + 每次写入互斥（补充 2 §6.3）。
 *
 * 规则（审计约束）：
 * - **仍存活的持有者不能仅凭锁龄被替换**。只有当持有者进程确实不存在时才接管；
 *   年龄只用于「提示/诊断」，不作为接管依据。
 * - 释放时校验 nonce，避免误删他人重新获取的锁。
 * - 锁文件放在目标目录内（同挂载点），不跨文件系统。
 */

import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';

export type LockInfo = {
  pid: number;
  host: string;
  nonce: string;
  at: number;
  purpose: string;
};

export class LockBusyError extends Error {
  readonly holder: LockInfo | null;
  constructor(message: string, holder: LockInfo | null) {
    super(message);
    this.name = 'LockBusyError';
    this.holder = holder;
  }
}

export type AcquireOptions = {
  purpose: string;
  /** 有界重试总时长，缺省 5000ms。 */
  timeoutMs?: number;
  /** 仅用于诊断与日志，不触发接管。 */
  staleHintMs?: number;
};

export type HeldLock = {
  path: string;
  info: LockInfo;
  release: () => void;
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function readLockInfo(lockPath: string): LockInfo | null {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LockInfo>;
    if (typeof parsed.pid !== 'number' || typeof parsed.nonce !== 'string') return null;
    return {
      pid: parsed.pid,
      host: typeof parsed.host === 'string' ? parsed.host : '',
      nonce: parsed.nonce,
      at: typeof parsed.at === 'number' ? parsed.at : 0,
      purpose: typeof parsed.purpose === 'string' ? parsed.purpose : '',
    };
  } catch {
    return null;
  }
}

/** 进程是否存活：ESRCH=不存在，EPERM=存在但无权限（视为存活）。 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

/**
 * 获取锁。EEXIST 时：持有者进程已死 → 接管；否则等待重试，超时抛 `LockBusyError`。
 */
export async function acquireLock(
  lockPath: string,
  options: AcquireOptions,
): Promise<HeldLock> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const deadline = Date.now() + timeoutMs;
  const info: LockInfo = {
    pid: process.pid,
    host: os.hostname(),
    nonce: crypto.randomBytes(8).toString('hex'),
    at: Date.now(),
    purpose: options.purpose,
  };

  let attempt = 0;
  for (;;) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeSync(fd, JSON.stringify(info));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return {
        path: lockPath,
        info,
        release: () => releaseLock(lockPath, info.nonce),
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw err;

      const holder = readLockInfo(lockPath);
      if (holder && holder.host === os.hostname() && !isProcessAlive(holder.pid)) {
        // 持有者已死：接管。删除前再读一次，避免误删刚被别人换上的新锁。
        const again = readLockInfo(lockPath);
        if (again && again.nonce === holder.nonce) {
          try {
            fs.unlinkSync(lockPath);
          } catch {
            // 竞争失败就继续重试
          }
          continue;
        }
        continue;
      }

      if (Date.now() >= deadline) {
        throw new LockBusyError(
          `锁被占用（${lockPath}）；持有者 pid=${holder?.pid ?? '未知'}${
            holder ? `，purpose=${holder.purpose}` : ''
          }。仍存活的持有者不会因锁龄被替换，请确认是否已有实例在运行。`,
          holder,
        );
      }
      attempt += 1;
      await sleep(Math.min(25 * 2 ** Math.min(attempt, 5), 500));
    }
  }
}

/** 仅在 nonce 仍属于自己时删除。 */
export function releaseLock(lockPath: string, nonce: string): void {
  const current = readLockInfo(lockPath);
  if (!current || current.nonce !== nonce) return;
  try {
    fs.unlinkSync(lockPath);
  } catch {
    // 已被他人接管或已删除
  }
}
