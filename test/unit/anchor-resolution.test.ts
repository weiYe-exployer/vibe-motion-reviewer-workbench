/** 定义级定位的安全口径（单元，纯函数）。
 *
 * 红测阶段：产品尚未实现「定义身份解析」（协调裁决 §定义级定位安全口径）。
 * 本文件锁的是**安全失败**，不锁算法细节：
 * - 行号/格式变化不算失效、不算内容修改；
 * - 祖先共享 id、旧行号、cssPath、重复 id 都不得冒充身份；
 * - 「同标签 + 祖先链」即使只剩一个候选，也不能证明编辑后的身份；
 * - 定义可定位不等于实例可定位；
 * - manifest 缺失时显示暂不可用，禁止把原位置当成当前位置；
 * - 旧锚点（无结构键）不因缺能力被误判成「内容已修改」。
 *
 * 断言全部走 `test/support/anchor-resolution.ts` 的宽容读取层：只依赖语义
 * （能否确认 / 是否判内容变化 / 是否有当前行号 / 跳转是否可用），
 * 不绑定 `status` 枚举拼写。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {JsxAnchor} from '../../src/shared/types.ts';
import type {ResolutionView} from '../support/anchor-resolution.ts';
import {
  assertConfirmed,
  assertInfoOnly,
  assertInstanceUnconfirmed,
  assertNotConfirmed,
  assertNotSourceChanged,
  definitionContaining,
  loadResolver,
  resolveStored,
  scan,
  sliceOf,
  storedAnchor,
  stripStructuralKeys,
  view,
} from '../support/anchor-resolution.ts';

const STABLE = `export const A = () => (
  <svg width={1280} height={720}>
    <circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ffd489" />
  </svg>
);
`;

const STABLE_MOVED = `// 顶部新增两行注释，元素定义本身不动
// 只是行号整体下移
export const A = () => (
  <svg width={1280} height={720}>
    <circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ffd489" />
  </svg>
);
`;

const STABLE_FORMATTED = `export const A = () => (
  <svg width={1280} height={720}>
    <circle
      data-review-id="anchors-stable"
      cx={160}
      cy={160}
      r={50}
      fill="#ffd489"
    />
  </svg>
);
`;

const STABLE_EDITED = `export const A = () => (
  <svg width={1280} height={720}>
    <circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ff0000" />
  </svg>
);
`;

const STABLE_DELETED = `export const A = () => (
  <svg width={1280} height={720}>
    <circle cx={400} cy={160} r={50} fill="#00ff00" />
  </svg>
);
`;

const TWINS = `export const B = () => (
  <svg width={1280} height={720}>
    <rect x={10} y={10} width={20} height={20} fill="#123456" />
    <rect x={10} y={10} width={20} height={20} fill="#123456" />
  </svg>
);
`;

const DUP_IDS = `export const C = () => (
  <svg width={1280} height={720}>
    <circle data-review-id="anchors-dup" cx={100} cy={100} r={20} fill="#ffffff" />
    <circle data-review-id="anchors-dup" cx={200} cy={100} r={20} fill="#ffffff" />
  </svg>
);
`;

const GROUPED = `export const D = () => (
  <svg width={1280} height={720}>
    <g data-review-id="anchors-group">
      <rect x={760} y={260} width={80} height={80} fill="#a8c8ff" />
      <rect x={760} y={380} width={80} height={80} fill="#a8c8ff" />
    </g>
  </svg>
);
`;

const GROUPED_FIRST_DELETED = `export const D = () => (
  <svg width={1280} height={720}>
    <g data-review-id="anchors-group">
      <rect x={760} y={380} width={80} height={80} fill="#a8c8ff" />
    </g>
  </svg>
);
`;

/**
 * 模拟浏览器点选得到的实例线索（与 `src/ui/jsx-anchor.ts#resolveInstance` 同序）：
 * 元素自身 `data-review-id` > React key > cssPath。
 *
 * 为什么不一律传 `null`：验收后裁决 A 要求「实例无法确认时禁用跳转」。真实点选
 * 几乎总会得到某种线索（至少 cssPath），若用 `null` 构造锚点，阳性用例就会与裁决
 * 冲突。这里按真实点选口径给出线索，实例是否「足以确认」由实现判定。
 */
function pickedInstance(def: any, cssPath: string): JsxAnchor['instance'] {
  if (def?.stableId) return {kind: 'data-review-id', value: def.stableId};
  return {kind: 'css-path', value: cssPath};
}

/** 由「原始源码 + 目标标记」组装一个已存锚点（等价于点选落盘）。 */
async function anchorFor(
  code: string,
  needle: string,
  file = 'src/Anchors.tsx',
  instance?: JsxAnchor['instance'],
) {
  const manifest = scan(code, file);
  const {definitionId, def} = definitionContaining(manifest, code, needle);
  const clue = instance === undefined ? pickedInstance(def, `svg > ${def.tagName}`) : instance;
  const anchor = await storedAnchor(manifest, definitionId, clue);
  return {manifest, anchor, def, definitionId, slice: sliceOf(code, def as any)};
}

