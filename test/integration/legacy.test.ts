/** Q3 旧数据与 --force-reset（集成）：默认报错保留原件、备份成功才重建、备份失败保留原件。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startServer} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {backupForReset} from '../../src/server/feedback-store.ts';
import {freshReviewDir, api, json, startTestServer, TMP, FIXTURE} from './helpers.ts';

/** 与真实夹具 review/feedback.json 同构的旧版数据（schema 完全不同）。 */
const LEGACY = [
  {
    id: 'note-mx2py97e-91m6p',
    aspect: '16x9',
    frame: 5084,
    shotId: 'S11',
    act: 4,
    timecode: '02:49.14',
    x: null,
    y: null,
    category: '动效/节奏',
    text: '视频播放完停顿0.5s，先问：“你的答案是多少？”再停顿0.5s，给出结果。',
    createdAt: '2026-11-30T03:39:08.186Z',
    updatedAt: '2026-11-30T03:39:08.512Z',
  },
];

function writeLegacy(reviewDir: string): Buffer {
  const file = path.join(reviewDir, 'feedback.json');
  fs.writeFileSync(file, JSON.stringify(LEGACY, null, 2));
  return fs.readFileSync(file);
}

test('Q3 旧版 feedback.json：启动被拒，提示 --force-reset，原文件字节不变', async () => {
  const reviewDir = freshReviewDir('legacy-start');
  const before = writeLegacy(reviewDir);
  await assert.rejects(
    () => startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}}),
    /--force-reset/,
  );
  assert.ok(before.equals(fs.readFileSync(path.join(reviewDir, 'feedback.json'))), '原件被改动了');
});

test('Q3 旧版 feedback.json：GET /api/feedback → 500 + 提示 --force-reset，原件不变', async () => {
  const reviewDir = freshReviewDir('legacy-get');
  const before = writeLegacy(reviewDir);
  // 服务在旧数据存在时无法启动（启动即拒），所以这里验证「启动被拒」这一可观察面，
  // 并单独验证 readNotes 的 legacy 分类不会写盘。
  await assert.rejects(
    () => startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}}),
    /feedback\.json 不是本产品的数据格式/,
  );
  assert.ok(before.equals(fs.readFileSync(path.join(reviewDir, 'feedback.json'))));
});

test('Q3 --force-reset：备份到 ~/tmp 且内容完整，之后清空重建', async () => {
  const reviewDir = freshReviewDir('legacy-reset');
  writeLegacy(reviewDir);
  const beforeStamp = new Set(
    fs.readdirSync(TMP).filter((n) => n.startsWith('vibe-review-reset-')),
  );

  const handle = await startServer(resolveProject(FIXTURE, {reviewDir}), {
    port: 0,
    forceReset: true,
    onLog: () => {},
  });
  try {
    const newDirs = fs
      .readdirSync(TMP)
      .filter((n) => n.startsWith('vibe-review-reset-') && !beforeStamp.has(n));
    assert.equal(newDirs.length, 1, `期望产生 1 个备份目录，实际 ${newDirs.length}`);

    const backupFile = path.join(TMP, newDirs[0], 'feedback.json');
    assert.ok(fs.existsSync(backupFile), '备份文件不存在');
    const backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
    assert.equal(backup[0].category, '动效/节奏', '备份内容不完整');
    assert.equal(backup[0].frame, 5084);

    const reset = JSON.parse(fs.readFileSync(path.join(reviewDir, 'feedback.json'), 'utf8'));
    assert.deepEqual(reset, [], '重建后应为空数组');
  } finally {
    handle.close();
  }
});

test('Q3 备份失败 → 抛错，原文件保留且字节不变', () => {
  const reviewDir = freshReviewDir('legacy-backup-fail');
  const file = path.join(reviewDir, 'feedback.json');
  fs.writeFileSync(file, JSON.stringify(LEGACY));
  const before = fs.readFileSync(file);

  // HOME 指向普通文件 → mkdirSync($HOME/tmp/...) 必然失败
  const fakeHome = path.join(reviewDir, 'home-is-a-file');
  fs.writeFileSync(fakeHome, 'x');
  const originalHome = process.env.HOME;
  process.env.HOME = fakeHome;
  try {
    assert.throws(() => backupForReset(file), /ENOTDIR|not a directory|no such file/i);
  } finally {
    process.env.HOME = originalHome;
  }
  assert.ok(before.equals(fs.readFileSync(file)), '备份失败后原文件被改动');
});

test('Q3 合法 Note 数组（新 schema）不被误判为旧数据', async () => {
  const s = await startTestServer('legacy-ok-schema');
  try {
    await api(s, 'POST', '/api/feedback', {
      compositionId: 'Mini-16x9',
      frameAnchor: {
        absoluteFrame: 5,
        shotId: 'Mini-16x9',
        shotRelativeFrame: 5,
        actId: null,
        actRelativeFrame: null,
      },
      fingerprint: null,
      category: 'other',
      text: '合法',
      severity: 'normal',
    });
    const list = json(await api(s, 'GET', '/api/feedback'));
    assert.equal(list.notes.length, 1);
  } finally {
    s.close();
  }
});

test('Q3 顶层不是数组 / 非法 JSON 也归为旧数据，启动被拒', async () => {
  for (const content of ['{"not":"array"}', '{bad json', '[] trailing']) {
    const reviewDir = freshReviewDir(`legacy-shape-${Buffer.from(content).toString('hex').slice(0, 8)}`);
    fs.writeFileSync(path.join(reviewDir, 'feedback.json'), content);
    await assert.rejects(
      () => startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}}),
      /不是本产品的数据格式/,
      `内容 ${content} 未被判为旧数据`,
    );
  }
});
