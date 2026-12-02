/** PATH-01..10 + 契约 §6（R7 / R7-SEC-03）。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRequestPath,
  resolveSafePath,
  isPathInside,
  stripLeadingSlash,
} from '../../src/shared/path-safety.ts';

const ROOT = '/proj/public';

/** 不存在的文件一律返回 null，避免依赖真实磁盘。 */
const noRealpath = () => null;

test('PATH-01 合法相对路径：allowed，resolved 落在 root 内', () => {
  const r = resolveSafePath(ROOT, 'assets/app.js', {realpath: noRealpath});
  assert.equal(r.allowed, true);
  if (!r.allowed) return;
  assert.equal(r.resolved, '/proj/public/assets/app.js');
});

test('PATH-02 明文 ../ → 拒绝（traversal）', () => {
  const r = resolveSafePath(ROOT, '../secret.txt', {realpath: noRealpath});
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'traversal');
});

test('PATH-03 a/../../secret.txt → 规范化后越界，拒绝', () => {
  const r = resolveSafePath(ROOT, 'a/../../secret.txt', {realpath: noRealpath});
  assert.equal(r.allowed, false);
});

test('PATH-04 URL 编码 %2e%2e%2f → 解码后重判，拒绝', () => {
  const r = resolveSafePath(ROOT, '%2e%2e%2fsecret.txt', {realpath: noRealpath});
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'traversal');
});

test('PATH-05 绝对路径 /etc/passwd → 拒绝（absolute）', () => {
  const r = resolveSafePath(ROOT, '/etc/passwd', {realpath: noRealpath});
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'absolute');
});

test('PATH-06 a/./b/c.png → allowed，resolved 已去掉 ./', () => {
  const r = resolveSafePath(ROOT, 'a/./b/c.png', {realpath: noRealpath});
  assert.equal(r.allowed, true);
  if (!r.allowed) return;
  assert.equal(r.resolved, '/proj/public/a/b/c.png');
});

test('PATH-07 符号链接逃逸 → 拒绝（symlink）', () => {
  const r = resolveSafePath(ROOT, 'link/secret.txt', {
    realpath: (p) => (p === '/proj/public' ? '/proj/public' : '/etc/secret.txt'),
  });
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'symlink');
});

test('PATH-08 反斜杠穿越 ..\\secret.txt → 拒绝（backslash，跨平台一致）', () => {
  const r = resolveSafePath(ROOT, '..\\secret.txt', {realpath: noRealpath});
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'backslash');
});

test('PATH-09 空路径 → 映射到 index，allowed', () => {
  const r = resolveSafePath(ROOT, '', {realpath: noRealpath});
  assert.equal(r.allowed, true);
  if (!r.allowed) return;
  assert.equal(r.resolved, '/proj/public/index.html');
});

test('PATH-10 合法但不存在 → allowed（由上层 404）', () => {
  const r = resolveSafePath(ROOT, 'assets/none.png', {realpath: noRealpath});
  assert.equal(r.allowed, true);
});

test('PATH 补充：NUL 字节 → invalid/nul', () => {
  const r = resolveSafePath(ROOT, 'a\0b.txt', {realpath: noRealpath});
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'nul');
});

test('PATH 补充：盘符 C:/x → absolute', () => {
  const r = resolveSafePath(ROOT, 'C:/Windows/win.ini', {realpath: noRealpath});
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'absolute');
});

test('PATH 补充：畸形百分号编码 → invalid-input，不抛错', () => {
  const r = resolveSafePath(ROOT, '%E0%A4%A', {realpath: noRealpath});
  assert.equal(r.allowed, false);
  if (r.allowed) return;
  assert.equal(r.reason, 'invalid-input');
});

test('PATH 补充：双重编码 %252e%252e%252f 只解码一次 → 不构成 ../，作为字面文件名放行', () => {
  // 契约写明「解码一次」。因此这里会得到一个含 %2e 的字面文件名，仍在 root 内。
  const r = resolveSafePath(ROOT, '%252e%252e%252fsecret.txt', {realpath: noRealpath});
  assert.equal(r.allowed, true);
  if (!r.allowed) return;
  assert.ok(r.resolved.startsWith('/proj/public/'), '仍须落在 root 内');
  assert.ok(isPathInside(ROOT, r.resolved));
});

test('PATH 补充：normalizeRequestPath 丢弃 . 与空段，保留普通段', () => {
  const n = normalizeRequestPath('a//b/./c');
  assert.equal(n.ok, true);
  if (!n.ok) return;
  assert.deepEqual(n.segments, ['a', 'b', 'c']);
});

test('PATH 补充：stripLeadingSlash 只剥一个前导斜杠', () => {
  assert.equal(stripLeadingSlash('/bundle.js'), 'bundle.js');
  assert.equal(stripLeadingSlash('//x'), '/x');
  assert.equal(stripLeadingSlash('x'), 'x');
});

test('PATH 补充：isPathInside 前缀相近的兄弟目录不算在内', () => {
  assert.equal(isPathInside('/proj/public', '/proj/public/a'), true);
  assert.equal(isPathInside('/proj/public', '/proj/public-evil/a'), false);
  assert.equal(isPathInside('/proj/public', '/proj/public'), true);
});

test('PATH 补充：indexFile 可定制', () => {
  const r = resolveSafePath(ROOT, '', {realpath: noRealpath, indexFile: 'main.html'});
  assert.equal(r.allowed, true);
  if (!r.allowed) return;
  assert.equal(r.resolved, '/proj/public/main.html');
});
