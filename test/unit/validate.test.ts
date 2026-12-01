/** R6.5 / Q3 / Q14 / 契约 §5：枚举、状态机、输入校验、时间轴校验。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTE_CATEGORIES,
  NOTE_SEVERITIES,
  NOTE_STATUSES,
  STATUS_TRANSITIONS,
  canTransition,
  validateStatusTransition,
  validateFrameAnchor,
  validateElementFingerprint,
  validateNoteInput,
  validateNote,
  validateTimeline,
  validateTimelineFile,
  isNoteStatus,
  isNoteCategory,
  isNoteSeverity,
} from '../../src/shared/validate.ts';
import {makeAnchor, makeFingerprint, makeNote} from './helpers.ts';

// ---------------------------------------------------------------- 枚举

test('枚举：三组取值与 REQUIREMENTS 冻结值一致', () => {
  // 需求变更（R6-LEDGER-06，v0.2.0）：新增两个终态 withdrawn / superseded。
  // v1 四态仍是前缀，旧文件不受影响；见 doc/REQUIREMENTS.md §6.6。
  assert.deepEqual([...NOTE_STATUSES], [
    'open',
    'fixed',
    'verified',
    'rejected',
    'withdrawn',
    'superseded',
  ]);
  assert.deepEqual([...NOTE_CATEGORIES], ['layout', 'copy', 'color', 'motion', 'timing', 'other']);
  assert.deepEqual([...NOTE_SEVERITIES], ['blocker', 'normal', 'nit']);
});

test('枚举判定：合法值 true，非法/非字符串 false', () => {
  assert.equal(isNoteStatus('open'), true);
  assert.equal(isNoteStatus('OPEN'), false);
  assert.equal(isNoteStatus(1), false);
  assert.equal(isNoteCategory('动效/节奏'), false);
  assert.equal(isNoteSeverity('high'), false);
});

// ---------------------------------------------------------------- 状态机

test('状态机表：open→fixed；fixed→verified|rejected；终态不回退', () => {
  assert.deepEqual([...STATUS_TRANSITIONS.open], ['fixed']);
  assert.deepEqual([...STATUS_TRANSITIONS.fixed].sort(), ['rejected', 'verified']);
  assert.deepEqual([...STATUS_TRANSITIONS.verified], []);
  assert.deepEqual([...STATUS_TRANSITIONS.rejected], []);
  // R6-LEDGER：新增两个终态，无出边（由独立端点写入，不经普通状态流转）。
  assert.deepEqual([...STATUS_TRANSITIONS.withdrawn], []);
  assert.deepEqual([...STATUS_TRANSITIONS.superseded], []);
});

test('状态机：同值视为合法 no-op（只改文本不改状态）', () => {
  for (const s of NOTE_STATUSES) assert.equal(canTransition(s, s), true);
});

test('状态机：open→rejected 已被删除（契约 §5 收紧）', () => {
  assert.equal(canTransition('open', 'rejected'), false);
  const r = validateStatusTransition('open', 'rejected');
  assert.equal(r.ok, false);
});

test('状态机：跳过 fixed 直接 open→verified 被拒绝', () => {
  assert.equal(canTransition('open', 'verified'), false);
  assert.equal(validateStatusTransition('open', 'verified').ok, false);
});

test('状态机：终态回退被拒绝（verified→open / rejected→fixed）', () => {
  assert.equal(validateStatusTransition('verified', 'open').ok, false);
  assert.equal(validateStatusTransition('rejected', 'fixed').ok, false);
});

test('状态机：合法转换返回目标状态', () => {
  const r = validateStatusTransition('open', 'fixed');
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value, 'fixed');
});

test('状态机：未知状态值返回 issue 而非抛错', () => {
  const r = validateStatusTransition('bogus' as any, 'fixed');
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.issues[0].path, 'status');
});

// ---------------------------------------------------------------- FrameAnchor

test('FrameAnchor 校验：合法五值通过并原样返回', () => {
  const anchor = makeAnchor();
  const r = validateFrameAnchor(anchor);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.value, anchor);
});

test('FrameAnchor 校验：负帧 / 空 shotId / 非整数幕 → 逐项报错', () => {
  const r = validateFrameAnchor({
    absoluteFrame: -1,
    shotId: '',
    shotRelativeFrame: 1.5,
    actId: -2,
    actRelativeFrame: null,
  });
  assert.equal(r.ok, false);
  if (r.ok) return;
  const paths = r.issues.map((i) => i.path);
  assert.ok(paths.includes('frameAnchor.absoluteFrame'));
  assert.ok(paths.includes('frameAnchor.shotId'));
  assert.ok(paths.includes('frameAnchor.shotRelativeFrame'));
  assert.ok(paths.includes('frameAnchor.actId'));
});

test('FrameAnchor 校验：actId / actRelativeFrame 允许 null', () => {
  const r = validateFrameAnchor(makeAnchor({actId: null, actRelativeFrame: null}));
  assert.equal(r.ok, true);
});

// ---------------------------------------------------------------- Fingerprint

test('Fingerprint 校验：合法指纹通过，字段按冻结名返回', () => {
  const fp = makeFingerprint();
  const r = validateElementFingerprint(fp);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value.tagName, 'circle');
  assert.deepEqual(r.value.bbox, fp.bbox);
  assert.deepEqual(r.value.attributes, fp.attributes);
});

test('Fingerprint 校验：属性值非字符串 → 报 attributes.<key>', () => {
  const r = validateElementFingerprint(makeFingerprint({attributes: {fill: 1 as any}}));
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'fingerprint.attributes.fill'));
});

test('Fingerprint 校验：bbox 缺字段或非有限数 → 报 bbox.<key>', () => {
  const r = validateElementFingerprint(
    makeFingerprint({bbox: {x: 1, y: 2, width: Number.NaN, height: 4}}),
  );
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'fingerprint.bbox.width'));
});

test('Fingerprint 校验：sourceLocation 为 null 合法；line 为负报错', () => {
  assert.equal(validateElementFingerprint(makeFingerprint({sourceLocation: null})).ok, true);
  const bad = validateElementFingerprint(
    makeFingerprint({sourceLocation: {file: 'a.tsx', line: -1, column: 0}}),
  );
  assert.equal(bad.ok, false);
});

test('Fingerprint 校验：旧字段名（tag/attrs/box/source/reviewId）不被识别 → 缺 tagName 报错', () => {
  const legacy = {
    tag: 'circle',
    text: null,
    attrs: {fill: '#fff'},
    cssPath: 'x',
    box: {x: 0, y: 0, w: 1, h: 1},
    source: null,
    reviewId: null,
  };
  const r = validateElementFingerprint(legacy);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'fingerprint.tagName'));
});

// ---------------------------------------------------------------- NoteInput

function validInput() {
  return {
    compositionId: 'HowWeSee-16x9',
    frameAnchor: makeAnchor(),
    fingerprint: makeFingerprint(),
    category: 'layout',
    text: '圆圈偏左',
    severity: 'blocker',
  };
}

test('NoteInput 校验：完整输入通过，未知字段被忽略', () => {
  const r = validateNoteInput({...validInput(), hacker: 'x'});
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal((r.value as any).hacker, undefined);
  assert.equal(r.value.text, '圆圈偏左');
});

test('NoteInput 校验：fingerprint 缺失（而非 null）→ 报字段缺失', () => {
  const input: any = validInput();
  delete input.fingerprint;
  const r = validateNoteInput(input);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'fingerprint'));
});

test('NoteInput 校验：fingerprint:null 合法（整帧意见）', () => {
  const r = validateNoteInput({...validInput(), fingerprint: null});
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value.fingerprint, null);
});

test('NoteInput 校验：非法 category / severity 被拒绝（R6-NOTE-17）', () => {
  const badCat = validateNoteInput({...validInput(), category: 'foo'});
  assert.equal(badCat.ok, false);
  const badSev = validateNoteInput({...validInput(), severity: 'high'});
  assert.equal(badSev.ok, false);
});

test('NoteInput 校验：缺 text 被拒绝（HTTP-05）', () => {
  const input: any = validInput();
  delete input.text;
  const r = validateNoteInput(input);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'text'));
});

test('NoteInput 校验：text 为空字符串仍合法（只有类型要求）', () => {
  assert.equal(validateNoteInput({...validInput(), text: ''}).ok, true);
});

test('NoteInput 校验：可选 id/status/agentReply 透传', () => {
  const r = validateNoteInput({
    ...validInput(),
    id: 'custom-id',
    status: 'fixed',
    agentReply: null,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.value.id, 'custom-id');
  assert.equal(r.value.status, 'fixed');
  assert.equal(r.value.agentReply, null);
});

test('NoteInput 校验：非对象 body → 报 body', () => {
  const r = validateNoteInput('nope');
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.issues[0].path, 'body');
});

// ---------------------------------------------------------------- Note（落盘对象 / Q3 旧 schema）

test('Note 校验：完整 Note 通过', () => {
  const r = validateNote(makeNote());
  assert.equal(r.ok, true);
});

test('Note 校验：verified 状态必须带可解析 verifiedAt', () => {
  const missing = validateNote(makeNote({status: 'verified', verifiedAt: null}));
  assert.equal(missing.ok, false);
  const ok = validateNote(
    makeNote({status: 'verified', verifiedAt: '2026-11-30T01:00:00.000Z'}),
  );
  assert.equal(ok.ok, true);
});

test('Note 校验：非 verified 状态 verifiedAt 必须为 null', () => {
  const r = validateNote(makeNote({status: 'open', verifiedAt: '2026-11-30T01:00:00.000Z'}));
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'verifiedAt'));
});

test('Note 校验：Q3 旧 schema（aspect/frame/shotId/act/timecode/x/y/category 中文）被判不兼容', () => {
  const legacy = {
    id: 'note-mx2py97e-91m6p',
    aspect: '16x9',
    frame: 5084,
    shotId: 'S11',
    act: 4,
    timecode: '02:49.14',
    x: null,
    y: null,
    category: '动效/节奏',
    text: '视频播放完停顿0.5s',
    createdAt: '2026-11-30T03:39:08.186Z',
    updatedAt: '2026-11-30T03:39:08.512Z',
  };
  const r = validateNote(legacy);
  assert.equal(r.ok, false);
  if (r.ok) return;
  const paths = r.issues.map((i) => i.path);
  assert.ok(paths.includes('status'), '缺 status');
  assert.ok(paths.includes('frameAnchor'), '缺 frameAnchor');
  assert.ok(paths.includes('category'), '中文 category 非法');
  assert.ok(paths.includes('severity'), '缺 severity');
});

test('Note 校验：createdAt 不可解析 → 报错', () => {
  const r = validateNote(makeNote({createdAt: 'not-a-date'}));
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'createdAt'));
});

// ---------------------------------------------------------------- Timeline

const TIMELINE = {
  version: 1,
  fps: 30,
  acts: [{actId: 0, start: 0, durationInFrames: 492}],
  shots: [
    {shotId: 'S00a', start: 0, durationInFrames: 306, actId: 0},
    {shotId: 'S00b', start: 306, durationInFrames: 66, actId: 0},
  ],
};

test('Timeline 校验：合法表通过，桶内 version 可省略', () => {
  assert.equal(validateTimeline(TIMELINE).ok, true);
  const {version, ...noVersion} = TIMELINE;
  assert.equal(validateTimeline(noVersion).ok, true);
});

test('Timeline 校验：version 存在但非 1 → 报错', () => {
  assert.equal(validateTimeline({...TIMELINE, version: 2}).ok, false);
});

test('Timeline 校验：镜头重叠 → 报错（按 start 升序且不重叠）', () => {
  const r = validateTimeline({
    ...TIMELINE,
    shots: [
      {shotId: 'S00a', start: 0, durationInFrames: 400, actId: 0},
      {shotId: 'S00b', start: 306, durationInFrames: 66, actId: 0},
    ],
  });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === 'shots[1].start'));
});

test('Timeline 校验：允许镜头之间有空隙', () => {
  const r = validateTimeline({
    ...TIMELINE,
    shots: [
      {shotId: 'S00a', start: 0, durationInFrames: 100, actId: 0},
      {shotId: 'S00b', start: 200, durationInFrames: 100, actId: 0},
    ],
  });
  assert.equal(r.ok, true);
});

test('Timeline 校验：重复 shotId / durationInFrames=0 / 引用不存在 actId → 各自报错', () => {
  const dup = validateTimeline({
    ...TIMELINE,
    shots: [
      {shotId: 'S00a', start: 0, durationInFrames: 10, actId: 0},
      {shotId: 'S00a', start: 10, durationInFrames: 10, actId: 0},
    ],
  });
  assert.equal(dup.ok, false);

  const zero = validateTimeline({
    ...TIMELINE,
    shots: [{shotId: 'S00a', start: 0, durationInFrames: 0, actId: 0}],
  });
  assert.equal(zero.ok, false);

  const badAct = validateTimeline({
    ...TIMELINE,
    shots: [{shotId: 'S00a', start: 0, durationInFrames: 10, actId: 9}],
  });
  assert.equal(badAct.ok, false);
  if (badAct.ok) return;
  assert.ok(badAct.issues.some((i) => i.path === 'shots[0].actId'));
});

test('Timeline 校验：不变式 7 —— shotId 不得等于 compositionId（哨兵）', () => {
  const r = validateTimeline(
    {...TIMELINE, shots: [{shotId: 'HowWeSee-16x9', start: 0, durationInFrames: 10, actId: null}]},
    {compositionId: 'HowWeSee-16x9'},
  );
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.match(r.issues[0].message, /哨兵/);
});

test('Timeline 校验：给了 opts.fps 时不一致报错；给了 durationInFrames 时越界报错', () => {
  const fpsMismatch = validateTimeline(TIMELINE, {fps: 60});
  assert.equal(fpsMismatch.ok, false);

  const overflow = validateTimeline(TIMELINE, {durationInFrames: 300});
  assert.equal(overflow.ok, false);
  if (overflow.ok) return;
  assert.ok(overflow.issues.some((i) => i.message.includes('超出合成总帧数')));
});

test('Timeline 校验：acts 为空数组合法（前提是镜头 actId 均为 null）', () => {
  assert.equal(
    validateTimeline({
      ...TIMELINE,
      acts: [],
      shots: [
        {shotId: 'S00a', start: 0, durationInFrames: 306, actId: null},
        {shotId: 'S00b', start: 306, durationInFrames: 66, actId: null},
      ],
    }).ok,
    true,
  );
});

// ---------------------------------------------------------------- TimelineFile

test('TimelineFile 校验：多桶结构通过', () => {
  const r = validateTimelineFile({
    version: 1,
    compositions: {
      'HowWeSee-16x9': TIMELINE,
      'Scene-S0': {fps: 30, acts: [], shots: [{shotId: 'a', start: 0, durationInFrames: 10, actId: null}]},
    },
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(Object.keys(r.value.compositions).sort(), ['HowWeSee-16x9', 'Scene-S0']);
});

test('TimelineFile 校验：任一桶失败 → 整体失败，issue 带 compositionId', () => {
  const r = validateTimelineFile({
    version: 1,
    compositions: {
      good: TIMELINE,
      bad: {...TIMELINE, fps: -1},
    },
  });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.compositionId === 'bad'));
});

test('TimelineFile 校验：外层 version 必须为 1；compositions 必须为对象', () => {
  assert.equal(validateTimelineFile({version: 2, compositions: {}}).ok, false);
  assert.equal(validateTimelineFile({version: 1, compositions: []}).ok, false);
});

test('TimelineFile 校验：未知合成 → warning（unknown-composition）', () => {
  const r = validateTimelineFile(
    {version: 1, compositions: {ghost: TIMELINE}},
    {compositionIds: ['HowWeSee-16x9']},
  );
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.ok(r.warnings.some((w) => w.code === 'unknown-composition' && w.compositionId === 'ghost'));
});

test('TimelineFile 校验：已知合成一个都没覆盖 → warning（no-composition-covered）', () => {
  const r = validateTimelineFile(
    {version: 1, compositions: {ghost: TIMELINE}},
    {compositionIds: ['HowWeSee-16x9']},
  );
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.ok(r.warnings.some((w) => w.code === 'no-composition-covered'));
});