test('R-01 同键同内容：确认当前定义，给出当前行号，允许跳转', async () => {
  const resolver = await loadResolver();
  const {manifest, anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');

  const v = view(resolveStored(resolver, anchor, manifest));
  assertConfirmed(v, '同键同内容');
  assert.equal(v.contentChanged, false, '内容未变时不得标为内容修改');
  // 元素自身 data-review-id 是可信实例身份：这里不应被判「实例未复核」。
  assert.notEqual(v.instanceAmbiguous, true, '自身 data-review-id 应能确认实例');
});

test('R-02 上方插入行导致行号漂移：仍确认，且不判内容修改', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');
  const moved = scan(STABLE_MOVED);

  const v = view(resolveStored(resolver, anchor, moved));
  assertConfirmed(v, '行号漂移');
  assert.equal(v.contentChanged, false, '仅行号移动不得标为内容修改');
});

test('R-03 只重排空白/换行：仍确认，且不判内容修改', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');
  const formatted = scan(STABLE_FORMATTED);

  const v = view(resolveStored(resolver, anchor, formatted));
  assertConfirmed(v, '格式重排');
  assert.equal(v.contentChanged, false, '纯格式变化不得标为内容修改');
});

test('R-04 定义内容变化但身份可确认：确认并注明定义已变化', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');
  const edited = scan(STABLE_EDITED);

  const v = view(resolveStored(resolver, anchor, edited));
  assertConfirmed(v, '定义内容变化');
  assert.equal(v.contentChanged, true, '定义内容变化应注明，而不是判失效');
});

test('R-05 两个完全相同的同构兄弟：不唯一，必须判为不可确认', async () => {
  const resolver = await loadResolver();
  const manifest = scan(TWINS);
  // 两条定义内容一致；任取其一作为已存锚点。
  const firstId = Object.keys(manifest.definitions)[0];
  const anchor = await storedAnchor(manifest, firstId);

  const v = view(resolveStored(resolver, anchor, manifest));
  assertNotConfirmed(v, '同构兄弟');
  assert.ok(
    v.candidates === null || v.candidates > 1,
    `同构兄弟的候选数应大于 1（或未给出），实际 ${v.candidates}`,
  );
});

test('R-06 删除目标但同类元素仍有剩余：不得把剩余元素当成原目标', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');
  const afterDelete = scan(STABLE_DELETED);

  const v = view(resolveStored(resolver, anchor, afterDelete));
  assertNotConfirmed(v, '删除目标后同类剩余');
  assert.equal(v.contentChanged, false, '找不到目标不得报成内容修改');
});

test('R-07 重复 data-review-id：不得用重复 id 当身份', async () => {
  const resolver = await loadResolver();
  const manifest = scan(DUP_IDS);
  const firstId = Object.keys(manifest.definitions)[0];
  const anchor = await storedAnchor(manifest, firstId);

  const v = view(resolveStored(resolver, anchor, manifest));
  assertNotConfirmed(v, '重复 id');
});

test('R-08 共享祖先 id 不能证明子元素身份：删除被锚定的子元素后不得改指另一个', async () => {
  const resolver = await loadResolver();
  const {manifest, anchor} = await anchorFor(GROUPED, 'x={760} y={260}');
  const afterDelete = scan(GROUPED_FIRST_DELETED);

  // 源码未变时：定义本身可唯一确认（同键同哈希），但**实例**只有祖先共享 id 与
  // cssPath，无法确认「就是那个子元素」。验收后裁决 A：定义可作信息展示，
  // 实例未复核时禁用跳转、不点亮任何实例。旧断言「源码未变即允许跳转」与此冲突，
  // 这里按裁决收紧，并单独断言「定义仍被认出」以免把信息展示也一并禁掉。
  const same = view(resolveStored(resolver, anchor, manifest));
  assert.equal(same.resolved, true, `共享祖先下的子元素（源码未变）：定义应仍被认出（status=${same.status}）`);
  assertInstanceUnconfirmed(same, '共享祖先下的子元素（源码未变）');

  // 删掉被锚定的那个后，剩下的兄弟**源码完全相同**。
  // 祖先 id 只能缩小范围，不能证明剩下的那个就是原目标：不得升级为「已移动」。
  const gone = view(resolveStored(resolver, anchor, afterDelete));
  assertNotConfirmed(gone, '共享祖先 id + 删除后同类剩余');
  assert.equal(gone.contentChanged, false, '找不到目标不得报成内容修改');
});

test('R-09 manifest 缺失：显示不可用，禁止把原位置当成当前位置', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');

  const v = view(resolveStored(resolver, anchor, null));
  assertNotConfirmed(v, 'manifest 缺失');
  assert.equal(v.contentChanged, false, 'manifest 缺失不得报成内容修改');
});

