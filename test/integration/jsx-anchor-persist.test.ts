/** JSX 精确标注 · 落盘与投影（集成，进程内服务 + 真实 HTTP + 真实磁盘）。
 *
 * 审计要求：`jsxAnchor` 与原标注**一起**写进现有 `feedback.json`，`feedback.md`
 * 投影精确路径/范围/实例，**无持久化 sidecar**；旧反馈照常可读。
 *
 * 这里不点浏览器（那是 e2e 的职责），只验证服务端契约：
 *  - 客户端只送 `definitionId` + 实例，文件/范围/哈希由服务端用可信 manifest 补齐；
 *  - 伪造的 definitionId / 越界文件不会落盘；
 *  - 编辑时不带 jsxAnchorInput → 原锚点原样保留（不漂移）；
 *  - 删除后 `feedback.json` 与 `feedback.md` 同步，无遗留 sidecar 文件。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {scanProject} from '../../src/server/jsx-manifest.ts';
import {definitionIdOf} from '../../src/shared/jsx-manifest.ts';
import {freshReviewDir, startTestServer, api, json, makeInput, FIXTURE, MINI} from './helpers.ts';

/** 从 mini 夹具里取一个真实的 `<h1>` 定义（manifest 由同一扫描器生成）。 */
function pickDefinition() {
  const scan = scanProject({projectDir: FIXTURE, entryDir: path.join(FIXTURE, 'src')});
  const entry = Object.values(scan.manifest.definitions).find((d) => d.file.endsWith('index.tsx') && d.tagName === 'h1');
  assert.ok(entry, 'mini 夹具里应有一个 <h1> 定义');
  return {definitionId: definitionIdOf(entry.file, entry.start), definition: entry};
}

function readFeedbackFile(reviewDir: string): any[] {
  return JSON.parse(fs.readFileSync(path.join(reviewDir, 'feedback.json'), 'utf8'));
}

/** 一个合法的元素指纹（精确锚点挂在它上面；整帧意见没有指纹，无法承载 jsxAnchor）。 */
function elementFingerprint(overrides: Record<string, unknown> = {}) {
  return {
    tagName: 'h1',
    text: 'MINI FIXTURE',
    attributes: {},
    cssPath: 'div:nth-child(1) > h1:nth-child(1)',
    bbox: {x: 10, y: 20, width: 100, height: 40},
    sourceLocation: {file: 'src/index.tsx', line: 20, column: 7},
    dataReviewId: null,
    ...overrides,
  };
}

test('JSX 落盘：POST 只送 definitionId，服务端补齐 file/范围/哈希并写入 feedback.json', async () => {
  const {definitionId, definition} = pickDefinition();
  const s = await startTestServer('jsx-persist-create');
  try {
    const res = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        text: '精确锚点意见',
        fingerprint: elementFingerprint(),
        jsxAnchorInput: {definitionId, instance: {kind: 'react-key', value: '0'}},
      }),
    );
    assert.equal(res.status, 200, res.body);
    const note = json(res);

    const anchor = note.fingerprint.jsxAnchor;
    assert.ok(anchor, '响应里应有 jsxAnchor');
    assert.equal(anchor.file, definition.file);
    assert.deepEqual(anchor.start, definition.start);
    assert.deepEqual(anchor.end, definition.end);
    assert.equal(anchor.sourceSha256, definition.sourceSha256);
    assert.equal(anchor.precision, 'element');
    assert.equal(anchor.instanceRisk, 'reorder');

    // 真的落进了现有 feedback.json（不是 sidecar）
    const stored = readFeedbackFile(s.reviewDir).find((n) => n.id === note.id);
    assert.ok(stored, 'feedback.json 里找不到该意见');
    assert.deepEqual(stored.fingerprint.jsxAnchor, anchor);

    // 没有 sidecar 文件
    const files = fs.readdirSync(s.reviewDir);
    for (const name of files) {
      assert.doesNotMatch(name, /jsx/i, `不应产生 sidecar 文件：${name}`);
    }
  } finally {
    s.close();
  }
});

test('JSX 落盘：伪造 definitionId / 越界文件 → 不落精确锚点（降级为容器锚点，绝不伪造）', async () => {
  const s = await startTestServer('jsx-persist-forged');
  try {
    for (const definitionId of [
      'src/index.tsx:9999:1', // 不存在的定义
      '/etc/passwd:1:1', // 绝对路径
      'node_modules/react/index.js:1:1', // 依赖目录
      'src/../../outside.tsx:1:1', // 越界
      'garbage', // 格式非法
    ]) {
      const res = await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({
          text: `伪造 ${definitionId}`,
          fingerprint: elementFingerprint(),
          jsxAnchorInput: {definitionId, instance: null},
        }),
      );
      assert.equal(res.status, 200, `伪造 ${definitionId} 不应 5xx：${res.body}`);
      const note = json(res);
      assert.equal(
        note.fingerprint?.jsxAnchor ?? null,
        null,
        `伪造 ${definitionId} 被写成了精确锚点：${JSON.stringify(note.fingerprint?.jsxAnchor)}`,
      );
    }

    // 全部落盘后：没有任何一条带 jsxAnchor
    for (const note of readFeedbackFile(s.reviewDir)) {
      assert.equal(note.fingerprint?.jsxAnchor ?? null, null, `note ${note.id} 带了不该有的锚点`);
    }
  } finally {
    s.close();
  }
});

