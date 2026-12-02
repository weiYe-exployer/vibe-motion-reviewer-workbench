/** CSSPATH-01..06：nth-child 路径生成（契约 §2）。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {cssPathFrom} from '../../src/shared/geometry.ts';
import {el} from './helpers.ts';

test('CSSPATH-01 根的第 2 个元素为 svg → div:nth-child(2)（不含根自身）', () => {
  const svg = el('svg');
  const root = el('div', [el('header'), svg]);
  assert.equal(cssPathFrom(svg, root), 'svg:nth-child(2)');
});

test('CSSPATH-02 兄弟序号而非同类型序号：rect/g/text 中 text 是第 3 个', () => {
  const text = el('text');
  const g = el('g', [el('rect'), el('g'), text]);
  const root = el('div', [g]);
  assert.equal(cssPathFrom(text, root), 'g:nth-child(1) > text:nth-child(3)');
});

test('CSSPATH-03 三层嵌套：svg > g:nth-child(2) > circle:nth-child(1)', () => {
  const circle = el('circle');
  const g2 = el('g', [circle]);
  const svg = el('svg', [el('g'), g2]);
  const root = el('div', [svg]);
  assert.equal(
    cssPathFrom(circle, root),
    'svg:nth-child(1) > g:nth-child(2) > circle:nth-child(1)',
  );
});

test('CSSPATH-04 目标即根 → 空串，不抛错', () => {
  const root = el('div', [el('svg')]);
  assert.equal(cssPathFrom(root, root), '');
});

test('CSSPATH-05 children 只含元素节点：文本节点不占 nth-child 位', () => {
  // FakeElement.children 语义等同于真实 DOM 的 children（元素节点集合），
  // 所以这里用「三个元素、目标是第三个」来证明计数不掺文本节点。
  const target = el('span');
  const p = el('p', [el('em'), el('strong'), target]);
  const root = el('div', [p]);
  assert.equal(cssPathFrom(target, root), 'p:nth-child(1) > span:nth-child(3)');
});

test('CSSPATH-06 生成的路径可在同一棵树上回放，唯一命中同一元素', () => {
  const target = el('circle');
  const inner = el('g', [el('path'), target]);
  const svg = el('svg', [el('defs'), inner]);
  const root = el('div', [el('header'), svg]);

  const pathStr = cssPathFrom(target, root);
  // 用最小查询器回放 'tag:nth-child(n) > ...' 形式
  const found = queryByCssPath(root, pathStr);
  assert.equal(found, target);
});

test('CSSPATH 补充：tag 一律小写（SVG 的 tagName 在 XML 下可能大写）', () => {
  const target = el('CIRCLE');
  const root = el('DIV', [target]);
  assert.equal(cssPathFrom(target, root), 'circle:nth-child(1)');
});

test('CSSPATH 补充：root 为 null 时上溯到顶层（顶层也算一段）', () => {
  const leaf = el('span');
  const top = el('main', [leaf]);
  assert.equal(cssPathFrom(leaf, null), 'main:nth-child(1) > span:nth-child(1)');
});

test('CSSPATH 补充：root 不是祖先时忽略 root，仍上溯到顶层', () => {
  const leaf = el('span');
  const top = el('main', [leaf]);
  const unrelated = el('aside');
  assert.equal(cssPathFrom(leaf, unrelated), 'main:nth-child(1) > span:nth-child(1)');
  assert.equal(cssPathFrom(leaf, top), 'span:nth-child(1)');
});

/** 极简 CSS 路径回放器，只支持本模块产出的格式。 */
function queryByCssPath(root: {children: any[]}, pathStr: string): any {
  let node: any = null;
  let scope: any[] = [root];
  for (const segment of pathStr.split(' > ')) {
    const m = /^([a-z0-9-]+):nth-child\((\d+)\)$/.exec(segment);
    assert.ok(m, `无法解析路径段：${segment}`);
    const tag = m![1];
    const index = Number(m![2]);
    let hit: any = null;
    for (const parent of scope) {
      const child = parent.children[index - 1];
      if (child && child.tagName.toLowerCase() === tag) {
        hit = child;
        break;
      }
    }
    assert.ok(hit, `路径段 ${segment} 未命中`);
    node = hit;
    scope = [hit];
  }
  return node;
}