test('R-10 旧锚点（无结构键）但内容不变：不得误判失效或内容变化（按裁决 I 只作信息展示）', async () => {
  const resolver = await loadResolver();
  const {manifest, anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');
  const legacy = stripStructuralKeys(anchor);

  const v = view(resolveStored(resolver, legacy, manifest));
  // 旧断言要求「确认 + 允许跳转」。第二轮裁决 I 明确：旧锚缺作用域证据时，
  // 即使同键同字节且全表唯一，也只能作信息展示，**不得**提供跳转/复制。
  // 因此把原断言拆成两半：保留「不得误判失效/内容变化」，去掉「允许跳转」。
  assert.notEqual(v.status, 'unresolved', `旧锚点内容不变不得判失效（status=${v.status}）`);
  assert.notEqual(v.status, 'structure-unavailable', `同键同字节旧锚不应判无法追踪（status=${v.status}）`);
  assert.equal(v.contentChanged, false, '旧锚点内容不变不得报成内容修改');
  assert.notEqual(v.jump, 'allowed', '旧锚缺作用域证据不得允许跳转（裁决 I）');
});

test('R-11 旧锚点（无结构键）且找不到：不可确认，也不得报成内容修改', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');
  const legacy = stripStructuralKeys(anchor);
  const afterDelete = scan(STABLE_DELETED);

  const v = view(resolveStored(resolver, legacy, afterDelete));
  assertNotConfirmed(v, '旧锚点找不到');
  assert.equal(v.contentChanged, false, '旧锚点缺结构信息不得被当成内容修改');
});

test('R-12 解析绝不改写已存锚点（原始锚只读）', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorFor(STABLE, 'data-review-id="anchors-stable"');
  const before = JSON.stringify(anchor);
  const moved = scan(STABLE_MOVED);

  resolveStored(resolver, anchor, moved);
  assert.equal(JSON.stringify(anchor), before, '解析过程改写了传入的已存锚点');
});

// ================================================================
// 验收后补测（2026-12-01）：V-02 / V-04 / V-05 / V-06 / V-07 / V-08 / V-09
// 契约：[验收后裁决 A–E](../doc/feedback-resolution-and-anchors.md#验收后裁决2026-12-01)。
// 这些用例在未修复的实现上必须失败（红），修复后转绿。
// ================================================================

const UNIQUE_NO_ID = `export const E = () => (
  <svg width={1280} height={720}>
    <rect x={10} y={10} width={20} height={20} fill="#123456" />
  </svg>
);
`;

const CROSS_TAG_DUP = `export const F = () => (
  <svg width={1280} height={720}>
    <circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ffd489" />
    <rect data-review-id="anchors-stable" x={1} y={1} width={5} height={5} fill="#ffffff" />
  </svg>
);
`;

const CROSS_TAG_DUP_EDITED = `export const F = () => (
  <svg width={1280} height={720}>
    <circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ff0000" />
    <rect data-review-id="anchors-stable" x={1} y={1} width={5} height={5} fill="#ffffff" />
  </svg>
);
`;

const ELSEWHERE_SAME_BYTES = `export const G = () => (
  <div style={{display: 'flex'}}>
    <g fill="#ffffff">
      <rect x={10} y={10} width={20} height={20} fill="#123456" />
    </g>
  </div>
);
`;

const KEYED_ARRAY = `export const H = () => (
  <svg width={1280} height={720}>
    {[0, 1].map((i) => (
      <rect key={i} x={10 + i * 40} y={10} width={20} height={20} fill="#123456" />
    ))}
  </svg>
);
`;

const KEYED_ARRAY_EDITED = `export const H = () => (
  <svg width={1280} height={720}>
    {[0, 1].map((i) => (
      <rect key={i} x={10 + i * 40} y={10} width={20} height={20} fill="#ff0000" />
    ))}
  </svg>
);

`;

test('V-02 唯一定义但实例只有 cssPath：定义可认出，但不得允许跳转（instance.ambiguous 必须被消费）', async () => {
  const resolver = await loadResolver();
  const {manifest, anchor} = await anchorFor(
    UNIQUE_NO_ID,
    'x={10} y={10}',
    'src/Anchors.tsx',
    {kind: 'css-path', value: 'svg > rect:nth-of-type(1)'},
  );

  const v = view(resolveStored(resolver, anchor, manifest));
  // 定义确实可唯一确认 —— 这正是缺陷点：旧实现据此点亮跳转。
  assert.equal(v.resolved, true, `唯一定义应仍被认出（status=${v.status}）`);
  assertInstanceUnconfirmed(v, '唯一定义 + 仅 cssPath');
});

test('V-02b 无任何实例证据（instance = null）：同样不得允许跳转', async () => {
  const resolver = await loadResolver();
  const {manifest, anchor} = await anchorFor(
    UNIQUE_NO_ID,
    'x={10} y={10}',
    'src/Anchors.tsx',
    null,
  );

  const v = view(resolveStored(resolver, anchor, manifest));
  assertInstanceUnconfirmed(v, '唯一定义 + 无实例证据');
});

