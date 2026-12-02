/** R9-ASPECT-03 文本词间隙容差缩放校正单测（A-U09…A-U10）。
 *
 * 目标：`src/ui/fingerprint.ts` 导出 `wordGapPadPx(fontSizePx, scale)`。
 * 基线（v0.2.0）未导出该函数，本文件按预期红（`wordGapPadPx is not a function`）。
 * 契约来源：[实现设计 §3.5](../../doc/ui-nav-and-aspect-design.md)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {wordGapPadPx} from '../../src/ui/fingerprint.ts';

test('A-U09 wordGapPadPx：0.35 × 字号 × 缩放比（线性校正）', () => {
  assert.ok(Math.abs(wordGapPadPx(48, 0.5) - 8.4) < 1e-9);
  assert.ok(Math.abs(wordGapPadPx(48, 1) - 16.8) < 1e-9);
  assert.ok(Math.abs(wordGapPadPx(48, 2) - 33.6) < 1e-9);
  // 同一逻辑字号在低缩放下容差更小（视觉宽度一致）
  assert.ok(wordGapPadPx(48, 0.7) < wordGapPadPx(48, 1.4));
});

test('A-U10 wordGapPadPx：零/负/非有限缩放或字号一律返回 0，不产生 -0/NaN', () => {
  for (const pad of [
    wordGapPadPx(48, 0),
    wordGapPadPx(48, -1),
    wordGapPadPx(48, NaN),
    wordGapPadPx(48, Infinity),
    wordGapPadPx(0, 1),
    wordGapPadPx(NaN, 1),
    wordGapPadPx(-10, 1),
  ]) {
    assert.equal(pad, 0);
    assert.ok(!Object.is(pad, -0), '不得返回 -0');
  }
});
