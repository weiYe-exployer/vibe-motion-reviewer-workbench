/** 源码定位：唯一触碰 Remotion 内部 API 的浏览器侧模块（R3.4 / Q10）。
 *
 * 做法（已实测）：从选中 DOM 节点沿 React fiber 向上找最近的
 * `memoizedProps._remotionInternalStack`，交给 `Internals.parseOriginalSourceStack` 解析。
 *
 * 前提：dev 构建 + esbuild `jsxDev: true`（`bundle.ts` 已保证）。
 * 取不到 → `null`，绝不抛错（R3-PICK-14）。
 */

import {Internals} from 'remotion';
import type {SourceLocation} from '../shared/types.ts';

type FiberLike = {
  memoizedProps?: Record<string, unknown> | null;
  return?: FiberLike | null;
};

export function sourceLocationOf(node: Element): SourceLocation | null {
  try {
    const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'));
    if (!key) return null;
    let fiber = (node as unknown as Record<string, FiberLike | undefined>)[key] ?? null;

    while (fiber) {
      const stack = fiber.memoizedProps?._remotionInternalStack;
      if (typeof stack === 'string' && stack.length > 0) {
        const parsed = parseStack(stack);
        if (parsed) return parsed;
      }
      fiber = fiber.return ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function parseStack(stack: string): SourceLocation | null {
  try {
    const parsed = (
      Internals as unknown as {
        parseOriginalSourceStack?: (s: string) => {
          fileName?: string;
          file?: string;
          line?: number;
          column?: number;
        } | null;
      }
    ).parseOriginalSourceStack?.(stack);
    if (!parsed) return null;
    const file = parsed.fileName ?? parsed.file;
    if (typeof file !== 'string' || file.length === 0) return null;
    return {
      file: normalizeFile(file),
      line: typeof parsed.line === 'number' ? parsed.line : 0,
      column: typeof parsed.column === 'number' ? parsed.column : 0,
    };
  } catch {
    return null;
  }
}

/** 去掉前导 `./`，保留相对项目根的路径，便于 Agent 直接打开。 */
function normalizeFile(file: string): string {
  return file.replace(/^\.\//, '');
}