test('V-03 同构兄弟删除被锚定的那个、保留另一个：不得判「已移动」并指向剩下的兄弟', async () => {
  const resolver = await loadResolver();
  const manifest = scan(TWINS);
  const firstId = Object.keys(manifest.definitions).find(
    (id) => (manifest.definitions[id] as any).tagName === 'rect',
  )!;
  // 实例线索是 cssPath（无 key、无自身 id）：删除一个兄弟后 cssPath 会指向剩下的那个。
  const anchor = await storedAnchor(manifest, firstId, {
    kind: 'css-path',
    value: 'svg > rect:nth-of-type(1)',
  });

  const afterDelete = scan(
    `export const B = () => (
  <svg width={1280} height={720}>
    <rect x={10} y={10} width={20} height={20} fill="#123456" />
  </svg>
);
`,
  );

  const v = view(resolveStored(resolver, anchor, afterDelete));
  assertNotConfirmed(v, '删除被锚定的同构兄弟');
  assert.notEqual(v.status, 'moved', '不得把剩下的兄弟当成「已移动」的原目标');
});

test('V-04 跨标签同名 data-review-id：原定义未变也必须判歧义，不得判 exact', async () => {
  const resolver = await loadResolver();
  const manifest = scan(CROSS_TAG_DUP);
  const circleId = Object.keys(manifest.definitions).find(
    (id) => (manifest.definitions[id] as any).tagName === 'circle',
  )!;
  const anchor = await storedAnchor(manifest, circleId, {
    kind: 'data-review-id',
    value: 'anchors-stable',
  });

  const v = view(resolveStored(resolver, anchor, manifest));
  assertNotConfirmed(v, '跨标签同名 id（内容未变）');
});

test('V-05 跨标签同名 id 且 circle 内容已改：不得判 edited + content-changed', async () => {
  const resolver = await loadResolver();
  const manifest = scan(CROSS_TAG_DUP);
  const circleId = Object.keys(manifest.definitions).find(
    (id) => (manifest.definitions[id] as any).tagName === 'circle',
  )!;
  const anchor = await storedAnchor(manifest, circleId, {
    kind: 'data-review-id',
    value: 'anchors-stable',
  });

  const edited = scan(CROSS_TAG_DUP_EDITED);
  const v = view(resolveStored(resolver, anchor, edited));
  assertNotConfirmed(v, '跨标签同名 id + 内容变化');
  assert.equal(v.contentChanged, false, '不得用不唯一的标识续认内容变化');
});

test('V-06 快路径：跨标签同名标识存在时，definitionId 命中也不得判 exact', async () => {
  const resolver = await loadResolver();
  const manifest = scan(CROSS_TAG_DUP);
  const circleId = Object.keys(manifest.definitions).find(
    (id) => (manifest.definitions[id] as any).tagName === 'circle',
  )!;
  const anchor = await storedAnchor(manifest, circleId, {
    kind: 'data-review-id',
    value: 'anchors-stable',
  });
  // 前置：快路径键确实命中且字节一致。
  assert.equal(
    (manifest.definitions[circleId] as any).sourceSha256,
    anchor.sourceSha256,
    '前置：快路径键应命中同字节定义',
  );

  const v = view(resolveStored(resolver, anchor, manifest));
  assert.notEqual(v.status, 'exact', '键命中不得覆盖跨标签重复');
  assert.notEqual(v.jump, 'allowed', '键命中不得覆盖跨标签重复而放行跳转');
});

test('V-07 无自身稳定标识：删除原定义后，另一文件的唯一同字节定义不得续认为 moved', async () => {
  const resolver = await loadResolver();
  const manifest = scan(UNIQUE_NO_ID);
  const rectId = Object.keys(manifest.definitions).find(
    (id) => (manifest.definitions[id] as any).tagName === 'rect',
  )!;
  const anchor = await storedAnchor(manifest, rectId, {
    kind: 'css-path',
    value: 'svg > rect:nth-of-type(1)',
  });

  // 原文件里没有这个 rect 了；另一文件、另一作用域里有字节完全相同的定义。
  const elsewhere = scan(ELSEWHERE_SAME_BYTES, 'src/Other.tsx');
  const v = view(resolveStored(resolver, anchor, elsewhere));
  assertNotConfirmed(v, '跨作用域唯一同字节候选');
  assert.notEqual(v.status, 'moved', '跨文件 / 跨组件的唯一同字节候选不能续认为移动');
});

test('V-08 裸 React key：内容变化后不得判 edited + content-changed', async () => {
  const resolver = await loadResolver();
  const manifest = scan(KEYED_ARRAY);
  const rectId = Object.keys(manifest.definitions).find(
    (id) => (manifest.definitions[id] as any).tagName === 'rect',
  )!;
  const anchor = await storedAnchor(manifest, rectId, {kind: 'react-key', value: '0'});

  const edited = scan(KEYED_ARRAY_EDITED);
  const v = view(resolveStored(resolver, anchor, edited));
  assertNotConfirmed(v, '裸 React key + 内容变化');
  assert.equal(v.contentChanged, false, '仅凭 React key 不得续认内容变化');
});

