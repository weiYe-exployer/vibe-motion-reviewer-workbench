/** 测试夹具与临时目录的可靠来源。
 *
 * 约束（总指挥审计）：
 * - **不依赖仓库外的固定目录**：夹具源码放在 `test/fixtures/`，运行时复制到临时目录。
 * - 临时根目录用 `os.homedir()` 推导（`<home>/tmp`），**不**回退到 `/tmp`；
 *   取不到 home 时直接报错，避免把写入落到系统共享临时区。
 * - 每次运行都用唯一命名目录（`mkdtemp`），不共享、不预清理固定路径，避免误删。
 * - 进程退出时只清理本进程创建的目录；`VIBE_TEST_KEEP_TMP=1` 可保留以便排查。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES_SRC = path.resolve(HERE, '../fixtures');

/** `<home>/tmp`；home 无法确定时抛错（不回退 /tmp）。 */
export function userHome(): string {
  const home = os.homedir();
  if (!home || !path.isAbsolute(home)) {
    throw new Error(
      `无法确定用户主目录（os.homedir() 返回 ${JSON.stringify(home)}）；` +
        '测试拒绝回退到 /tmp，请设置有效的 HOME。',
    );
  }
  return home;
}

export function tempRoot(): string {
  const dir = path.join(userHome(), 'tmp');
  fs.mkdirSync(dir, {recursive: true});
  return dir;
}

const created: string[] = [];

function track(dir: string): string {
  created.push(dir);
  return dir;
}

if (!process.env.VIBE_TEST_KEEP_TMP) {
  process.on('exit', () => {
    for (const dir of created) {
      try {
        fs.rmSync(dir, {recursive: true, force: true});
      } catch {
        // 清理失败不影响测试结论
      }
    }
  });
}

/** 在 `<home>/tmp` 下创建唯一目录（前缀便于识别来源）。 */
export function uniqueDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(tempRoot(), `${prefix}-`));
  return track(dir);
}

/** 把 `test/fixtures/<name>` 复制到一个唯一临时目录并返回其路径。 */
export function prepareFixture(name: string): string {
  const src = path.join(FIXTURES_SRC, name);
  if (!fs.existsSync(src)) {
    throw new Error(`夹具源不存在：${src}`);
  }
  const dir = uniqueDir(`vr-${name}`);
  fs.cpSync(src, dir, {recursive: true});
  return dir;
}

/** 进程内缓存的夹具副本（同一测试文件多次调用复用同一份）。 */
const cache = new Map<string, string>();

export function fixtureCopy(name: string): string {
  const existing = cache.get(name);
  if (existing) return existing;
  const dir = prepareFixture(name);
  cache.set(name, dir);
  return dir;
}
