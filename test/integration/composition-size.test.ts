/** R9-ASPECT-02 服务端尺寸校验（集成，A-I01…A-I06）。
 *
 * 基线 `parseCompositions` 只校验 `typeof === 'number'`，`0`/负数/非整数
 * 全部放行；本文件在未实现时按预期红（期望 400，实际 200）。
 * 契约来源：[实现设计 §3.1 服务端边界 / §3.3 / §5.4](../../doc/ui-nav-and-aspect-design.md)，
 * 文案按 §10.1 冻结：`合成尺寸非法：<id>（必须为正的整数有限数）`。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {startTestServer, api, json, MINI, type TestServer} from './helpers.ts';

type Comp = {
  id: string;
  width: unknown;
  height: unknown;
  fps: number;
  durationInFrames: number;
  folderName: string | null;
};

const comp = (overrides: Partial<Comp> = {}): Comp => ({
  id: 'Test-Comp',
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 90,
  folderName: null,
  ...overrides,
});

/** 当前已注册的合成列表（用于断言「不污染已注册状态」）。 */
async function registered(s: TestServer): Promise<any[]> {
  return json(await api(s, 'GET', '/api/meta')).compositions;
}

// ---------------------------------------------------------------- A-I01 0 宽

test('A-I01 PUT /api/compositions 含 0 宽 → 400 且文案含合成 id 与冻结口径', async () => {
  const s = await startTestServer('size-zero');
  try {
    const r = await api(s, 'PUT', '/api/compositions', [comp({id: 'Zero-W', width: 0})]);
    assert.equal(r.status, 400, `期望 400，实际 ${r.status}：${r.body}`);
    const body = json(r);
    assert.match(String(body.error), /合成尺寸非法/);
    assert.match(String(body.error), /Zero-W/);
    assert.match(String(body.error), /必须为正的整数有限数/);
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- A-I02 负数 / 非有限数

test('A-I02 PUT /api/compositions 负尺寸与非有限数 → 400，不写入', async () => {
  const s = await startTestServer('size-negative');
  try {
    const neg = await api(s, 'PUT', '/api/compositions', [comp({id: 'Neg-H', height: -1})]);
    assert.equal(neg.status, 400);
    assert.match(String(json(neg).error), /合成尺寸非法/);

    // JSON 无法表达 NaN/Infinity：用 null / 字符串覆盖「非 number」路径
    for (const width of [null, 'NaN', 'Infinity']) {
      const r = await api(s, 'PUT', '/api/compositions', [comp({id: 'NonFinite', width})]);
      assert.equal(r.status, 400, `width=${JSON.stringify(width)} 期望 400，实际 ${r.status}`);
      assert.match(String(json(r).error), /合成尺寸非法/);
    }
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- A-I03 整批拒绝

test('A-I03 合法 + 非法混合 → 整批 400，已注册状态不变（无部分写入）', async () => {
  const s = await startTestServer('size-partial');
  try {
    // 先注册一批合法合成
    const okPut = await api(s, 'PUT', '/api/compositions', [MINI]);
    assert.equal(okPut.status, 200);
    const before = await registered(s);

    const mixed = await api(s, 'PUT', '/api/compositions', [
      comp({id: 'Good-16x9', width: 1920, height: 1080}),
      comp({id: 'Bad-0x0', width: 0, height: 0}),
    ]);
    assert.equal(mixed.status, 400, `期望 400，实际 ${mixed.status}：${mixed.body}`);

    const after = await registered(s);
    assert.deepEqual(
      after.map((c) => c.id),
      before.map((c) => c.id),
      '整批拒绝不得产生部分写入',
    );
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- A-I04 合法画幅不误伤

test('A-I04 全部合法（16:9 / 9:16 / 21:9）→ 200，响应不再含 timeline 键', async () => {
  const s = await startTestServer('size-ok');
  try {
    const r = await api(s, 'PUT', '/api/compositions', [
      comp({id: 'A-16x9', width: 1920, height: 1080}),
      comp({id: 'B-9x16', width: 1080, height: 1920}),
      comp({id: 'C-21x9', width: 2560, height: 1080}),
    ]);
    assert.equal(r.status, 200, `期望 200，实际 ${r.status}：${r.body}`);
    const body = json(r);
    assert.equal('timelines' in body, false, 'PUT 响应不应再回显 timelines');
    assert.equal('timelineSource' in body, false, 'PUT 响应不应再回显 timelineSource');
    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.equal(meta.compositions.length, 3);
  } finally {
    s.close();
  }
});

test('A-I04b 非整数尺寸 1920.5 → 400', async () => {
  const s = await startTestServer('size-fraction');
  try {
    const r = await api(s, 'PUT', '/api/compositions', [
      comp({id: 'Frac-W', width: 1920.5, height: 1080}),
    ]);
    assert.equal(r.status, 400, `期望 400，实际 ${r.status}：${r.body}`);
    assert.match(String(json(r).error), /合成尺寸非法/);
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- A-I05/A-I06 默认挑选

test('A-I05 defaultCompositionId：非 Scene- 优先，-16x9 仅次序提示', async () => {
  const s = await startTestServer('default-pick');
  try {
    const put = await api(s, 'PUT', '/api/compositions', [
      comp({id: 'Scene-X', width: 1920, height: 1080}),
      comp({id: 'Main-9x16', width: 1080, height: 1920}),
    ]);
    assert.equal(put.status, 200);
    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.equal(meta.defaultCompositionId, 'Main-9x16');
  } finally {
    s.close();
  }
});

test('A-I06 defaultCompositionId：仅有 3:4 合成时仍选中它（不再要求 16:9）', async () => {
  const s = await startTestServer('default-portrait');
  try {
    const put = await api(s, 'PUT', '/api/compositions', [
      comp({id: 'Only-3x4', width: 720, height: 960}),
    ]);
    assert.equal(put.status, 200);
    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.equal(meta.defaultCompositionId, 'Only-3x4');
  } finally {
    s.close();
  }
});