test('V-09 服务端 readManifest 兼容 v1 / v2，畸形对象一律返回 null', async () => {
  const {readManifest} = await import('../../src/server/jsx-manifest.ts');
  const dir = fs.mkdtempSync(path.join(os.homedir(), 'tmp', 'vr-readmanifest-'));
  const write = (name: string, value: unknown) => {
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  try {
    const v1 = readManifest(write('v1', {version: 1, definitions: {}}));
    assert.ok(v1 && v1.version === 1, 'v1 manifest 应可用');

    const v2 = readManifest(write('v2', {version: 2, definitions: {}}));
    assert.ok(v2 && v2.version === 2, 'v2 manifest 应可用（旧实现返回 null）');

    const malformed: Array<[string, unknown]> = [
      ['version3', {version: 3, definitions: {}}],
      ['no-definitions', {version: 1}],
      ['definitions-array', {version: 1, definitions: []}],
      ['definitions-null', {version: 1, definitions: null}],
      ['null-root', null],
      ['string-root', 'not-a-manifest'],
    ];
    for (const [name, value] of malformed) {
      assert.equal(readManifest(write(name, value)), null, `${name}：畸形 manifest 应返回 null`);
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('V-02c Markdown 投影也必须消费 instance.ambiguous：不得把定义位置写成「当前定义」', async () => {
  const {renderFeedbackMd} = await import('../../src/shared/feedback-md.ts');
  const resolver = await loadResolver();
  const {manifest, anchor} = await anchorFor(
    UNIQUE_NO_ID,
    'x={10} y={10}',
    'src/Anchors.tsx',
    {kind: 'css-path', value: 'svg > rect:nth-of-type(1)'},
  );
  const note = {
    id: 'v02c',
    status: 'open',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    compositionId: 'Anchors-16x9',
    frameAnchor: {absoluteFrame: 10, shotId: 'A1', shotRelativeFrame: 10, actId: 1, actRelativeFrame: 10},
    fingerprint: {tagName: 'rect', text: null, attributes: {fill: '#123456'}, cssPath: 'svg > rect', bbox: {x: 10, y: 10, width: 20, height: 20}, sourceLocation: null, dataReviewId: null, jsxAnchor: anchor},
    category: 'other',
    text: '仅 cssPath 实例',
    severity: 'normal',
    agentReply: null,
    verifiedAt: null,
  } as any;

  const md = renderFeedbackMd([note], {resolveJsxAnchor: (a) => resolveStored(resolver, a, manifest)});
  assert.doesNotMatch(md, /当前定义/, '实例无法确认时，Markdown 不得把定义位置写成「当前定义」');
  assert.match(md, /实例|重新点选/, 'Markdown 应说明实例未复核或需重新点选');
});

// ================================================================
// 第二轮验收后补测（2026-12-01）：W-01…W-10
// 契约：[第二轮验收后裁决 G–L](../doc/feedback-resolution-and-anchors.md#第二轮验收后裁决2026-12-01)
// 与[测试设计 §9.2](../doc/feedback-resolution-and-anchors-test-design.md#92-第二轮验收后补测用例2026-12-01复验-86)。
// W-01 / W-02 / W-05 / W-06 在未修复实现上必须失败（红）；W-03 / W-04 / W-07 /
// W-08 / W-09 / W-10 是护栏，防止修复把已经安全的路径一并放宽。
// ================================================================

/** 命名组件里一个无自身 data-review-id、但有 React key 的元素（点选可确认实例）。 */
const NAMED = `export const Panel = () => (
  <div>
    <span key={1} className="label">hi</span>
  </div>
);
`;

/** 同一父元素下新增一个无关兄弟（不改目标本身）。 */
const NAMED_WITH_SIBLING = `export const Panel = () => (
  <div>
    <span key={1} className="label">hi</span>
    <span className="other">x</span>
  </div>
);
`;

/** 父元素只新增展示属性（不改目标本身）。 */
const NAMED_PARENT_ROLE = `export const Panel = () => (
  <div role="img">
    <span key={1} className="label">hi</span>
  </div>
);
`;

/** 匿名组件（默认导出箭头函数）：没有可稳定识别的组件名。 */
const ANONYMOUS = `export default () => (
  <div>
    <span key={1} className="label">hi</span>
  </div>
);

`;

/** 同文件另一个命名组件里有一份字节完全相同的定义（跨组件、作用域不可比）。 */
const NAMED_PLUS_TWIN_COMPONENT = `${NAMED}
export const Beta = () => (
  <div>
    <span key={1} className="label">hi</span>
  </div>
);
`;

/** 目标元素带自身 data-review-id 的命名组件（阳性护栏）。 */
const NAMED_STABLE = `export const Panel = () => (
  <div>
    <span data-review-id="anchors-stable" className="label">hi</span>
  </div>
);
`;

const NAMED_STABLE_WITH_SIBLING = `export const Panel = () => (
  <div>
    <span data-review-id="anchors-stable" className="label">hi</span>
    <span className="other">x</span>
  </div>
);
`;

/** 动态 data-review-id（表达式）：扫描器无法静态信任，不得当作身份。 */
const NAMED_DYNAMIC_ID = `export const Panel = ({tag}: {tag: string}) => (
  <div>
    <span data-review-id={tag} className="label">hi</span>
  </div>
);
`;

const NAMED_DYNAMIC_ID_EDITED = `export const Panel = ({tag}: {tag: string}) => (
  <div>
    <span data-review-id={tag} className="label">bye</span>
  </div>
);
`;

/** 纯格式重排（contentKey 不变，字节变化）。 */
const NAMED_FORMATTED = `export const Panel = () => (
  <div>
    <span
      key={1}
      className="label"
    >hi</span>
  </div>
);
`;

async function anchorNamed(
  code: string,
  instance: JsxAnchor['instance'],
  file = 'src/Anchors.tsx',
): Promise<{anchor: JsxAnchor; manifest: ReturnType<typeof scan>}> {
  const manifest = scan(code, file);
  const spanId = Object.keys(manifest.definitions).find(
    (id) => (manifest.definitions[id] as any).tagName === 'span',
  )!;
  const anchor = await storedAnchor(manifest, spanId, instance);
  return {anchor, manifest};
}

test('W-01 同范围新增无关兄弟：目标字节未变仍确认，不误报「源码已变」', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const after = scan(NAMED_WITH_SIBLING);

  const v = view(resolveStored(resolver, anchor, after));
  assertNotSourceChanged(v, '新增无关兄弟');
  assertConfirmed(v, '新增无关兄弟');
});

test('W-02 父元素新增展示属性：不因该属性变化降级', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const after = scan(NAMED_PARENT_ROLE);

  const v = view(resolveStored(resolver, anchor, after));
  assertNotSourceChanged(v, '父元素新增展示属性');
  assertConfirmed(v, '父元素新增展示属性');
});

test('W-03 护栏：无关兄弟删除后恢复确认，无中间态残留', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});

  const v = view(resolveStored(resolver, anchor, scan(NAMED)));
  assertConfirmed(v, '无关兄弟删除后');
  assert.equal(v.contentChanged, false, '不得判成内容修改');
});