test('JSX 落盘：编辑（回显原指纹、不带 jsxAnchorInput）原样保留锚点；feedback.md 投影精确位置', async () => {
  const {definitionId, definition} = pickDefinition();
  const s = await startTestServer('jsx-persist-update');
  try {
    const created = json(
      await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({
          text: '原始文案',
          fingerprint: elementFingerprint(),
          jsxAnchorInput: {definitionId, instance: {kind: 'data-review-id', value: 'stable-id'}},
        }),
      ),
    );
    const anchorBefore = created.fingerprint.jsxAnchor;
    assert.ok(anchorBefore);
    assert.equal(anchorBefore.instanceRisk, 'none', 'data-review-id 不应有重排风险');

    // 与 UI 的「改状态」一致：回显该 note 的完整指纹（其中已含 jsxAnchor），不带 jsxAnchorInput。
    const updated = json(
      await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({
          id: created.id,
          text: '改过的文案',
          fingerprint: {...created.fingerprint},
          status: 'fixed',
        }),
      ),
    );
    assert.deepEqual(
      updated.fingerprint.jsxAnchor,
      anchorBefore,
      '编辑文案/状态不应改写精确锚点',
    );

    // MD 投影：文件 + 范围 + 实例都在，Agent 可直接照抄
    const md = fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');
    assert.match(md, new RegExp(`JSX 定义：\`${definition.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:${definition.start.line}:${definition.start.column}\``));
    assert.match(md, new RegExp(`范围 \`${definition.start.line}:${definition.start.column}–${definition.end.line}:${definition.end.column}\``));
    assert.match(md, /实例 `data-review-id=stable-id`/);
    assert.match(md, /改过的文案/);
  } finally {
    s.close();
  }
});

test('JSX 落盘：锚点随指纹走——改选别的元素时旧锚点被替换/清空，不会残留到新目标上', async () => {
  const {definitionId} = pickDefinition();
  const s = await startTestServer('jsx-persist-reanchor');
  try {
    const created = json(
      await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({
          text: '先钉在 h1',
          fingerprint: elementFingerprint(),
          jsxAnchorInput: {definitionId, instance: null},
        }),
      ),
    );
    assert.ok(created.fingerprint.jsxAnchor, '前置：应有精确锚点');

    // 改选到一个非 JSX 目标（整帧背景）：指纹换了、没有 jsxAnchorInput。
    // 语义：锚点属于「当前指纹」，必须随指纹一起被替换，不能留在旧位置假装精确。
    const changed = json(
      await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({
          id: created.id,
          text: '改选背景',
          fingerprint: elementFingerprint({tagName: 'rect', cssPath: 'svg:nth-child(1) > rect:nth-child(1)'}),
        }),
      ),
    );
    assert.equal(
      changed.fingerprint.jsxAnchor ?? null,
      null,
      '改选其它元素后仍带着旧目标的精确锚点（会误导 Agent 去改错位置）',
    );
  } finally {
    s.close();
  }
});

test('JSX 落盘：旧反馈（无 jsxAnchor 字段）照常读取，精度为容器锚点，不被改写', async () => {
  const reviewDir = freshReviewDir('jsx-persist-legacy');
  const legacy = [
    {
      id: 'note-old-1',
      status: 'open',
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
      compositionId: MINI.id,
      frameAnchor: {absoluteFrame: 10, shotId: MINI.id, shotRelativeFrame: 10, actId: null, actRelativeFrame: null},
      fingerprint: {
        tagName: 'h1',
        text: 'MINI FIXTURE',
        attributes: {},
        cssPath: 'div:nth-child(1) > h1:nth-child(1)',
        bbox: {x: 10, y: 20, width: 100, height: 40},
        sourceLocation: {file: 'src/index.tsx', line: 20, column: 7},
        dataReviewId: null,
        // 注意：没有 jsxAnchor
      },
      category: 'copy',
      text: '旧意见',
      severity: 'normal',
      agentReply: null,
      verifiedAt: null,
    },
  ];
  fs.writeFileSync(path.join(reviewDir, 'feedback.json'), `${JSON.stringify(legacy, null, 2)}\n`);
  const before = fs.readFileSync(path.join(reviewDir, 'feedback.json'), 'utf8');

  const s = await startTestServer('jsx-persist-legacy-srv', {reviewDir});
  try {
    const res = await api(s, 'GET', '/api/feedback');
    assert.equal(res.status, 200, res.body);
    const notes = json(res).notes ?? json(res);
    const list = Array.isArray(notes) ? notes : notes.notes;
    assert.equal(list.length, 1);
    assert.equal(list[0].text, '旧意见');
    assert.equal(list[0].fingerprint.jsxAnchor ?? null, null, '旧意见不应被凭空补锚点');

    // 只读请求不得改写文件
    assert.equal(
      fs.readFileSync(path.join(reviewDir, 'feedback.json'), 'utf8'),
      before,
      '读取旧反馈时文件被改写',
    );
  } finally {
    s.close();
  }
});

test('JSX 落盘：删除意见后 JSON 与 MD 同步，无残留 jsx 文件', async () => {
  const {definitionId} = pickDefinition();
  const s = await startTestServer('jsx-persist-delete');
  try {
    const created = json(
      await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({text: '待删除', fingerprint: elementFingerprint(), jsxAnchorInput: {definitionId, instance: null}}),
      ),
    );
    assert.ok(created.fingerprint.jsxAnchor);

    const del = await api(s, 'DELETE', `/api/feedback/${created.id}`);
    assert.equal(del.status, 200, del.body);

    const remaining = readFeedbackFile(s.reviewDir);
    assert.equal(remaining.length, 0, '删除后仍有余留意见');
    const md = fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');
    assert.doesNotMatch(md, /JSX 定义/, 'MD 仍残留已删意见的 JSX 行');
    for (const name of fs.readdirSync(s.reviewDir)) {
      assert.doesNotMatch(name, /jsx/i, `删除后残留 jsx 文件：${name}`);
    }
  } finally {
    s.close();
  }
});
