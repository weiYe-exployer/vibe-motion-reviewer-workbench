/** 测试共用的小工具：只构造纯数据，不引入 DOM / React。 */

import type {Note, ElementFingerprint, FrameAnchor} from '../../src/shared/types.ts';

export function makeFingerprint(overrides: Partial<ElementFingerprint> = {}): ElementFingerprint {
  return {
    tagName: 'circle',
    text: null,
    attributes: {fill: '#ffd489'},
    cssPath: 'svg:nth-child(1) > g:nth-child(2) > circle:nth-child(1)',
    bbox: {x: 100, y: 200, width: 40, height: 40},
    sourceLocation: {file: '/proj/src/episode/CentralVisionExplainer.tsx', line: 534, column: 12},
    dataReviewId: null,
    ...overrides,
  };
}

export function makeAnchor(overrides: Partial<FrameAnchor> = {}): FrameAnchor {
  return {
    absoluteFrame: 5084,
    shotId: 'S11',
    shotRelativeFrame: 512,
    actId: 4,
    actRelativeFrame: 512,
    ...overrides,
  };
}

export function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'note-1',
    status: 'open',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    compositionId: 'HowWeSee-16x9',
    frameAnchor: makeAnchor(),
    fingerprint: makeFingerprint(),
    category: 'layout',
    text: '圆圈没套住缺块',
    severity: 'blocker',
    agentReply: null,
    verifiedAt: null,
    ...overrides,
  };
}

/** 构造 ElementLike 树；children 只含元素节点（与真实 DOM 的 children 语义一致）。 */
export type FakeElement = {
  tagName: string;
  parentElement: FakeElement | null;
  children: FakeElement[];
};

export function el(tagName: string, children: FakeElement[] = []): FakeElement {
  const node: FakeElement = {tagName, parentElement: null, children: []};
  for (const child of children) {
    child.parentElement = node;
    node.children.push(child);
  }
  return node;
}