test('W-04 护栏：创建时即同构多实例之一，删除被锚定项后余项占回同键也不得续认', async () => {
  const resolver = await loadResolver();
  const twins = `export const Panel = () => (
  <div>
    <span key={0} className="a">x</span>
    <span key={1} className="a">x</span>
  </div>
);
`;
  const {anchor} = await anchorNamed(twins, {kind: 'react-key', value: '0'});

  // 删除被锚定的第一个，余项（内容相同）占回原位置。
  const remainder = `export const Panel = () => (
  <div>
    <span key={1} className="a">x</span>
  </div>
);
`;
  const v = view(resolveStored(resolver, anchor, scan(remainder)));
  assertNotConfirmed(v, '同构剩余项占回同键');
  assert.notEqual(v.status, 'exact', '不得把余项判成精确匹配');
  assert.notEqual(v.status, 'moved', '不得把余项判成「已移动」');
});

test('W-05 匿名作用域：安全降级并说明缺作用域证据，不得冒进为可跳转', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(ANONYMOUS, {kind: 'react-key', value: '1'});

  const v = view(resolveStored(resolver, anchor, scan(ANONYMOUS)));
  assertNotConfirmed(v, '匿名组件作用域');
  assert.equal(v.contentChanged, false, '不得把缺作用域证据报成内容变化');
});

test('W-06 旧锚精准命中（同键 + 同字节 + 全表唯一 + 同文件）：只作信息展示，不得跳转', async () => {
  const resolver = await loadResolver();
  const {anchor, manifest} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const legacy = stripStructuralKeys(anchor);

  const v = view(resolveStored(resolver, legacy, manifest));
  assertInfoOnly(v, '旧锚精准命中');
  assert.notEqual(v.jump, 'allowed', '旧锚缺作用域证据，不得提供跳转/复制');
});

test('W-07 护栏：旧锚任一条件不满足（不同文件）即不可用', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const legacy = stripStructuralKeys(anchor);

  const v = view(resolveStored(resolver, legacy, scan(NAMED, 'src/Other.tsx')));
  assertNotConfirmed(v, '旧锚跨文件');
});

test('W-08 护栏：纯格式重排仍解析为「仅格式变化」，不判失效', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});

  const v = view(resolveStored(resolver, anchor, scan(NAMED_FORMATTED)));
  assert.equal(v.contentChanged, false, '仅格式变化不得判成内容修改');
  assert.notEqual(v.status, 'unresolved', '仅格式变化不得判失效');
  assert.equal(v.status, 'formatted', `应判为 formatted，实际 ${v.status}`);
});

test('W-09 护栏：同键同字节但另有一处同标签同字节定义时，快路径不得判 exact', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});

  const v = view(resolveStored(resolver, anchor, scan(NAMED_PLUS_TWIN_COMPONENT)));
  assert.notEqual(v.status, 'exact', '存在跨组件同字节定义时不得判 exact');
  assert.notEqual(v.jump, 'allowed', '原有歧义未消除即不得允许跳转');
});

