/** JSX 精确标注（fingerprint.jsxAnchor）的端到端验收（真实 CLI + 真实鼠标）。
 *
 * 覆盖监督审计点名的六项：
 *  A1 同一帧两个**不同的齿** → 精确路径/起止范围指向**同一个** `<rect>` 定义
 *  A2 两条意见的**实例**可区分（key / bbox / cssPath）
 *  A3 落盘后**重载**仍是精确锚点，值不变
 *  A4 被审**源码哈希不变**（标注全程零写入）
 *  A5 既有**容器回退**（无 jsxAnchor 的旧/普通意见）可正常读取，不报错
 *  A6 在 `~/tmp` 的**独立副本**里改 JSX → 重建后提示**需复核**，且**原位置保留**
 *
 * 另含 B1（路径必须是项目相对、无 node_modules/..）与 JSON/MD 双通道
 * （Agent 从 feedback.json 与 feedback.md 都能读到精确位置）。
 *
 * 字段读取全部走 `jsx-anchor-support.ts` 的宽容读取层：开发回执到达后
 * 只需收紧那一层，用例不动。产品尚未交付时，本文件会以「未找到精确锚点」
 * 明确失败——这是有意的红测，不是环境问题。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  openE2EProject,
  enablePicking,
  readNotes,
  type CliE2E,
} from './helpers.ts';
import {userHome, uniqueDir} from '../support/fixtures.ts';
import {readAnchor, findToothRectStart, hasPreciseAnchor} from './jsx-anchor-support.ts';

const REPO = path.resolve(import.meta.dirname, '../..');
const EXAMPLE = path.join(REPO, 'examples/review-animation');
const TIMELINE_SRC = path.join(EXAMPLE, 'timeline.json');
const COMP = 'ReviewDemo-16x9';
/** 示例总帧数（A1 90 + A2 300），第二幕为 [90, 390)。 */
const TOTAL = 390;
/** 第二幕起始帧：齿轮旋转按幕内帧号计算。 */
const ACT2_START = 90;
/** 取第二幕中段的一帧（幕内第 150 帧）。 */
const FRAME = 240;
const GEAR = {cx: 760, cy: 540};

/** 第 frame 帧的齿轮旋转角（第二幕从 90 帧起算，每帧 0.8°）。 */
function gearRotation(frame: number): number {
  return ((frame - ACT2_START) / 30) * 24;
}

/** 第 index 个齿的齿尖合成坐标（齿中心半径 218，齿每 22.5° 一个）。 */
function toothTip(index: number): {x: number; y: number} {
  const deg = gearRotation(FRAME) + index * 22.5;
  const rad = (deg * Math.PI) / 180;
  return {x: GEAR.cx + 218 * Math.sin(rad), y: GEAR.cy - 218 * Math.cos(rad)};
}

function hashTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true})) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        out[path.relative(dir, full)] = crypto
          .createHash('sha256')
          .update(fs.readFileSync(full))
          .digest('hex');
      }
    }
  };
  walk(dir);
  return out;
}

async function currentFrame(e: CliE2E): Promise<number> {
  const text = (await e.page.textContent('[data-testid=frame-readout]')) ?? '';
  return Number(text.trim());
}

async function gotoFrame(e: CliE2E, target: number): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '时间轴轨道不可见');
  await e.page.mouse.click(
    box.x + box.width * Math.min(0.999, target / (TOTAL - 1)),
    box.y + box.height / 2,
  );
  await e.page.waitForTimeout(200);
  for (let i = 0; i < 200 && (await currentFrame(e)) !== target; i++) {
    await e.page.locator('[data-testid=timeline-track]').focus();
    await e.page.keyboard.press((await currentFrame(e)) < target ? 'ArrowRight' : 'ArrowLeft');
    await e.page.waitForTimeout(35);
  }
  assert.equal(await currentFrame(e), target, `未能跳到帧 ${target}`);
}

/** 真实鼠标点选并保存一条意见；返回落盘后的 note。 */
async function pickAndSave(e: CliE2E, cx: number, cy: number, text: string): Promise<any> {
  const vp = await e.at(cx, cy);
  await e.page.mouse.move(vp.x, vp.y);
  await e.page.waitForTimeout(80);
  await e.page.mouse.click(vp.x, vp.y);
  await e.page.waitForTimeout(200);
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(600);
  const note = readNotes(e.reviewDir).find((n) => n.text === text);
  assert.ok(note, `意见未落盘：${text}`);
  return note;
}

