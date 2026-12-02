/** 冒烟：确认被测模块可直接被 node --test 导入（无 DOM / React 依赖）。 */
import test from 'node:test';
import assert from 'node:assert/strict';

test('P1 模块不依赖 DOM 全局（在无 window 的 node 下可导入并调用）', async () => {
  assert.equal(typeof (globalThis as any).window, 'undefined');
  const geometry = await import('../../src/shared/geometry.ts');
  const frame = await import('../../src/shared/frame-anchor.ts');
  const md = await import('../../src/shared/feedback-md.ts');
  const validate = await import('../../src/shared/validate.ts');
  const pathSafety = await import('../../src/shared/path-safety.ts');
  assert.equal(typeof geometry.viewportToComposition, 'function');
  assert.equal(typeof frame.deriveAnchor, 'function');
  assert.equal(typeof md.renderFeedbackMd, 'function');
  assert.equal(typeof validate.validateNote, 'function');
  assert.equal(typeof pathSafety.resolveSafePath, 'function');
});