test('W-10 护栏：读时判定不回写锚点（结构键与作用域证据保持原样）', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const before = JSON.stringify(anchor);

  resolveStored(resolver, anchor, scan(NAMED_WITH_SIBLING));
  assert.equal(JSON.stringify(anchor), before, '解析过程改写了已存锚点');
});

test('W-11 护栏：自身 data-review-id + 无关兄弟新增仍确认并可跳转（阳性）', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED_STABLE, {
    kind: 'data-review-id',
    value: 'anchors-stable',
  });

  const v = view(resolveStored(resolver, anchor, scan(NAMED_STABLE_WITH_SIBLING)));
  assertConfirmed(v, '自身标识 + 无关兄弟');
  assertNotSourceChanged(v, '自身标识 + 无关兄弟');
});

test('W-12 护栏：动态 data-review-id 不构成身份，内容变化不得判 edited', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED_DYNAMIC_ID, {kind: 'react-key', value: '1'});

  const v = view(resolveStored(resolver, anchor, scan(NAMED_DYNAMIC_ID_EDITED)));
  assertNotConfirmed(v, '动态 data-review-id + 内容变化');
  assert.equal(v.contentChanged, false, '动态标识不得单独证明内容变化');
});

// ================================================================
// 第三轮补测（2026-12-01，复验 §9.5）：重复未消除时不得称「已移动」
// 契约：[裁决 J](../doc/feedback-resolution-and-anchors.md#j-l-22-口径统一)、
// [封板规范 A6](../doc/release-process.md#67-第二轮修复方案与可验收标准)、
// [复验 §9.5](../doc/release-v0.2.0-acceptance.md#95-发现原目标未变却报已移动--行号已变化并在重复候选仍在时允许跳转)。
//
// 两条不变量（都直接来自设计 §5.3 与裁决 J，不是新口径）：
//   M：status 为 `moved` ⇒ currentLocation 必须真的不等于已存位置（moved = 只是位置变了）。
//   J：manifest 里仍有同标签同字节定义时，不得允许跳转/复制。
// 矩阵覆盖 同/异组件 × 同/异父结构 × 同字节/格式化同语义；另含删除与阳性。
// ================================================================

/** 一个自包含的命名组件，元素放在给定父结构里。 */
function componentWith(name: string, parent: 'div' | 'section', element: string): string {
  const inner = parent === 'div' ? `  <div>\n    ${element}\n  </div>` : `  <section>\n    <p>${element}</p>\n  </section>`;
  return `export const ${name} = () => (\n${inner}\n);\n`;
}

/** 目标定义在 `Panel` 内；`sameComponent` 决定孪生放进 Panel 还是另一个命名组件。 */
function twinSource(opts: {
  sameComponent: boolean;
  sameParent: boolean;
  twin: string;
}): string {
  const panelElement = `<span key={1} className="label">hi</span>`;
  const panel = opts.sameComponent && opts.sameParent
    ? `export const Panel = () => (\n  <div>\n    ${panelElement}\n    ${opts.twin}\n  </div>\n);\n`
    : opts.sameComponent
      ? `export const Panel = () => (\n  <div>\n    ${panelElement}\n    <section><p>${opts.twin}</p></section>\n  </div>\n);\n`
      : componentWith('Panel', 'div', panelElement) + '\n' + componentWith('Beta', opts.sameParent ? 'div' : 'section', opts.twin);
  return panel;
}

const SPAN_BYTES = `<span key={1} className="label">hi</span>`;
const SPAN_FORMATTED = `<span\n      key={1}\n      className="label"\n    >hi</span>`;

/** 断言不变量 M：只有位置真的变了才允许称 moved。 */
function assertMovedMeansRelocated(v: ResolutionView, anchor: JsxAnchor, label: string): void {
  if (v.status !== 'moved') return;
  const raw = v.raw as any;
  const current = raw?.currentLocation ?? raw?.definition?.current ?? raw?.current ?? null;
  assert.ok(
    current && typeof current.line === 'number' &&
      (current.line !== anchor.start.line || current.column !== anchor.start.column),
    `${label}：判为 moved 时当前位置必须真的变化（原 ${anchor.start.line}:${anchor.start.column}）`,
  );
}

test('X-01 原目标未变、另一命名组件不同父结构出现同字节孪生：不得称「已移动」，重复未消除须禁用动作', async () => {
  const resolver = await loadResolver();
  const {anchor, manifest: before} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});

  const after = scan(
    twinSource({sameComponent: false, sameParent: false, twin: SPAN_BYTES}),
  );
  const v = view(resolveStored(resolver, anchor, after));

  // 前置：目标本身一字节未改、definitionId 仍命中。
  assert.equal(after.definitions[anchor.definitionId]?.sourceSha256, anchor.sourceSha256, '前置：目标字节未变');
  assert.ok(before.definitions[anchor.definitionId], '前置：锚点定义存在');

  assert.notEqual(v.status, 'moved', '位置未变，不得称「已移动」');
  assert.equal(v.contentChanged, false, '目标未变不得判成内容修改');
  assert.notEqual(v.jump, 'allowed', '重复候选仍在时不得允许跳转/复制（裁决 J）');
});