/** 取出 feedback.md 里某条意见的段落（到下一个条目标题或文件尾）。
 *
 * 需求变更（R6-LEDGER-06，v0.2.0）：分组标题降为 `###`，条目标题改为 `####`，
 * 因此按条目层级切块（`#{3,4}` 兼容两版版式，不锁定具体层级）。
 */
function mdBlock(md: string, text: string): string | null {
  const blocks = md.split(/^#{3,4} /m);
  for (const block of blocks) {
    if (block.includes(text)) return block;
  }
  return null;
}

function assertPrecise(anchor: ReturnType<typeof readAnchor>, label: string): void {
  assert.ok(
    anchor,
    `${label}：feedback.json 里没有精确 JSX 锚点（fingerprint.jsxAnchor 与 data-vibe-src 都没有）。` +
      '产品尚未交付 JSX 精确标注，或该元素未被注入源码位置。',
  );
  assert.ok(anchor.file, `${label}：精确锚点缺文件路径`);
  assert.ok(anchor.start, `${label}：精确锚点缺起始位置`);
  assert.ok(anchor.sourceSha256, `${label}：精确锚点缺源码切片哈希`);
}

// ---------------------------------------------------------------- 主会话（真实示例，只读）

let e: CliE2E;
let srcBefore: Record<string, string>;

before(async () => {
  srcBefore = hashTree(path.join(EXAMPLE, 'src'));
  e = await openE2EProject({
    projectDir: EXAMPLE,
    timelineSource: TIMELINE_SRC,
    viewport: {width: 1440, height: 900},
  });
});

after(async () => {
  if (e) {
    await e.context.close();
    await e.browser.close();
    await e.stopCli();
  }
});

test('JSX-A1/A2：同一帧两个不同的齿共享同一个 <rect> 定义，但实例可区分', async () => {
  await gotoFrame(e, FRAME);
  await enablePicking(e.page);

  const first = await pickAndSave(e, toothTip(0).x, toothTip(0).y, '齿 0');
  const second = await pickAndSave(e, toothTip(5).x, toothTip(5).y, '齿 5');

  const a = readAnchor(first);
  const b = readAnchor(second);
  assertPrecise(a, '齿 0');
  assertPrecise(b, '齿 5');

  // ---- A1：同一个定义 ----
  assert.equal(a!.file, b!.file, '两个齿应指向同一个文件');
  assert.equal(a!.start!.line, b!.start!.line, '两个齿应指向同一行 <rect>');
  assert.equal(a!.start!.column, b!.start!.column, '两个齿应指向同一列 <rect>');
  assert.deepEqual(a!.end, b!.end, '两个齿的源码起止范围应完全相同');
  assert.equal(a!.sourceSha256, b!.sourceSha256, '两个齿的源码切片哈希应相同');
  assert.equal(a!.tagName, 'rect', `齿应标注为 rect，实际 ${a!.tagName}`);
  assert.equal(b!.tagName, 'rect');

  // 起点必须真的落在 Act2.tsx 里 teeth.map 的那个 <rect> 上
  const expected = findToothRectStart(path.join(EXAMPLE, 'src', 'Act2.tsx'));
  assert.ok(expected, '在 Act2.tsx 中找不到 teeth.map 后的 <rect>');
  assert.equal(a!.start!.line, expected.line, `起点行应为 ${expected.line}，实际 ${a!.start!.line}`);
  assert.equal(
    a!.start!.column,
    expected.column,
    `起点列应为 ${expected.column}，实际 ${a!.start!.column}`,
  );

  // ---- A2：实例可区分 ----
  assert.ok(
    a!.instanceValue !== b!.instanceValue,
    `两个齿的实例线索必须不同，实际都是 ${JSON.stringify(a!.instanceValue)}`,
  );
  assert.notDeepEqual(first.fingerprint.bbox, second.fingerprint.bbox, '两个齿的包围盒应不同');
  assert.notEqual(first.fingerprint.cssPath, second.fingerprint.cssPath, '两个齿的 cssPath 应不同');
  assert.equal(first.frameAnchor.absoluteFrame, FRAME);
  assert.equal(second.frameAnchor.absoluteFrame, FRAME);
});

test('JSX-B1：精确路径是项目相对路径（不以 / 开头、不含 node_modules 或 ..）', async () => {
  const note = readNotes(e.reviewDir).find((n) => n.text === '齿 0');
  assert.ok(note, '前置：缺「齿 0」');
  const anchor = readAnchor(note);
  assertPrecise(anchor, '齿 0');
  assert.equal(anchor!.file, 'src/Act2.tsx', `路径应为 src/Act2.tsx，实际 ${anchor!.file}`);
  assert.ok(!anchor!.file!.startsWith('/'), '路径不得是绝对路径');
  assert.ok(!anchor!.file!.includes('node_modules'), '路径不得指向 node_modules');
  assert.ok(!anchor!.file!.split('/').includes('..'), '路径不得越出项目');
});

test('JSX-JSON/MD：feedback.json 与 feedback.md 都给出精确位置，且两条意见的实例不同', async () => {
  const mdPath = path.join(e.reviewDir, 'feedback.md');
  assert.ok(fs.existsSync(mdPath), 'feedback.md 未生成');
  const md = fs.readFileSync(mdPath, 'utf8');

  // JSON 通道：两条都带精确锚点
  const notes = readNotes(e.reviewDir);
  for (const text of ['齿 0', '齿 5']) {
    const note = notes.find((n) => n.text === text);
    assertPrecise(readAnchor(note), text);
  }

  // MD 通道：两条各自段落里都能看到文件 + 起始行
  const block0 = mdBlock(md, '齿 0');
  const block5 = mdBlock(md, '齿 5');
  assert.ok(block0, 'feedback.md 缺少「齿 0」段落');
  assert.ok(block5, 'feedback.md 缺少「齿 5」段落');

  const start = readAnchor(notes.find((n) => n.text === '齿 0'))!.start!;
  for (const [label, block] of [
    ['齿 0', block0!],
    ['齿 5', block5!],
  ] as const) {
    assert.match(block, /Act2\.tsx/, `${label} 的 md 段落未给出精确文件`);
    assert.match(
      block,
      new RegExp(`\\b${start.line}\\b`),
      `${label} 的 md 段落未给出起始行 ${start.line}`,
    );
    assert.match(block, /jsx|JSX/, `${label} 的 md 段落未标注这是 JSX 定义`);
  }

  // 实例区分：两段不能一字不差（至少实例线索/包围盒不同）
  assert.notEqual(block0, block5, 'feedback.md 两条齿意见的段落完全相同，实例无法区分');
});

test('JSX-A3：重载后两条齿意见仍是精确锚点，值不变', async () => {
  const before = readNotes(e.reviewDir);
  const anchorBefore = readAnchor(before.find((n) => n.text === '齿 0'));

  await e.page.reload({waitUntil: 'load'});
  await e.page.waitForSelector('[data-testid=note-item]', {timeout: 30000});
  await e.page.waitForTimeout(800);

  const after = readNotes(e.reviewDir);
  const anchorAfter = readAnchor(after.find((n) => n.text === '齿 0'));
  assertPrecise(anchorAfter, '重载后的齿 0');
  assert.deepEqual(
    {file: anchorAfter!.file, start: anchorAfter!.start, end: anchorAfter!.end},
    {file: anchorBefore!.file, start: anchorBefore!.start, end: anchorBefore!.end},
    '重载后精确锚点发生了变化',
  );

  // 列表里两条意见都还在
  const items = await e.page.$$eval('[data-testid=note-item]', (nodes) =>
    nodes.map((n) => n.textContent ?? ''),
  );
  assert.ok(items.some((t) => t.includes('齿 0')), '重载后「齿 0」不在列表');
  assert.ok(items.some((t) => t.includes('齿 5')), '重载后「齿 5」不在列表');
});

test('JSX-UI：列表里每条精确意见显示「精确 JSX」徽标、文件:行:列与各自实例', async () => {
  const items = e.page.locator('[data-testid=note-item]');
  const count = await items.count();
  assert.ok(count >= 2, `列表中应至少有两条齿意见，实际 ${count}`);

  const seen: string[] = [];
  for (let i = 0; i < count; i++) {
    const item = items.nth(i);
    const text = (await item.textContent()) ?? '';
    if (!/齿 [05]/.test(text)) continue;

    const badge = (await item.locator('[data-testid=note-jsx]').textContent().catch(() => '')) ?? '';
    assert.match(badge, /精确 JSX/, `${text} 的徽标应显示「精确 JSX」，实际：${badge}`);
    assert.match(badge, /src\/Act2\.tsx:\d+:\d+/, `${text} 应显示精确文件:行:列`);
    assert.match(badge, /实例 react-key=\d+/, `${text} 应显示实例线索`);

    const instance =
      (await item.locator('[data-testid=jsx-anchor-instance]').textContent().catch(() => '')) ?? '';
    seen.push(instance.trim());
  }
  assert.equal(seen.length, 2, `应看到两条齿意见的实例行，实际 ${seen.length}`);
  assert.notEqual(seen[0], seen[1], `两条齿意见的实例行相同：${seen[0]}`);
});

test('JSX-A4：标注全程被审源码零写入（src/ 哈希不变）', async () => {
  assert.deepEqual(hashTree(path.join(EXAMPLE, 'src')), srcBefore, '被审项目 src/ 被写入');
});

test('JSX-A5：既有容器回退——没有 jsxAnchor 的意见可正常读取，不报错', async () => {
  // 用独立的 review 目录写一条「当前 schema 但没有 jsxAnchor」的意见（容器锚点）。
  const reviewDir = uniqueDir('vr-jsx-container');
  const legacyNote = {
    id: 'note-container-fallback',
    status: 'open',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    compositionId: COMP,
    frameAnchor: {
      absoluteFrame: 240,
      shotId: 'A2',
      shotRelativeFrame: 150,
      actId: 2,
      actRelativeFrame: 150,
    },
    fingerprint: {
      tagName: 'rect',
      text: null,
      attributes: {fill: '#ff9a3c'},
      cssPath: 'svg:nth-child(1) > g:nth-child(4) > rect:nth-child(2)',
      bbox: {x: 908, y: 613, width: 57, height: 58},
      sourceLocation: {file: 'src/Act2.tsx', line: 128, column: 4},
      dataReviewId: 'act2-gear',
    },
    category: 'layout',
    text: '容器锚点旧意见',
    severity: 'normal',
    agentReply: null,
    verifiedAt: null,
  };
  fs.writeFileSync(path.join(reviewDir, 'feedback.json'), JSON.stringify([legacyNote], null, 2));

  const fallback = await openE2EProject({
    projectDir: EXAMPLE,
    reviewDir,
    timelineSource: TIMELINE_SRC,
    viewport: {width: 1280, height: 800},
  });
  try {
    await fallback.page.waitForSelector('[data-testid=note-item]', {timeout: 30000});
    await fallback.page.waitForTimeout(600);

    const items = await fallback.page.$$eval('[data-testid=note-item]', (nodes) =>
      nodes.map((n) => n.textContent ?? ''),
    );
    assert.equal(items.length, 1, `应读出 1 条旧意见，实际 ${items.length}`);
    assert.match(items[0], /容器锚点旧意见/);
    assert.deepEqual(fallback.errors, [], '读取容器锚点意见时页面报错');

    // 读回后仍无精确锚点（精度应为容器锚点，不得凭空生成）
    const stored = readNotes(reviewDir).find((n) => n.text === '容器锚点旧意见');
    assert.equal(hasPreciseAnchor(stored), false, '旧意见被凭空加上了精确锚点');
  } finally {
    await fallback.context.close();
    await fallback.browser.close();
    await fallback.stopCli();
  }
});

// ---------------------------------------------------------------- A6：独立副本改 JSX → 需复核

test('JSX-A6：~/tmp 独立副本改 JSX 后重建 → 提示需复核，原位置保留', async () => {
  // 1) 复制示例到 ~/tmp（源码、时间轴都在副本里；node_modules 用软链复用仓库）
  const copy = uniqueDir('vr-jsx-copy');
  fs.cpSync(EXAMPLE, copy, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}node_modules`),
  });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(copy, 'node_modules'), 'dir');

  const session = await openE2EProject({
    projectDir: copy,
    timelineSource: path.join(copy, 'timeline.json'),
    viewport: {width: 1440, height: 900},
  });
  try {
    await gotoFrame(session, FRAME);
    await enablePicking(session.page);
    const note = await pickAndSave(session, toothTip(0).x, toothTip(0).y, '副本齿');
    const anchorBefore = readAnchor(note);
    assertPrecise(anchorBefore, '副本齿');

    const noteId = note.id;
    const jsonBefore = fs.readFileSync(path.join(session.reviewDir, 'feedback.json'), 'utf8');

    // 2) 改副本里那个 <rect> 的源码切片（加一个属性 → 切片哈希变化）
    const act2 = path.join(copy, 'src', 'Act2.tsx');
    const original = fs.readFileSync(act2, 'utf8');
    const changed = original.replace(
      /(<rect\s+key=\{index\}\s+)/,
      '$1data-changed-by-test="1"\n          ',
    );
    assert.notEqual(changed, original, '未能在副本里改到齿的 <rect>（夹具结构变了？）');
    fs.writeFileSync(act2, changed);

    // 3) 重启（源码 mtime 变化 → 缓存键变化 → 重新打包）
    await session.context.close();
    await session.browser.close();
    await session.stopCli();

    const rebuilt = await openE2EProject({
      projectDir: copy,
      reviewDir: session.reviewDir,
      timelineSource: path.join(copy, 'timeline.json'),
      viewport: {width: 1440, height: 900},
    });
    try {
      await rebuilt.page.waitForSelector('[data-testid=note-item]', {timeout: 30000});
      await rebuilt.page.waitForTimeout(1200);

      // 原位置保留：JSON 字节未被改写
      assert.equal(
        fs.readFileSync(path.join(rebuilt.reviewDir, 'feedback.json'), 'utf8'),
        jsonBefore,
        '源码变更后 feedback.json 被改写了（应保留原标注）',
      );

      const stored = readNotes(rebuilt.reviewDir).find((n) => n.id === noteId);
      assert.ok(stored, '重建后意见丢失');
      const anchorAfter = readAnchor(stored);
      assertPrecise(anchorAfter, '重建后的副本齿');
      assert.deepEqual(
        {file: anchorAfter!.file, start: anchorAfter!.start, end: anchorAfter!.end},
        {file: anchorBefore!.file, start: anchorBefore!.start, end: anchorBefore!.end},
        '源码变更后原位置被改写（应保留原值）',
      );

      // 提示需复核：必须是**该意见的 JSX 锚点**给出的复核提示，而不是时间轴复核等其它来源
      const jsxReview = await rebuilt.page
        .locator('[data-testid=note-item] [data-testid=jsx-anchor-review]')
        .first()
        .textContent()
        .catch(() => null);
      assert.ok(jsxReview, '源码变更后没有出现 JSX 锚点的「需复核」提示');
      assert.match(jsxReview!, /需复核/, `复核提示文案不对：${jsxReview}`);

      const badge = (await rebuilt.page
        .locator('[data-testid=note-item] [data-testid=note-jsx]')
        .first()
        .textContent()
        .catch(() => '')) ?? '';
      assert.match(badge, /源码已变/, `徽标应显示「源码已变」，实际：${badge}`);
      // 原位置仍完整展示（不被清空、不被改写）
      assert.match(badge, /src\/Act2\.tsx:\d+:\d+/, '复核状态下仍应显示原位置');

      // MD 投影同样保留原位置
      const md = fs.readFileSync(path.join(rebuilt.reviewDir, 'feedback.md'), 'utf8');
      assert.match(md, /JSX 定义：`src\/Act2\.tsx:31:9`/, 'feedback.md 应保留原精确位置');
      assert.match(md, /实例 `react-key=0`/, 'feedback.md 应保留原实例线索');

      assert.deepEqual(rebuilt.errors, [], '源码变更后页面报错');
    } finally {
      await rebuilt.context.close();
      await rebuilt.browser.close();
      await rebuilt.stopCli();
    }
  } finally {
    fs.rmSync(copy, {recursive: true, force: true});
  }
});

test('JSX：全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
