/** R10-NAV-03 时间轴绑定失败降级（N-E17）。
 *
 * 单独成文件：需要一份「结构合法但绑定越界」的时间轴副本（幕 2 超出合成总帧数），
 * 与主用例共享夹具但独立服务实例，避免污染 `nav.test.ts` 的干净时间轴。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {openNavE2E, closeNavE2E, requireNav, MAIN, type NavE2E} from './nav-helpers.ts';

let e: NavE2E;

before(async () => {
  // 幕 2 的 durationInFrames 改为 500 → 覆盖到 590 帧，超过合成 300 帧。
  // V0 结构校验仍通过（形状合法），V1 绑定校验失败 → timelineSource = 'invalid'。
  const timeline = {
    version: 1,
    compositions: {
      [MAIN.id]: {
        version: 1,
        fps: 30,
        acts: [
          {actId: 1, start: 0, durationInFrames: 90, label: '开场'},
          {actId: 2, start: 90, durationInFrames: 500},
        ],
        shots: [
          {shotId: 'S1', start: 0, durationInFrames: 60, actId: 1},
          {shotId: 'S2', start: 60, durationInFrames: 30, actId: 1},
          {shotId: 'S3', start: 90, durationInFrames: 120, actId: 2},
        ],
      },
    },
  };
  e = await openNavE2E('nav-outline-invalid', {timeline});
});

after(async () => {
  if (e) await closeNavE2E(e);
});

test('N-E17 时间轴绑定失败：大纲显示 outline-empty(invalid) 并给出错误片段', async () => {
  await requireNav(e.page);
  await e.page.click('[data-testid=nav-tab-outline]');
  await e.page.waitForTimeout(300);

  const empty = e.page.locator('[data-testid=outline-empty]');
  await empty.waitFor({state: 'visible', timeout: 5000});
  assert.equal(await empty.getAttribute('data-reason'), 'invalid');
  const text = (await empty.textContent()) ?? '';
  assert.match(text, /时间轴无效/);
  // 至少透出 1 条错误片段（越界提示里含帧数）
  assert.match(text, /300|超出|越界/);

  assert.equal(await e.page.locator('[data-testid=outline-act]').count(), 0, '表无效时不得渲染幕树');
});