test('X-02 回归矩阵：同组件 × 同父结构（同字节孪生）→ 歧义且禁用动作', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(
    twinSource({sameComponent: true, sameParent: true, twin: SPAN_BYTES}),
  )));
  assertNotConfirmed(v, '同组件 × 同父');
  assert.equal(v.contentChanged, false, '不得判成内容修改');
});

test('X-03 回归矩阵：同组件 × 不同父结构（同字节孪生）→ 歧义且禁用动作', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(
    twinSource({sameComponent: true, sameParent: false, twin: SPAN_BYTES}),
  )));
  assertNotConfirmed(v, '同组件 × 不同父');
});

test('X-04 回归矩阵：异组件 × 同父结构（同字节孪生）→ 歧义且禁用动作', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(
    twinSource({sameComponent: false, sameParent: true, twin: SPAN_BYTES}),
  )));
  assertNotConfirmed(v, '异组件 × 同父');
});

test('X-05 回归矩阵：异组件 × 不同父结构（格式化同语义孪生，原目标未变）→ 不得称「已移动」', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(
    twinSource({sameComponent: false, sameParent: false, twin: SPAN_FORMATTED}),
  )));
  assertMovedMeansRelocated(v, anchor, '异组件 × 不同父 × 格式化孪生');
  assert.equal(v.contentChanged, false, '原目标未变不得判成内容修改');
});

test('X-06 回归矩阵：同组件 × 不同父结构（格式化同语义孪生）→ 不得称「已移动」', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(
    twinSource({sameComponent: true, sameParent: false, twin: SPAN_FORMATTED}),
  )));
  assertMovedMeansRelocated(v, anchor, '同组件 × 不同父 × 格式化孪生');
});

test('X-07 阳性：同一范围真实行移仍判「已移动」并允许跳转', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(`// 顶部两行注释\n// 行号整体下移\n${NAMED}`)));
  assert.equal(v.status, 'moved', `真实行移应判 moved，实际 ${v.status}`);
  assert.equal(v.jump, 'allowed', '真实行移应允许跳转');
  assertMovedMeansRelocated(v, anchor, '真实行移');
});

test('X-08 阳性：同一范围真实纯格式变化仍判「仅格式变化」并允许跳转', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(NAMED_FORMATTED)));
  assert.equal(v.status, 'formatted', `纯格式应判 formatted，实际 ${v.status}`);
  assert.equal(v.contentChanged, false, '纯格式不得判成内容修改');
  assert.equal(v.jump, 'allowed', '纯格式应允许跳转');
});

test('X-09 阳性：唯一自身 data-review-id 仍是独立证据，确认并可跳转', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED_STABLE, {kind: 'data-review-id', value: 'anchors-stable'});
  const v = view(resolveStored(resolver, anchor, scan(NAMED_STABLE)));
  assertConfirmed(v, '唯一自身稳定标识');
});

test('X-10 护栏：删除原目标后，另一组件的同字节定义不得续认为 moved', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(componentWith('Beta', 'section', SPAN_BYTES))));
  assertNotConfirmed(v, '删除后异组件同字节');
  assert.notEqual(v.status, 'moved', '不得把另一组件的同字节定义当成原目标');
});

test('X-11 护栏：删除原目标后，格式化同语义定义也不得续认', async () => {
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const v = view(resolveStored(resolver, anchor, scan(componentWith('Beta', 'section', SPAN_FORMATTED))));
  assertNotConfirmed(v, '删除后异组件格式化同语义');
});

test('X-12 Markdown 投影：重复未消除时不得写「行号已变化 / 当前定义」', async () => {
  const {renderFeedbackMd} = await import('../../src/shared/feedback-md.ts');
  const resolver = await loadResolver();
  const {anchor} = await anchorNamed(NAMED, {kind: 'react-key', value: '1'});
  const after = scan(twinSource({sameComponent: false, sameParent: false, twin: SPAN_BYTES}));

  const note = {
    id: 'x12',
    status: 'open',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    compositionId: 'Anchors-16x9',
    frameAnchor: {absoluteFrame: 10, shotId: 'A1', shotRelativeFrame: 10, actId: 1, actRelativeFrame: 10},
    fingerprint: {
      tagName: 'span',
      text: 'hi',
      attributes: {},
      cssPath: 'div > span',
      bbox: {x: 0, y: 0, width: 1, height: 1},
      sourceLocation: null,
      dataReviewId: null,
      jsxAnchor: anchor,
    },
    category: 'other',
    text: '孪生投影',
    severity: 'normal',
    agentReply: null,
    verifiedAt: null,
  } as any;

  const md = renderFeedbackMd([note], {resolveJsxAnchor: (a) => resolveStored(resolver, a, after)});
  assert.doesNotMatch(md, /行号已变化/, '位置未变时 Markdown 不得写「行号已变化」');
  assert.doesNotMatch(md, /- 当前定义：/, '重复未消除时 Markdown 不得输出「当前定义」');
});
