/** 夹具与临时目录自检：确保测试不依赖仓库外固定目录、不回退 /tmp。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {tempRoot, uniqueDir, prepareFixture, fixtureCopy, FIXTURES_SRC} from '../support/fixtures.ts';

test('夹具源在仓库内 test/fixtures/ 下，且各套夹具齐全', () => {
  for (const name of ['mini', 'e2e', 'sequences']) {
    const dir = path.join(FIXTURES_SRC, name);
    assert.ok(fs.existsSync(dir), `缺夹具源：${dir}`);
    assert.ok(fs.existsSync(path.join(dir, 'package.json')), `${name} 缺 package.json`);
    assert.ok(fs.existsSync(path.join(dir, 'src/index.tsx')), `${name} 缺 src/index.tsx`);
  }
  const png = path.join(FIXTURES_SRC, 'e2e/public/images/pic.png');
  assert.ok(fs.existsSync(png), 'e2e 夹具缺图片资源');
  assert.ok(fs.statSync(png).size > 0);
});

test('时间轴已退役：aspect-nav / aspect-invalid 不再带 timeline.json', () => {
  for (const name of ['aspect-nav', 'aspect-invalid']) {
    const file = path.join(FIXTURES_SRC, name, 'timeline.json');
    assert.equal(fs.existsSync(file), false, `${name}/timeline.json 应已删除（R11-SEQ-05）`);
  }
});

test('临时根目录由 os.homedir() 推导，位于 <home>/tmp 而不是 /tmp', () => {
  const root = tempRoot();
  assert.equal(root, path.join(os.homedir(), 'tmp'));
  assert.notEqual(root, '/tmp');
  assert.ok(path.isAbsolute(root));
});

test('uniqueDir 每次返回不同目录，且都落在 <home>/tmp 下', () => {
  const a = uniqueDir('vr-selftest');
  const b = uniqueDir('vr-selftest');
  assert.notEqual(a, b, '两次调用返回了同一目录（共享固定路径）');
  for (const dir of [a, b]) {
    assert.ok(dir.startsWith(tempRoot() + path.sep), `${dir} 不在临时根下`);
    assert.ok(fs.existsSync(dir));
  }
});

test('prepareFixture 复制出独立副本，改动副本不影响仓库内源', () => {
  const copy = prepareFixture('mini');
  const srcFile = path.join(FIXTURES_SRC, 'mini/src/index.tsx');
  const original = fs.readFileSync(srcFile, 'utf8');
  const copyFile = path.join(copy, 'src/index.tsx');
  fs.writeFileSync(copyFile, '// modified copy\n');

  assert.notEqual(fs.readFileSync(copyFile, 'utf8'), original);
  assert.equal(fs.readFileSync(srcFile, 'utf8'), original, '仓库内夹具源被改动了');
  assert.notEqual(copy, path.join(FIXTURES_SRC, 'mini'));
});

test('fixtureCopy 同进程内复用同一份副本', () => {
  assert.equal(fixtureCopy('mini'), fixtureCopy('mini'));
});

test('不读取 process.env.HOME 作为路径来源（避免 HOME 缺失回退 /tmp）', () => {
  const support = fs.readFileSync(path.join(FIXTURES_SRC, '../support/fixtures.ts'), 'utf8');
  assert.doesNotMatch(support, /process\.env\.HOME\s*\?\?/, '仍存在 HOME ?? 回退写法');
  assert.doesNotMatch(support, /'\''\/tmp'\''/, '仍存在 /tmp 字面量回退');
});
