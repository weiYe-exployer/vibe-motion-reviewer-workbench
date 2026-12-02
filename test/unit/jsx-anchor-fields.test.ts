/** JSX 精确标注 · 字段契约（单测）：校验、往返、MD 投影。
 *
 * 三件事必须同时成立，否则「精确位置」只是看起来精确：
 *  1. `fingerprint.jsxAnchor` 的 schema 严格（拒绝绝对路径、坏哈希、坏行列）；
 *  2. `NoteInput.jsxAnchorInput` 只收定义引用（文件/范围不采信客户端）；
 *  3. `feedback.md` 从 JSON **派生**输出精确位置，两条同定义意见靠实例区分。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {validateElementFingerprint, validateNoteInput, validateNote} from '../../src/shared/validate.ts';
import {renderFeedbackMd} from '../../src/shared/feedback-md.ts';
import {makeFingerprint, makeNote, makeAnchor} from './helpers.ts';

const sha = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

const ANCHOR = {
  definitionId: 'src/Act2.tsx:31:9',
  file: 'src/Act2.tsx',
  tagName: 'rect',
  start: {line: 31, column: 9},
  end: {line: 40, column: 11},
  sourceSha256: sha('<rect key={index} ... />'),
  instance: {kind: 'react-key', value: '5'},
  instanceRisk: 'reorder',
  precision: 'element',
};

function fingerprintWith(anchor: unknown) {
  return {...makeFingerprint(), jsxAnchor: anchor};
}

// ---------------------------------------------------------------- 校验

test('JSX 校验：合法 jsxAnchor 通过并原样保留', () => {
  const result = validateElementFingerprint(fingerprintWith(ANCHOR));
  assert.ok(result.ok, JSON.stringify((result as any).issues));
  assert.deepEqual((result as any).value.jsxAnchor, ANCHOR);
});

test('JSX 校验：缺字段 / null 都合法（旧 note 兼容），语义等价', () => {
  // 旧 note 没有该字段 → 必须照常通过，且语义上「无精确锚点」。
  // 实现会在读回时补 `jsxAnchor: null`（可选字段），两种形态对外含义相同，
  // 因此这里只断言「合法 + 无锚点」，不锁死键是否存在。
  const missing = validateElementFingerprint(makeFingerprint());
  assert.ok(missing.ok);
  assert.ok(
    (missing as any).value.jsxAnchor === undefined || (missing as any).value.jsxAnchor === null,
    '缺字段读回后应仍表示「无锚点」',
  );

  const explicitNull = validateElementFingerprint(fingerprintWith(null));
  assert.ok(explicitNull.ok);
  assert.equal((explicitNull as any).value.jsxAnchor, null);
});

test('JSX 校验：绝对路径 / .. / node_modules / 反斜杠一律拒绝', () => {
  for (const file of ['/abs/src/a.tsx', '../out.tsx', 'src/../a.tsx', 'node_modules/x.tsx', 'src\\a.tsx']) {
    const result = validateElementFingerprint(fingerprintWith({...ANCHOR, file}));
    assert.equal(result.ok, false, `应拒绝 ${JSON.stringify(file)}`);
    const paths = (result as any).issues.map((i: any) => i.path);
    assert.ok(paths.includes('fingerprint.jsxAnchor.file'), `缺少 file 错误：${paths.join(',')}`);
  }
});

test('JSX 校验：行列必须 >= 1，源码哈希必须 64 位小写十六进制', () => {
  for (const anchor of [
    {...ANCHOR, start: {line: 0, column: 9}},
    {...ANCHOR, start: {line: 31, column: 0}},
    {...ANCHOR, end: {line: -1, column: 3}},
    {...ANCHOR, start: {line: 1.5, column: 9}},
  ]) {
    assert.equal(validateElementFingerprint(fingerprintWith(anchor)).ok, false, JSON.stringify(anchor.start ?? anchor.end));
  }
  for (const bad of ['', 'abc', sha('x').toUpperCase(), sha('x').slice(0, 63), `${sha('x')}0`]) {
    const result = validateElementFingerprint(fingerprintWith({...ANCHOR, sourceSha256: bad}));
    assert.equal(result.ok, false, `应拒绝哈希 ${JSON.stringify(bad)}`);
  }
});

test('JSX 校验：precision / instanceRisk 枚举受限，实例 kind 受限', () => {
  assert.equal(
    validateElementFingerprint(fingerprintWith({...ANCHOR, precision: 'exact'})).ok,
    false,
  );
  assert.equal(
    validateElementFingerprint(fingerprintWith({...ANCHOR, instanceRisk: 'maybe'})).ok,
    false,
  );
  assert.equal(
    validateElementFingerprint(fingerprintWith({...ANCHOR, instance: {kind: 'index', value: '1'}})).ok,
    false,
  );
});

test('JSX 校验：validateNote 往返保留 jsxAnchor（落盘重载不丢精度）', () => {
  const note = makeNote({
    fingerprint: {...makeFingerprint(), jsxAnchor: ANCHOR as any},
  });
  const result = validateNote(note);
  assert.ok(result.ok, JSON.stringify((result as any).issues));
  assert.deepEqual((result as any).value.fingerprint.jsxAnchor, ANCHOR);
});

// ---------------------------------------------------------------- NoteInput

test('JSX 输入：只收 definitionId + instance，多余字段被丢弃（不采信客户端文件/范围）', () => {
  const result = validateNoteInput({
    compositionId: 'HowWeSee-16x9',
    frameAnchor: makeAnchor(),
    fingerprint: makeFingerprint(),
    category: 'layout',
    text: 'x',
    severity: 'normal',
    jsxAnchorInput: {
      definitionId: 'src/Act2.tsx:31:9',
      instance: {kind: 'react-key', value: '5'},
      // 客户端试图直接声称完整锚点 —— 必须被忽略
      file: '/etc/passwd',
      sourceSha256: 'deadbeef',
    },
  });
  assert.ok(result.ok, JSON.stringify((result as any).issues));
  assert.deepEqual((result as any).value.jsxAnchorInput, {
    definitionId: 'src/Act2.tsx:31:9',
    instance: {kind: 'react-key', value: '5'},
  });
});

test('JSX 输入：缺省 / null 合法；definitionId 非字符串被拒', () => {
  const base = {
    compositionId: 'HowWeSee-16x9',
    frameAnchor: makeAnchor(),
    fingerprint: makeFingerprint(),
    category: 'layout',
    text: 'x',
    severity: 'normal',
  };
  for (const input of [base, {...base, jsxAnchorInput: null}]) {
    const result = validateNoteInput(input);
    assert.ok(result.ok);
    assert.equal('jsxAnchorInput' in (result as any).value, false);
  }
  for (const bad of [{}, {definitionId: ''}, {definitionId: 42}]) {
    assert.equal(validateNoteInput({...base, jsxAnchorInput: bad}).ok, false, JSON.stringify(bad));
  }
});

test('JSX 输入：非法 instance 降级为 null，不整条拒绝（定义仍可用）', () => {
  const result = validateNoteInput({
    compositionId: 'HowWeSee-16x9',
    frameAnchor: makeAnchor(),
    fingerprint: makeFingerprint(),
    category: 'layout',
    text: 'x',
    severity: 'normal',
    jsxAnchorInput: {definitionId: 'src/Act2.tsx:31:9', instance: {kind: 'bogus', value: '1'}},
  });
  assert.ok(result.ok, JSON.stringify((result as any).issues));
  assert.deepEqual((result as any).value.jsxAnchorInput, {
    definitionId: 'src/Act2.tsx:31:9',
    instance: null,
  });
});

// ---------------------------------------------------------------- MD 投影

test('JSX MD：精确锚点渲染文件/范围/实例，Agent 可直接照抄', () => {
  const note = makeNote({
    id: 'note-jsx-1',
    fingerprint: {...makeFingerprint(), jsxAnchor: ANCHOR as any},
  });
  const md = renderFeedbackMd([note]);
  assert.match(md, /- JSX 定义：`src\/Act2\.tsx:31:9`/);
  assert.match(md, /范围 `31:9–40:11`/);
  assert.match(md, /`rect`/);
  assert.match(md, /实例 `react-key=5`（重排后可能失效）/);
});

test('JSX MD：同一定义的两条意见靠实例区分，且无锚点时完全不输出该行', () => {
  const base = {
    ...makeFingerprint(),
    jsxAnchor: ANCHOR as any,
  };
  const a = makeNote({
    id: 'note-a',
    text: '齿 0',
    fingerprint: {...base, jsxAnchor: {...ANCHOR, instance: {kind: 'react-key', value: '0'}} as any},
  });
  const b = makeNote({
    id: 'note-b',
    text: '齿 5',
    fingerprint: {...base, jsxAnchor: {...ANCHOR, instance: {kind: 'react-key', value: '5'}} as any},
  });
  const md = renderFeedbackMd([a, b]);
  const blocks = md.split(/^### /m).slice(1);
  assert.equal(blocks.length, 2);
  assert.match(blocks.find((x) => x.includes('齿 0'))!, /实例 `react-key=0`/);
  assert.match(blocks.find((x) => x.includes('齿 5'))!, /实例 `react-key=5`/);
  // 两条的 JSX 定义行必须相同（共享定义），实例行必须不同
  const jsxLines = blocks.map((x) => x.split('\n').find((l) => l.includes('JSX 定义')) ?? '');
  assert.notEqual(jsxLines[0], jsxLines[1], '两条同定义意见的 JSX 行应因实例不同而不同');

  const plain = renderFeedbackMd([makeNote({id: 'note-c', fingerprint: makeFingerprint()})]);
  assert.doesNotMatch(plain, /JSX 定义/, '无锚点时不得输出 JSX 行');
});

test('JSX MD：data-review-id 实例不标注重排风险（作者声明的稳定身份）', () => {
  const note = makeNote({
    id: 'note-jsx-2',
    fingerprint: {
      ...makeFingerprint(),
      jsxAnchor: {
        ...ANCHOR,
        instance: {kind: 'data-review-id', value: 'act2-gauge-rim'},
        instanceRisk: 'none',
      } as any,
    },
  });
  const md = renderFeedbackMd([note]);
  assert.match(md, /实例 `data-review-id=act2-gauge-rim`/);
  assert.doesNotMatch(md, /重排后可能失效/);
});

test('JSX MD：precision=container 的锚点不渲染精确行（避免假装精确）', () => {
  const note = makeNote({
    id: 'note-jsx-3',
    fingerprint: {
      ...makeFingerprint(),
      jsxAnchor: {...ANCHOR, precision: 'container'} as any,
    },
  });
  assert.doesNotMatch(renderFeedbackMd([note]), /JSX 定义/);
});
