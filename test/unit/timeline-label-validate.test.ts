/** R10-NAV-06 `label` 可选字段校验单测（N-U11…N-U16）。
 *
 * 基线 `src/shared/validate.ts` 的 `parseActs` / `parseShots` 只重建已知字段，
 * `label` 会被丢弃；本文件在未实现时按预期红（`'label' in act === false`、
 * 非法 label 被静默接受）。契约来源：[实现设计 §4.8](../../doc/ui-nav-and-aspect-design.md)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {validateTimeline, validateTimelineFile} from '../../src/shared/validate.ts';

const base = () => ({
  version: 1,
  fps: 30,
  acts: [{actId: 1, start: 0, durationInFrames: 90}],
  shots: [{shotId: 'S1', start: 0, durationInFrames: 90, actId: 1}],
});

function issuesOf(result: {ok: boolean; issues?: Array<{path: string; message: string}>}) {
  return result.issues ?? [];
}

// ---------------------------------------------------------------- N-U11 缺失合法

test('N-U11 label 缺失：校验通过，value 中不出现 label 键', () => {
  const r = validateTimeline(base());
  assert.equal(r.ok, true);
  const value = (r as {value: any}).value;
  assert.equal('label' in value.acts[0], false, '缺失时不得补空字段');
  assert.equal('label' in value.shots[0], false, '缺失时不得补空字段');
});

// ---------------------------------------------------------------- N-U12 合法非空保留

test('N-U12 label 合法：原样保留（含首尾空格不 trim、不改写）', () => {
  const input = base();
  input.acts[0] = {...input.acts[0], label: ' 开场 '} as any;
  input.shots[0] = {...input.shots[0], label: '信标'} as any;
  const r = validateTimeline(input);
  assert.equal(r.ok, true);
  const value = (r as {value: any}).value;
  assert.equal(value.acts[0].label, ' 开场 ', '不得静默 trim');
  assert.equal(value.shots[0].label, '信标');
});

// ---------------------------------------------------------------- N-U13 空串/非字符串拒绝

test('N-U13 label 空串/纯空格/非字符串：拒绝，path 与消息可定位', () => {
  const badLabels: Array<[unknown, string]> = [
    ['', 'acts[0].label'],
    ['   ', 'acts[0].label'],
    [123, 'acts[0].label'],
    [null, 'acts[0].label'],
    [{}, 'acts[0].label'],
  ];
  for (const [label, path] of badLabels) {
    const input = base();
    input.acts[0] = {...input.acts[0], label} as any;
    const r = validateTimeline(input);
    assert.equal(r.ok, false, `acts label=${JSON.stringify(label)} 应被拒绝`);
    const issue = issuesOf(r).find((i) => i.path === path);
    assert.ok(issue, `缺少 ${path} 的 issue：${JSON.stringify(issuesOf(r))}`);
    assert.match(issue!.message, /非空字符串/);
  }

  const shotBad = base();
  shotBad.shots[0] = {...shotBad.shots[0], label: ''} as any;
  const rs = validateTimeline(shotBad);
  assert.equal(rs.ok, false);
  const shotIssue = issuesOf(rs).find((i) => i.path === 'shots[0].label');
  assert.ok(shotIssue, `缺少 shots[0].label 的 issue`);
  assert.match(shotIssue!.message, /非空字符串/);
});

// ---------------------------------------------------------------- N-U14 长度上限

test('N-U14 label 长度上限 80：80 通过，81 拒绝且消息含 80', () => {
  const ok80 = base();
  ok80.acts[0] = {...ok80.acts[0], label: 'a'.repeat(80)} as any;
  assert.equal(validateTimeline(ok80).ok, true, '80 字符应通过');

  const bad81 = base();
  bad81.acts[0] = {...bad81.acts[0], label: 'a'.repeat(81)} as any;
  const r = validateTimeline(bad81);
  assert.equal(r.ok, false, '81 字符应拒绝');
  const issue = issuesOf(r).find((i) => i.path === 'acts[0].label');
  assert.ok(issue);
  assert.match(issue!.message, /80/);
});

// ---------------------------------------------------------------- N-U15 多桶致命

test('N-U15 validateTimelineFile：某桶 label 非法 → 整体失败且 issue 带 compositionId', () => {
  const file = {
    version: 1,
    compositions: {
      'Comp-A': {
        version: 1,
        fps: 30,
        acts: [{actId: 1, start: 0, durationInFrames: 90, label: ''}],
        shots: [{shotId: 'S1', start: 0, durationInFrames: 90, actId: 1}],
      },
    },
  };
  const r = validateTimelineFile(file);
  assert.equal(r.ok, false);
  const issues = (r as {issues: Array<{path: string; message: string; compositionId: string | null}>})
    .issues;
  const hit = issues.find((i) => i.path.endsWith('acts[0].label'));
  assert.ok(hit, `缺少 label issue：${JSON.stringify(issues)}`);
  assert.equal(hit!.compositionId, 'Comp-A');
});

// ---------------------------------------------------------------- N-U16 旧文件兼容

test('N-U16 旧 timeline（无 label）仍通过，且 value 无 label 键', () => {
  const file = {
    version: 1,
    compositions: {
      'Comp-A': {
        version: 1,
        fps: 30,
        acts: [{actId: 1, start: 0, durationInFrames: 90}],
        shots: [{shotId: 'S1', start: 0, durationInFrames: 90, actId: 1}],
      },
    },
  };
  const r = validateTimelineFile(file);
  assert.equal(r.ok, true);
  const bucket = (r as {value: any}).value.compositions['Comp-A'];
  assert.equal('label' in bucket.acts[0], false);
  assert.equal('label' in bucket.shots[0], false);
});
