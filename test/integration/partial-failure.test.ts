/** 部分失败与恢复（集成）：MD 写失败不影响 JSON 提交、可观测告警、下次 GET 自愈。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startTestServer, api, json, makeInput} from './helpers.ts';

test('部分失败：feedback.md 不可写时 POST 仍 200，JSON 已提交', async () => {
  const s = await startTestServer('partial-md-fail');
  try {
    await api(s, 'POST', '/api/feedback', makeInput({text: 'first'}));

    // 把 feedback.md 换成目录，令 MD 投影必然失败
    const mdPath = path.join(s.reviewDir, 'feedback.md');
    fs.rmSync(mdPath, {force: true});
    fs.mkdirSync(mdPath);

    const r = await api(s, 'POST', '/api/feedback', makeInput({text: 'after-md-fail'}));
    assert.equal(r.status, 200, 'MD 失败不应让写请求失败（JSON 是唯一真值）');

    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.equal(onDisk.length, 2, 'JSON 应已提交两条');
    assert.ok(onDisk.some((n: any) => n.text === 'after-md-fail'));
  } finally {
    s.close();
  }
});

test('部分失败：MD 写失败后，GET /api/meta 的 warnings 应含 md-heal-failed', async () => {
  const s = await startTestServer('partial-md-warning');
  try {
    await api(s, 'POST', '/api/feedback', makeInput({text: 'first'}));
    const mdPath = path.join(s.reviewDir, 'feedback.md');
    fs.rmSync(mdPath, {force: true});
    fs.mkdirSync(mdPath);

    await api(s, 'POST', '/api/feedback', makeInput({text: 'md fails'}));

    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.ok(
      meta.warnings.some((w: any) => w.code === 'md-heal-failed'),
      `契约 §2 要求 MD 失败记录 warning，实际 warnings=${JSON.stringify(meta.warnings)}`,
    );
  } finally {
    s.close();
  }
});

test('部分失败恢复：修复目录后下一次 GET 自愈，md 与 JSON 一致', async () => {
  const s = await startTestServer('partial-md-recover');
  try {
    await api(s, 'POST', '/api/feedback', makeInput({text: 'first'}));
    const mdPath = path.join(s.reviewDir, 'feedback.md');
    fs.rmSync(mdPath, {force: true});
    fs.mkdirSync(mdPath);
    await api(s, 'POST', '/api/feedback', makeInput({text: 'second'}));

    fs.rmdirSync(mdPath); // 修复：目录变回可写文件路径
    await api(s, 'GET', '/api/feedback');

    const md = fs.readFileSync(mdPath, 'utf8');
    assert.ok(md.includes('second'), '恢复后 md 应包含失败期间提交的意见');

    const jsonText = fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8');
    const hash = (await import('node:crypto'))
      .createHash('sha256')
      .update(jsonText, 'utf8')
      .digest('hex');
    assert.equal(md.split('\n')[0], `<!-- vibe-review src=${hash} -->`, 'md 首行 hash 应与 JSON 一致');
  } finally {
    s.close();
  }
});

test('原子性：并发写期间 feedback.json 始终可解析（无半截文件）', async () => {
  const s = await startTestServer('partial-atomic');
  try {
    const jsonPath = path.join(s.reviewDir, 'feedback.json');
    let parseFailures = 0;
    let samples = 0;
    const stop = {value: false};
    const watcher = (async () => {
      while (!stop.value) {
        if (fs.existsSync(jsonPath)) {
          samples++;
          try {
            JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
          } catch {
            parseFailures++;
          }
        }
        await new Promise((r) => setTimeout(r, 2));
      }
    })();

    await Promise.all(
      Array.from({length: 20}, (_, i) =>
        api(s, 'POST', '/api/feedback', makeInput({text: `atomic-${i}`})),
      ),
    );
    stop.value = true;
    await watcher;

    assert.ok(samples > 0, '未采到任何样本');
    assert.equal(parseFailures, 0, `${samples} 次采样中有 ${parseFailures} 次读到半截 JSON`);
    const final = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(final.length, 20);
  } finally {
    s.close();
  }
});
