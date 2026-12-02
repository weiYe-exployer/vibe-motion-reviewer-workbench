/** JSX 精确标注 · 纯函数层单测（manifest 键 / 路径 / 精度 / 哈希）。
 *
 * 只测 `src/shared/jsx-manifest.ts` 的确定性函数，不碰 DOM 与文件系统。
 * 端到端行为（真实点选、落盘、重载、改副本复核）见 `test/e2e/jsx-anchor.test.ts`。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildJsxAnchor,
  classifyJsxAnchor,
  definitionIdOf,
  formatJsxLocation,
  formatJsxRange,
  instanceRiskOf,
  isSafeProjectRelative,
  lookupDefinition,
  parseDefinitionId,
  type JsxManifest,
} from '../../src/shared/jsx-manifest.ts';
import type {JsxAnchor} from '../../src/shared/types.ts';

const sha = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

const TOOTH_SLICE = `<rect
          key={index}
          x={CX - 22}
          y={CY - 224}
          width={44}
          height={40}
          rx={8}
          fill="#ff9a3c"
          transform={\`rotate(\${angle} \${CX} \${CY})\`}
        />`;

const MANIFEST: JsxManifest = {
  version: 1,
  definitions: {
    'src/Act2.tsx:31:9': {
      file: 'src/Act2.tsx',
      tagName: 'rect',
      start: {line: 31, column: 9},
      end: {line: 40, column: 11},
      sourceSha256: sha(TOOTH_SLICE),
    },
  },
};

const ANCHOR: JsxAnchor = {
  definitionId: 'src/Act2.tsx:31:9',
  file: 'src/Act2.tsx',
  tagName: 'rect',
  start: {line: 31, column: 9},
  end: {line: 40, column: 11},
  sourceSha256: sha(TOOTH_SLICE),
  instance: {kind: 'react-key', value: '5'},
  instanceRisk: 'reorder',
  precision: 'element',
};

// ---------------------------------------------------------------- definitionId

test('JSX 键：definitionIdOf 与 parseDefinitionId 互为逆运算', () => {
  const id = definitionIdOf('src/Act2.tsx', {line: 31, column: 9});
  assert.equal(id, 'src/Act2.tsx:31:9');
  assert.deepEqual(parseDefinitionId(id), {file: 'src/Act2.tsx', line: 31, column: 9});
});

test('JSX 键：格式非法的 id 一律解析为 null（不猜测）', () => {
  for (const bad of [
    '',
    'src/Act2.tsx',
    'src/Act2.tsx:31',
    'src/Act2.tsx:0:9',
    'src/Act2.tsx:31:0',
    'src/Act2.tsx:3.5:9',
    'src/Act2.tsx:abc:9',
    'src/Act2.tsx:31:9:extra',
  ]) {
    assert.equal(parseDefinitionId(bad), null, `应拒绝 ${JSON.stringify(bad)}`);
  }
});

test('JSX 键：文件名含冒号时仍从右往左切分', () => {
  assert.deepEqual(parseDefinitionId('src/a:b.tsx:12:3'), {file: 'src/a:b.tsx', line: 12, column: 3});
});

// ---------------------------------------------------------------- 路径安全

test('JSX 路径：项目相对路径通过，绝对/越界/依赖目录一律拒绝', () => {
  for (const good of ['src/Act2.tsx', 'src/a/b/c.tsx', 'index.tsx']) {
    assert.equal(isSafeProjectRelative(good), true, `应接受 ${good}`);
  }
  for (const bad of [
    '',
    '/etc/passwd',
    'C:/proj/src/a.tsx',
    'c:\\proj\\src\\a.tsx',
    '../outside.tsx',
    'src/../outside.tsx',
    'node_modules/react/index.js',
    'src/node_modules/x.tsx',
    './src/a.tsx',
    'src//a.tsx',
    'src\\a.tsx',
  ]) {
    assert.equal(isSafeProjectRelative(bad), false, `应拒绝 ${JSON.stringify(bad)}`);
  }
});

// ---------------------------------------------------------------- buildJsxAnchor

test('JSX 组装：服务端只信 manifest，客户端给的 ID 必须能查到定义', () => {
  const built = buildJsxAnchor({
    manifest: MANIFEST,
    definitionId: 'src/Act2.tsx:31:9',
    instance: {kind: 'react-key', value: '5'},
  });
  assert.ok(built, '应成功组装');
  assert.equal(built!.file, 'src/Act2.tsx');
  assert.deepEqual(built!.start, {line: 31, column: 9});
  assert.deepEqual(built!.end, {line: 40, column: 11});
  assert.equal(built!.sourceSha256, sha(TOOTH_SLICE));
  assert.equal(built!.precision, 'element');
  assert.equal(built!.instanceRisk, 'reorder');
});

test('JSX 组装：定义不存在 / manifest 为空 / 键不自洽 → null（绝不伪造）', () => {
  assert.equal(
    buildJsxAnchor({manifest: MANIFEST, definitionId: 'src/Act2.tsx:99:9', instance: null}),
    null,
  );
  assert.equal(
    buildJsxAnchor({manifest: null, definitionId: 'src/Act2.tsx:31:9', instance: null}),
    null,
  );
  // manifest 里键与 file/start 指向不同位置 → 拒绝
  const inconsistent: JsxManifest = {
    version: 1,
    definitions: {
      'src/Act2.tsx:31:9': {
        file: 'src/Act2.tsx',
        tagName: 'rect',
        start: {line: 32, column: 9},
        end: {line: 40, column: 11},
        sourceSha256: sha('x'),
      },
    },
  };
  assert.equal(
    buildJsxAnchor({manifest: inconsistent, definitionId: 'src/Act2.tsx:31:9', instance: null}),
    null,
  );
  assert.equal(buildJsxAnchor({manifest: MANIFEST, definitionId: 'not-a-key', instance: null}), null);
});

test('JSX 实例风险：只有 data-review-id 是 none，其余都是 reorder', () => {
  assert.equal(instanceRiskOf('data-review-id'), 'none');
  assert.equal(instanceRiskOf('react-key'), 'reorder');
  assert.equal(instanceRiskOf('css-path'), 'reorder');
  assert.equal(instanceRiskOf(null), 'reorder');
});

// ---------------------------------------------------------------- classifyJsxAnchor

test('JSX 复核：无锚点 → container-anchor，不提示复核', () => {
  for (const anchor of [null, undefined]) {
    const verdict = classifyJsxAnchor({anchor, manifest: MANIFEST});
    assert.equal(verdict.precision, 'container-anchor');
    assert.equal(verdict.needsReview, false);
  }
});

test('JSX 复核：哈希一致 → precise-jsx，不提示复核', () => {
  const verdict = classifyJsxAnchor({anchor: ANCHOR, manifest: MANIFEST});
  assert.equal(verdict.precision, 'precise-jsx');
  assert.equal(verdict.needsReview, false);
});

test('JSX 复核：哈希不一致 → precise-jsx-stale，需复核，且不改写锚点', () => {
  const stale: JsxAnchor = {...ANCHOR, sourceSha256: sha('旧的源码切片')};
  const verdict = classifyJsxAnchor({anchor: stale, manifest: MANIFEST});
  assert.equal(verdict.precision, 'precise-jsx-stale');
  assert.equal(verdict.needsReview, true);
  // 传入对象不得被改写
  assert.equal(stale.sourceSha256, sha('旧的源码切片'));
  assert.deepEqual(stale.start, {line: 31, column: 9});
});

test('JSX 复核：manifest 里没有该键（行号漂移）→ unresolved，需复核', () => {
  const drifted: JsxAnchor = {...ANCHOR, definitionId: 'src/Act2.tsx:99:9'};
  const verdict = classifyJsxAnchor({anchor: drifted, manifest: MANIFEST});
  assert.equal(verdict.precision, 'unresolved');
  assert.equal(verdict.needsReview, true);
});

test('JSX 复核：manifest 缺失 → unresolved（无法核实），需复核', () => {
  const verdict = classifyJsxAnchor({anchor: ANCHOR, manifest: null});
  assert.equal(verdict.precision, 'unresolved');
  assert.equal(verdict.needsReview, true);
});

// ---------------------------------------------------------------- 展示文本

test('JSX 展示：位置与范围文本稳定，Agent 可直接照抄', () => {
  assert.equal(formatJsxLocation(ANCHOR), 'src/Act2.tsx:31:9');
  assert.equal(formatJsxRange(ANCHOR), '31:9 – 40:11');
});

// ---------------------------------------------------------------- lookup

test('JSX 查表：键存在返回定义，manifest 版本不符返回 null', () => {
  assert.deepEqual(lookupDefinition(MANIFEST, 'src/Act2.tsx:31:9'), MANIFEST.definitions['src/Act2.tsx:31:9']);
  assert.equal(lookupDefinition(MANIFEST, 'src/Act2.tsx:1:1'), null);
  assert.equal(lookupDefinition(null, 'src/Act2.tsx:31:9'), null);
  assert.equal(
    lookupDefinition({version: 2, definitions: {}} as unknown as JsxManifest, 'src/Act2.tsx:31:9'),
    null,
  );
});
