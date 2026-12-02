/** 定义级定位的浏览器可见行为（真实浏览器，独立夹具的 `~/tmp` 副本）。
 *
 * 依据协调裁决 §定义级定位安全口径：定位优先可信、唯一的**元素自身**稳定标识；
 * 行号只作显示；祖先共享 id / cssPath / 重复 id 不得定义身份；定义可定位不等于
 * 实例可定位；manifest 缺失显示暂不可用，禁止把原位置当成当前位置。
 *
 * 变体通过「复制夹具到 `~/tmp` → 改副本 → 重启工作台触发重新打包」实现，
 * 仓库内夹具只读。断言只看可见文案、跳转入口是否可用、是否提示重新点选。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {uniqueDir} from '../support/fixtures.ts';
import {
  AT,
  closeAnchorE2E,
  copyCurrentControl,
  displayedLocation,
  hasCurrentLocation,
  hasInstanceUnverifiedNotice,
  hasInvalidationNotice,
  hasJumpControl,
  hasRePickNotice,
  lineOf,
  noteItem,
  openAnchorE2E,
  pickAndSave,
  readClipboard,
  readNotes,
  reload,
  writeNotes,
} from './anchor-helpers.ts';

const REPO = path.resolve(import.meta.dirname, '../..');
const FIXTURE_SRC = path.join(REPO, 'test/fixtures/anchor-resolution');

/** 复制夹具到 ~/tmp（node_modules 用软链复用仓库，避免重复安装）。 */
function copyFixture(): string {
  const dir = uniqueDir('vr-anchor-copy');
  fs.cpSync(FIXTURE_SRC, dir, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}node_modules`),
  });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** 在源码里「含 anchorNeedle 的元素」之前插入注释行，模拟行号漂移。 */
function insertLinesBefore(projectDir: string, anchorNeedle: string, lines: string[]): void {
  const file = path.join(projectDir, 'src/index.tsx');
  const text = fs.readFileSync(file, 'utf8');
  const idx = text.indexOf(anchorNeedle);
  assert.ok(idx >= 0, `副本里找不到锚点：${anchorNeedle}`);
  const lineStart = text.lastIndexOf('\n', idx) + 1;
  const indent = text.slice(lineStart, idx).match(/^\s*/)?.[0] ?? '';
  const injected = lines.map((line) => `${indent}${line}`).join('\n');
  fs.writeFileSync(file, text.slice(0, lineStart) + injected + '\n' + text.slice(lineStart));
}

/** 把 `data-review-id` 从原元素移到另一个元素（稳定标识指向另一定义）。 */
function moveStableId(projectDir: string): void {
  const file = path.join(projectDir, 'src/index.tsx');
  let text = fs.readFileSync(file, 'utf8');
  text = text.replace('<circle data-review-id="anchors-stable" ', '<circle ');
  text = text.replace('<rect key={i} ', '<rect data-review-id="anchors-stable" key={i} ');
  fs.writeFileSync(file, text);
}

test('L-01 未修正且当前构建唯一确认：显示当前文件与行号，跳转可用', async () => {
  const copy = copyFixture();
  const e = await openAnchorE2E('res-e2e-loc-confirmed', {projectDir: copy});
  try {
    const text = `唯一定位-${Date.now()}`;
    await pickAndSave(e, AT.stable, text);
    await reload(e);

    const item = noteItem(e.page, text);
    await item.first().waitFor({timeout: 10000});
    assert.equal(await hasCurrentLocation(item.first()), true, '唯一确认时应显示当前定义/位置');
    assert.equal(await hasJumpControl(item.first()), true, '唯一确认时应提供跳转入口');

    // 显示的行号必须是**当前**源码里的行号（行号只是显示信息，但也得是真的）。
    const shown = await displayedLocation(item.first());
    const current = lineOf(copy, 'data-review-id="anchors-stable"');
    assert.ok(shown, '应显示当前文件与行号');
    assert.equal(shown!.file, 'src/index.tsx');
    assert.equal(shown!.line, current.line, `显示的行号应为当前行 ${current.line}，实际 ${shown!.line}`);
  } finally {
    await closeAnchorE2E(e);
  }
});

test('L-04 同定义两个无 key 实例：提示重新点选，不提供跳转', async () => {
  const copy = copyFixture();
  const e = await openAnchorE2E('res-e2e-loc-ambiguous', {projectDir: copy});
  try {
    const text = `同构实例-${Date.now()}`;
    await pickAndSave(e, AT.pairFirst, text);
    await reload(e);

    const item = noteItem(e.page, text);
    await item.first().waitFor({timeout: 10000});
    assert.equal(await hasJumpControl(item.first()), false, '实例不可区分时不得提供跳转入口');
    assert.equal(await hasCurrentLocation(item.first()), false, '实例不可区分时不得显示当前定义');
    assert.equal(await hasRePickNotice(item.first()), true, '实例不可区分时应提示重新点选');
  } finally {
    await closeAnchorE2E(e);
  }
});

test('L-05 定义已删除：提示定位失效，跳转停用', async () => {
  const copy = copyFixture();
  const text = `删除后定位-${Date.now()}`;

  // 先建意见（源码仍含目标元素）。
  const first = await openAnchorE2E('res-e2e-loc-deleted', {projectDir: copy});
  let note: any;
  try {
    note = await pickAndSave(first, AT.stable, text);
  } finally {
    await closeAnchorE2E(first);
  }

  // 删除副本里的目标元素，重启工作台。
  const file = path.join(copy, 'src/index.tsx');
  const source = fs.readFileSync(file, 'utf8');
  const needle = '<circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ffd489" />';
  assert.ok(source.includes(needle), '副本里找不到待删除元素');
  fs.writeFileSync(file, source.replace(needle, ''));

  const second = await openAnchorE2E('res-e2e-loc-deleted-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    assert.equal(await hasJumpControl(item.first()), false, '定义删除后不得提供跳转');
    assert.equal(await hasCurrentLocation(item.first()), false, '定义删除后不得显示当前定义');
    assert.equal(await hasInvalidationNotice(item.first()), true, '定义删除后应提示定位失效');
    assert.ok(note.fingerprint, '前置：意见应带精确锚点');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('L-07 行号漂移、定义不变：仍确认并显示当前行号，不要求重新点选', async () => {
  const copy = copyFixture();
  const text = `行移后定位-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-loc-moved', {projectDir: copy});
  try {
    await pickAndSave(first, AT.stable, text);
  } finally {
    await closeAnchorE2E(first);
  }

  insertLinesBefore(copy, '<circle data-review-id="anchors-stable"', [
    '// 上方插入注释，行号整体下移',
    '// 定义内容不变',
  ]);

  const second = await openAnchorE2E('res-e2e-loc-moved-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    assert.equal(await hasCurrentLocation(item.first()), true, '行号漂移不应丢失当前定位');
    assert.equal(await hasJumpControl(item.first()), true, '行号漂移后仍应允许跳转');
    assert.equal(await hasInvalidationNotice(item.first()), false, '行号漂移不得判为定位失效');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('L-09 稳定 ID 被移到另一定义：提示身份冲突，不静默改指新定义', async () => {
  const copy = copyFixture();
  const text = `稳定标识变体-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-loc-conflict', {projectDir: copy});
  try {
    await pickAndSave(first, AT.stable, text);
  } finally {
    await closeAnchorE2E(first);
  }

  moveStableId(copy);

  const second = await openAnchorE2E('res-e2e-loc-conflict-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.equal(await hasJumpControl(item.first()), false, '身份冲突时不得提供跳转');
    assert.match(body, /身份|冲突|重新点选/, '稳定 ID 改指另一定义时应提示身份冲突，而不是只报「源码已变更」');
  } finally {
    await closeAnchorE2E(second);
  }
});

// ================================================================
// 验收后补测（2026-12-01）：真实浏览器证据
// 契约：[验收后裁决 A–E](../doc/feedback-resolution-and-anchors.md#验收后裁决2026-12-01)。
// V-01 / V-03 / V-04 / V-05 / V-07 为红测（未修复时必须失败）；
// V-10 / V-11 是阳性对照，防止修复把原本可用的路径一并收紧。
// ================================================================

/** 在副本源码里把一段片段替换成另一段（保持其余行不变）。 */
function replaceInFixture(projectDir: string, from: string, to: string): void {
  const file = path.join(projectDir, 'src/index.tsx');
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(from), `副本里找不到待替换片段：${from}`);
  fs.writeFileSync(file, text.replace(from, to));
}

/**
 * 让同一个 `data-review-id` 同时出现在 `<circle>` 与 `<rect>` 上（跨标签同名 id）。
 *
 * `editCircleFill` 为真时只改 circle 的 `fill`（内容变化），两个元素都保留，
 * 以此区分「跨标签重复」与「元素改了标签」。
 */
function duplicateStableIdOnRect(projectDir: string, editCircleFill: boolean): void {
  const file = path.join(projectDir, 'src/index.tsx');
  let text = fs.readFileSync(file, 'utf8');
  const circle = '<circle data-review-id="anchors-stable" cx={160} cy={160} r={50} fill="#ffd489" />';
  assert.ok(text.includes(circle), '副本里找不到 anchors-stable 的 circle');
  const rect = '<rect data-review-id="anchors-stable" x={110} y={110} width={100} height={100} fill="#ffd489" />';
  // 在 circle 之后新增一个带同名 id 的 rect；可选地改 circle 的 fill。
  const nextCircle = editCircleFill
    ? circle.replace('fill="#ffd489"', 'fill="#ff0000"')
    : circle;
  text = text.replace(circle, `${nextCircle}\n        ${rect}`);
  fs.writeFileSync(file, text);
}

test('V-01 唯一定义、实例只有 cssPath：定义可作信息展示，但必须提示实例未复核 / 重新点选，且无复制与跳转', async () => {
  const copy = copyFixture();
  const e = await openAnchorE2E('res-e2e-v01-csspath', {projectDir: copy});
  try {
    const text = `仅cssPath实例-${Date.now()}`;
    const note = await pickAndSave(e, AT.cssOnly, text);
    // 前置：真实点选确实只拿到 cssPath 实例线索（无自身 id、无 key）。
    assert.equal(note.fingerprint?.jsxAnchor?.instance?.kind, 'css-path', '前置：实例线索应为 css-path');

    await reload(e);
    const item = noteItem(e.page, text);
    await item.first().waitFor({timeout: 10000});

    // 定义可作信息展示：仍显示原定义（可读），但不得点亮当前定位/复制/跳转。
    assert.equal(await hasJumpControl(item.first()), false, '实例无法确认时不得提供跳转/复制入口');
    assert.equal(await hasCurrentLocation(item.first()), false, '实例无法确认时不得把定义可定位当成当前定位');
    assert.equal(
      await hasInstanceUnverifiedNotice(item.first()),
      true,
      '实例无法确认时应提示「实例按创建时记录，未在当前构建复核」/需重新点选',
    );
    assert.equal(await hasRePickNotice(item.first()), true, '实例无法确认时应提示重新点选');
  } finally {
    await closeAnchorE2E(e);
  }
});

test('V-03 同构兄弟删除被锚定的那个、保留另一个：不得显示「已移动」并指向剩下的兄弟', async () => {
  const copy = copyFixture();
  const text = `删除同构兄弟-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-v03-twin', {projectDir: copy});
  let note: any;
  try {
    note = await pickAndSave(first, AT.pairFirst, text);
  } finally {
    await closeAnchorE2E(first);
  }
  // 前置：两个同构 circle 无自身 id、无 key，实例只能是 cssPath。
  assert.equal(note.fingerprint?.jsxAnchor?.instance?.kind, 'css-path', '前置：实例线索应为 css-path');

  // 删掉第一个 circle（被锚定的那个），保留第二个；剩余元素源码完全相同。
  replaceInFixture(
    copy,
    '        <circle cx={1050} cy={200} r={40} fill="#f4a282" />\n        <circle cx={1050} cy={200} r={40} fill="#f4a282" />',
    '        <circle cx={1050} cy={200} r={40} fill="#f4a282" />',
  );

  const second = await openAnchorE2E('res-e2e-v03-twin-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.equal(await hasJumpControl(item.first()), false, '不得提供跳转到剩下那个兄弟的入口');
    assert.equal(await hasCurrentLocation(item.first()), false, '不得把剩下的兄弟显示为当前定义');
    assert.doesNotMatch(body, /已移动/, '不得把剩下的兄弟当成「已移动」的原目标');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('V-04 跨标签同名 data-review-id（原定义未变）：判歧义，无「精确 JSX」徽标，无跳转', async () => {
  const copy = copyFixture();
  const text = `跨标签同名-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-v04-cross-tag', {projectDir: copy});
  try {
    await pickAndSave(first, AT.stable, text);
  } finally {
    await closeAnchorE2E(first);
  }

  // 把 circle 换成 rect，沿用同一个 data-review-id：原 circle 内容未变，但同名标识跨标签重复。
  duplicateStableIdOnRect(copy, false);

  const second = await openAnchorE2E('res-e2e-v04-cross-tag-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.equal(await hasJumpControl(item.first()), false, '跨标签同名 id 时不得提供跳转');
    assert.equal(await hasCurrentLocation(item.first()), false, '跨标签同名 id 时不得显示当前定义');
    assert.doesNotMatch(body, /精确 JSX/, '跨标签同名 id 不得判为精确匹配');
    assert.match(body, /重新点选|歧义|不唯一|重复/, '跨标签同名 id 应提示歧义 / 重新点选');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('V-05 跨标签同名 id 且原 circle 内容已改：判歧义，不得判「定义内容已变化」', async () => {
  const copy = copyFixture();
  const text = `跨标签同名已改-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-v05-cross-tag', {projectDir: copy});
  try {
    await pickAndSave(first, AT.stable, text);
  } finally {
    await closeAnchorE2E(first);
  }

  duplicateStableIdOnRect(copy, true);

  const second = await openAnchorE2E('res-e2e-v05-cross-tag-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.equal(await hasJumpControl(item.first()), false, '跨标签同名 id 时不得提供跳转');
    assert.doesNotMatch(body, /定义内容已变化/, '不得用不唯一的标识续认内容变化');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('V-07 无自身稳定标识：删除原定义后，另一文件唯一同字节定义不得续认为可跳转', async () => {
  const copy = copyFixture();
  const text = `跨文件同字节-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-v07-cross-file', {projectDir: copy});
  let note: any;
  try {
    note = await pickAndSave(first, AT.cssOnly, text);
  } finally {
    await closeAnchorE2E(first);
  }
  assert.equal(note.fingerprint?.jsxAnchor?.instance?.kind, 'css-path', '前置：实例线索应为 css-path');
  const storedSlice = note.fingerprint.jsxAnchor as any;

  // 删除原 ellipse；在另一文件里放一个字节完全相同的 ellipse（不同作用域）。
  replaceInFixture(copy, '\n        <ellipse cx={100} cy={500} rx={40} ry={25} fill="#9fd3ff" />', '');
  fs.writeFileSync(
    path.join(copy, 'src/Elsewhere.tsx'),
    `import React from 'react';\n\nexport const Elsewhere: React.FC = () => (\n  <svg width={200} height={200}>\n    <ellipse cx={100} cy={500} rx={40} ry={25} fill="#9fd3ff" />\n  </svg>\n);\n`,
  );
  // 让新文件参与打包：在入口里引用它（渲染到画面外不影响点选）。
  replaceInFixture(copy, "import {AbsoluteFill", "import {Elsewhere} from './Elsewhere';\nimport {AbsoluteFill");
  replaceInFixture(copy, '    </AbsoluteFill>', '      <Elsewhere />\n    </AbsoluteFill>');

  const second = await openAnchorE2E('res-e2e-v07-cross-file-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    assert.equal(await hasJumpControl(item.first()), false, '跨作用域唯一同字节候选不得提供跳转');
    assert.equal(await hasCurrentLocation(item.first()), false, '跨作用域唯一同字节候选不得显示为当前位置');
    assert.ok(storedSlice.sourceSha256, '前置：锚点应带内容哈希');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('V-10 阳性：定位唯一确认且未修正时，「复制当前源码位置」真实写入剪贴板并显示已复制', async () => {
  const copy = copyFixture();
  const e = await openAnchorE2E('res-e2e-v10-copy', {projectDir: copy});
  try {
    const text = `复制当前路径-${Date.now()}`;
    await pickAndSave(e, AT.stable, text);
    await reload(e);

    const item = noteItem(e.page, text);
    await item.first().waitFor({timeout: 10000});
    const copyBtn = copyCurrentControl(item.first());
    assert.equal(await copyBtn.count(), 1, '唯一确认时应提供「复制当前源码位置」入口');

    const saved = readNotes(e.reviewDir).find((n) => n.text === text);
    const anchor = saved?.fingerprint?.jsxAnchor;
    assert.ok(anchor, '前置：意见应带精确锚点');
    const current = lineOf(copy, 'data-review-id="anchors-stable"');
    assert.equal(current.line, anchor.start.line, '前置：行号未漂移');

    await copyBtn.click();
    await e.page.waitForTimeout(200);

    const clip = (await readClipboard(e.page)).trim();
    assert.equal(
      clip,
      `${anchor.file}:${anchor.start.line}:${anchor.start.column}`,
      `剪贴板应为当前源码路径:行:列，实际 ${clip}`,
    );
    const status = await item.first().locator('[data-testid=jsx-anchor-copy-status]').textContent();
    assert.match(status ?? '', /已复制/, '复制成功后应显示「已复制」');
  } finally {
    await closeAnchorE2E(e);
  }
});

test('V-11 阳性：旧通用 POST 改状态仍可用，旧数据可读，日常 /complete 无需再点「已验证」', async () => {
  const copy = copyFixture();
  const e = await openAnchorE2E('res-e2e-v11-legacy', {projectDir: copy});
  try {
    const text = `旧路径兼容-${Date.now()}`;
    const note = await pickAndSave(e, AT.stable, text);

    // 旧通用 POST：open → fixed（审阅者手工路径），不走 /complete，不写回执。
    // 只提交允许的输入字段（台账字段由服务端生成，客户端提交会被 400 拒绝）。
    const res = await fetch(`${e.server.url}/api/feedback`, {
      method: 'POST',
      headers: {'content-type': 'application/json', origin: e.server.url},
      body: JSON.stringify({
        id: note.id,
        compositionId: note.compositionId,
        frameAnchor: note.frameAnchor,
        fingerprint: note.fingerprint,
        category: note.category,
        text: note.text,
        severity: note.severity,
        status: 'fixed',
        expectedRevision: note.revision,
      }),
    });
    assert.equal(res.status, 200, `旧通用 POST 应仍可用：${res.status} ${await res.text()}`);
    const saved = readNotes(e.reviewDir).find((n) => n.id === note.id);
    assert.equal(saved?.status, 'fixed', '旧通用 POST 应把状态改为 fixed');
    assert.equal(saved?.agentReceipt ?? null, null, '旧通用 POST 不写 Agent 回执');
  } finally {
    await closeAnchorE2E(e);
  }
});

// ================================================================
// 第二轮验收后补测（2026-12-01）：真实浏览器证据
// 契约：[第二轮验收后裁决 G–L](../doc/feedback-resolution-and-anchors.md#第二轮验收后裁决2026-12-01)。
// W-01 / W-02 / W-06 在未修复实现上必须失败（红）；W-13 是阳性护栏。
// ================================================================

/** 在 `<svg>` 末尾追加一个无关元素（目标本身字节不变）。 */
function appendUnrelatedSibling(projectDir: string): void {
  replaceInFixture(
    projectDir,
    '      </svg>',
    '        <rect x={5} y={5} width={12} height={12} fill="#224466" />\n      </svg>',
  );
}

/** 给父 `<svg>` 增加一个纯展示属性（目标本身字节不变）。 */
function addParentDisplayAttr(projectDir: string): void {
  replaceInFixture(projectDir, '<svg width={W} height={H}', '<svg role="img" width={W} height={H}');
}

/** 去掉已存意见锚点里的结构/作用域证据键，模拟「旧锚」。 */
function stripAnchorEvidence(reviewDir: string, noteId: string): void {
  const notes = readNotes(reviewDir);
  const note = notes.find((n) => n.id === noteId);
  assert.ok(note?.fingerprint?.jsxAnchor, '前置：意见应带精确锚点');
  const anchor = note.fingerprint.jsxAnchor;
  for (const key of ['contentKey', 'contextKey', 'scopeKey', 'sameScopeCandidates', 'stableId']) {
    delete anchor[key];
  }
  writeNotes(reviewDir, notes);
}

test('W-01 同范围新增无关兄弟：目标字节未变仍确认，不显示「源码已变」，跳转可用', async () => {
  const copy = copyFixture();
  const text = `无关兄弟-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-w01-sibling', {projectDir: copy});
  let note: any;
  try {
    note = await pickAndSave(first, AT.instance1, text);
  } finally {
    await closeAnchorE2E(first);
  }
  assert.equal(note.fingerprint?.jsxAnchor?.instance?.kind, 'react-key', '前置：实例线索应为 react-key');

  appendUnrelatedSibling(copy);

  const second = await openAnchorE2E('res-e2e-w01-sibling-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.doesNotMatch(body, /源码已变/, '无关兄弟新增不得误报「源码已变」');
    assert.equal(await hasCurrentLocation(item.first()), true, '字节未变应仍显示当前定义');
    assert.equal(await hasJumpControl(item.first()), true, '实例与定义都可确认时应允许跳转');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('W-02 父元素新增展示属性：不因该属性变化降级', async () => {
  const copy = copyFixture();
  const text = `父展示属性-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-w02-parent', {projectDir: copy});
  try {
    await pickAndSave(first, AT.instance1, text);
  } finally {
    await closeAnchorE2E(first);
  }

  addParentDisplayAttr(copy);

  const second = await openAnchorE2E('res-e2e-w02-parent-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.doesNotMatch(body, /源码已变/, '父展示属性变化不得误报「源码已变」');
    assert.equal(await hasCurrentLocation(item.first()), true, '仍应显示当前定义');
    assert.equal(await hasJumpControl(item.first()), true, '仍应允许跳转');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('W-06 旧锚精准命中：只作信息展示，无跳转与复制，也不报「源码已变」', async () => {
  const copy = copyFixture();
  const e = await openAnchorE2E('res-e2e-w06-legacy', {projectDir: copy});
  try {
    const text = `旧锚信息展示-${Date.now()}`;
    const note = await pickAndSave(e, AT.instance1, text);
    stripAnchorEvidence(e.reviewDir, note.id);
    const bytesBefore = fs.readFileSync(path.join(e.reviewDir, 'feedback.json'), 'utf8');

    await reload(e);

    const item = noteItem(e.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.equal(await hasJumpControl(item.first()), false, '旧锚缺作用域证据不得提供跳转/复制');
    assert.equal(await copyCurrentControl(item.first()).count(), 0, '旧锚不得出现复制当前源码位置');
    assert.doesNotMatch(body, /源码已变/, '旧锚同键同字节不得报「源码已变」');
    // 只读：读时判定不回写，文件字节不变。
    const bytesAfter = fs.readFileSync(path.join(e.reviewDir, 'feedback.json'), 'utf8');
    assert.equal(bytesAfter, bytesBefore, '读时判定不得改写 feedback.json');
  } finally {
    await closeAnchorE2E(e);
  }
});

test('W-13 护栏：自身 data-review-id + 无关兄弟新增仍确认并可跳转（阳性）', async () => {
  const copy = copyFixture();
  const text = `稳定标识无关兄弟-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-w13-stable', {projectDir: copy});
  let note: any;
  try {
    note = await pickAndSave(first, AT.stable, text);
  } finally {
    await closeAnchorE2E(first);
  }
  assert.equal(note.fingerprint?.jsxAnchor?.instance?.kind, 'data-review-id', '前置：实例线索应为 data-review-id');

  appendUnrelatedSibling(copy);

  const second = await openAnchorE2E('res-e2e-w13-stable-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.doesNotMatch(body, /源码已变/, '自身标识 + 无关兄弟不得误报「源码已变」');
    assert.equal(await hasCurrentLocation(item.first()), true, '自身标识应保持可确认');
    assert.equal(await hasJumpControl(item.first()), true, '自身标识应保持可跳转');
  } finally {
    await closeAnchorE2E(second);
  }
});

// ================================================================
// 第三轮补测（2026-12-01，复验 §9.5）：重复未消除时不得显示「已移动」或复制
// 契约：[裁决 J](../doc/feedback-resolution-and-anchors.md#j-l-22-口径统一)、
// [复验 §9.5](../doc/release-v0.2.0-acceptance.md#95-发现原目标未变却报已移动--行号已变化并在重复候选仍在时允许跳转)。
// X-13 是红测；X-14 是阳性（真实行移仍可跳转）。
// ================================================================

/** 在夹具里新增另一个命名组件，内部用不同父结构（section > p）放一份同字节 map 元素。 */
function appendTwinComponent(projectDir: string): void {
  const file = path.join(projectDir, 'src/index.tsx');
  let text = fs.readFileSync(file, 'utf8');
  const beta = `
const Beta: React.FC = () => (
  <section>
    <p>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={240 + i * 140} y={250} width={80} height={80} fill="#7fe5cb" />
      ))}
    </p>
  </section>
);
`;
  assert.ok(text.includes('export const Root: React.FC = () => ('), '副本里找不到 Root 组件');
  text = text.replace('export const Root: React.FC = () => (', `${beta}\nexport const Root: React.FC = () => (`);
  assert.ok(text.includes('      </svg>\n    </AbsoluteFill>'), '副本里找不到舞台收尾');
  text = text.replace('      </svg>\n    </AbsoluteFill>', '      </svg>\n      <Beta />\n    </AbsoluteFill>');
  fs.writeFileSync(file, text);
}

test('X-13 原目标未变、另一命名组件不同父结构出现同字节孪生：不得显示「已移动 / 行号已变化」，重复未消除须禁用复制与跳转', async () => {
  const copy = copyFixture();
  const text = `异组件孪生-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-x13-twin', {projectDir: copy});
  let note: any;
  try {
    note = await pickAndSave(first, AT.instance1, text);
  } finally {
    await closeAnchorE2E(first);
  }
  assert.equal(note.fingerprint?.jsxAnchor?.instance?.kind, 'react-key', '前置：实例线索应为 react-key');
  const anchor = note.fingerprint.jsxAnchor as any;
  assert.equal(typeof anchor.scopeKey, 'string', '前置：新锚应带 scopeKey');
  assert.equal(anchor.sameScopeCandidates, 1, '前置：创建时同范围唯一');

  appendTwinComponent(copy);

  const second = await openAnchorE2E('res-e2e-x13-twin-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.doesNotMatch(body, /已移动/, '位置未变不得显示「已移动」');
    assert.doesNotMatch(body, /行号已变化/, '位置未变不得显示「行号已变化」');
    assert.equal(await copyCurrentControl(item.first()).count(), 0, '重复候选仍在时不得提供复制入口');
    assert.equal(await hasJumpControl(item.first()), false, '重复候选仍在时不得提供跳转');
  } finally {
    await closeAnchorE2E(second);
  }
});

test('X-14 阳性：同一范围真实行移仍显示「已移动」并允许复制', async () => {
  const copy = copyFixture();
  const text = `真实行移-${Date.now()}`;

  const first = await openAnchorE2E('res-e2e-x14-move', {projectDir: copy});
  try {
    await pickAndSave(first, AT.instance1, text);
  } finally {
    await closeAnchorE2E(first);
  }

  insertLinesBefore(copy, '{[0, 1, 2].map((i) => (', [
    '// 顶部插入注释',
    '// 目标定义不变，只是行号下移',
  ]);

  const second = await openAnchorE2E('res-e2e-x14-move-2', {
    projectDir: copy,
    reviewDir: first.reviewDir,
  });
  try {
    const item = noteItem(second.page, text);
    await item.first().waitFor({timeout: 10000});
    const body = (await item.first().textContent()) ?? '';
    assert.match(body, /已移动/, '真实行移应显示「已移动」');
    assert.equal(await hasJumpControl(item.first()), true, '真实行移应允许复制/跳转');
  } finally {
    await closeAnchorE2E(second);
  }
});
