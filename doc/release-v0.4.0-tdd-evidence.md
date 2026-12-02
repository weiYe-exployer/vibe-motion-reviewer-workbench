# v0.4.0 红测留证记录（R11-REMOTION-NATIVE）

> 角色：独立测试与验证 Worker（C）。本阶段只写测试、夹具与本文；**未修改 `src/` 任何业务代码**，未提交、未打标签。
> 契约依据：[系统设计](remotion-native-timeline-design.md)（§3–§10、§14.1 裁决 U1–U10）、[测试设计](remotion-native-timeline-test-design.md)、[需求规格 §8.3](REQUIREMENTS.md#83-复用-remotion-原生序列与播控能力r11-remotion-nativev040-已确认待实现)、[发布流程 §2](release-process.md)。
> 记录日期：2026-12-02。基线：`dev` 工作区（含步骤 1 设计文档，`src/` 仍为 v0.3.0 实现）。
>
> **后续状态（步骤 4）**：开发 Worker B 已实现全部 `src/` / `bin/`，本文登记的失败用例已全部转绿；本轮 6 处测试自身笔误的修正与最终验收结论见[验收记录](release-v0.4.0-acceptance.md)。

---

## 0. 结论

新增/演进/退役共 26 个测试文件与 1 套夹具，在**当前未修改 `src/` 的基线上真实失败**，失败原因全部与冻结契约一致：

| 失败形态 | 命中用例 |
| --- | --- |
| 模块不存在（`ERR_MODULE_NOT_FOUND`） | `S-U01…S-U22`（`sequence-tree.ts`）、`S-U23…S-U26`（`sequence-anchor.ts`）、`S-U35…S-U38`（`sequence-nav.ts`） |
| 校验器缺新口径（应拒绝却放行） | `S-V02`（`shotId` > 200）、`S-V03`（相对帧 > 绝对帧）、`S-V04`（原生锚点 `actId` 非 null） |
| MD 仍依赖时间轴（`timelines` 未换成 `compositionFps`） | `MD 补充：fps 兜底链` |
| 服务端仍暴露/校验时间轴 | `HTTP-01`、`HTTP-07`、`PUT /api/compositions`、`A-I04`、`S-I02`、`S-I04`、`S-I05`、`AUDIT-C2`、`AUDIT-C3` |
| 仍读 `timeline.json`（非法 JSON 直接启动失败） | `S-I07`、`R11-SEQ-05 E2E` |
| CLI `--timeline` 仍解析校验、无废弃提示 | `R1 --timeline 任意值`、`R1-CLI-09` |
| 页面仍用旧时间轴（`timelineBinding` 等） | `R1 未指定端口`（`assertServiceUsable`） |
| 新增 `data-testid` 不存在 | `S-E*`、`P-E*`、`T-E*`、`N-E02`、`N-E10…N-E31`、时间轴新增 3 例 |
| 旧锚点仍被判「需复核」 | `D-03`、`R11-SEQ-04 E2E` |

同批**通过**的阳性对照见 §5。

---

## 1. 候选摘要

| 项 | 值 |
| --- | --- |
| 分支 | `dev` |
| 基线提交 | `58df1aa`（v0.3.0 封板） |
| 改动/新增文件数 | 43（`git ls-files -m` + `git ls-files -o --exclude-standard`，含步骤 1 的三份设计文档改动与本文） |
| 有序文件摘要 | 对**仍存在**的改动/新增文件按路径排序取 `shasum -a 256`，再对结果取 `shasum -a 256`：`df98dc9b9fddbf1e67b004c1750c2eed7dce148387c224cd2a459d71f9950bdd`（37 个文件；删除的 7 个文件不参与摘要） |

复核命令（仓库根目录执行；摘要随工作区内容变化）：

```sh
git rev-parse HEAD
{ git ls-files -m; git ls-files -o --exclude-standard; } | sort -u \
  | grep -v '^doc/release-v0.4.0-tdd-evidence.md$' \
  | while read -r f; do [ -f "$f" ] && echo "$f"; done > ~/tmp/v040-files.txt
xargs shasum -a 256 < ~/tmp/v040-files.txt | shasum -a 256
```

> 摘要排除本记录文件，便于在补写本文时仍能比对同一份代码/测试状态。工作区未提交，无法由 `git` 单独还原。

### 1.2 红测文件哈希（**红测阶段**运行前后不变）

> 下表是步骤 2 红测阶段的状态。步骤 4 修正 6 处测试笔误后，`test/e2e/sequence-tree.test.ts`、
> `test/e2e/example-review.test.ts`、`test/integration/cli.test.ts`、`test/fixtures/sequences/src/index.tsx`
> 与 `test/e2e/sequence-helpers.ts` 的哈希已变化；最终状态与验收结论见[验收记录](release-v0.4.0-acceptance.md)。


| 文件 | sha256 |
| --- | --- |
| `test/unit/sequence-tree.test.ts` | `d84c915d59f017bbdd867b99992eac38345f6757fa44de68c98fdb4ceb839a26` |
| `test/unit/sequence-anchor.test.ts` | `b8c26393653246430402e9d3914e4cdada2b3e478468cc747c1a109cb47a7a17` |
| `test/unit/sequence-nav.test.ts` | `4f4897999809a35a12d15981e6664ffbbad7827545f229eb6152773b6703f505` |
| `test/unit/md.test.ts` | `816450e86417242b0d3ebc64511886e67e9cc9297b5823395028a9b8290d2992` |
| `test/unit/validate.test.ts` | `3c434790f0071995c18e9140ebd0ecd9b2a5c60e423008fdf131bd6034749931` |
| `test/integration/api.test.ts` | `d1bfd977dd2fae669b587a426696deb11e8eb77c5c24d92422a8b890ee0b4f1e` |
| `test/integration/audit-regressions.test.ts` | `223978cb8039803c7d4fb5f1b358b9c9cff927e14a97ee865835c48454b68914` |
| `test/integration/cli.test.ts` | `c8b1c0a18658d904f3cf5a13a8637be344a499bc737890ddc906cbf52de24783` |
| `test/integration/composition-size.test.ts` | `ed89752ea6406e8603107fb60c1adde92503373321b5e9307c841b5f0f733d8b` |
| `test/integration/helpers.ts` | `931c95c344b6a1472a9aa32c4238cc4b7647f41657a46158fc9faf835dc76050` |
| `test/integration/fixtures-selftest.test.ts` | `a06c6d27c27b235987dcbac269f51f70f8a367174df6950b00631210f1abb780` |
| `test/e2e/sequence-tree.test.ts` | `9f31aaf02d25ad106c3ef4d30e15441ad0b9637c530c10f374b1f0c8855b60aa` |
| `test/e2e/player-controls.test.ts` | `8119d536e20198732b8548e98b18bf4bcc913b22d25602eedd3e83972899f093` |
| `test/e2e/sequence-timeline.test.ts` | `d034d7926ccc20939c57bb6c749734dc25c2bffee8712809d2e24270d7c9d5c7` |
| `test/e2e/sequence-helpers.ts` | `063d3cf5b93960d81171ca7b7f7df653995e7faa5777c860d9bcdcedcbbfcda7` |
| `test/e2e/nav.test.ts` | `8505fa64c0b41cb7c40f976f2ce46e06d401ca7258c147d2a433c54853f29bc0` |
| `test/e2e/nav-helpers.ts` | `e8a48f2f067b52aebfbdb0ae511bcdc0a4cd84e726bb9bc7fc588f3862d02b0e` |
| `test/e2e/timeline.test.ts` | `fc1cb94a5eea879070a1afd9323abc81a7f0197dab90b6910374496d2637f18a` |
| `test/e2e/notes.test.ts` | `4a4f1e54fbcf0a8c7820c3db39e673cc0d0517d87b298265c723da868b6979c1` |
| `test/e2e/example-review.test.ts` | `8792983c6673aea69db098789976c08e1c8408fde11bce39c388f205fa84de98` |
| `test/e2e/ledger.test.ts` | `4d701e29e138e4e79a8c46a1bc84a5d690096081f8090424f16b60550a794448` |
| `test/e2e/helpers.ts` | `da08fc0fc367fcf224871da0ab7a18f81a299927188f8aab510e2adb77dab291` |
| `test/e2e/anchor-helpers.ts` | `e873673aed4210cc5182f2fcebb74f5fa946b20251f4b096e5818644d91d82eb` |
| `test/e2e/aspect-invalid.test.ts` | `b9dbfaa3d428ffc2c58213fdcfe568fb993d6793ce611497eb2d175da7cfffdc` |
| `test/fixtures/sequences/src/index.tsx` | `a39c39943f488fa1019b264f9472d4d1d6ffbc9b4cb9c38a33e5a8fd87737a07` |

---

## 2. 命令与计数

隔离：`TMPDIR="$HOME/tmp"`；夹具复制到 `~/tmp` 唯一目录，`--review-dir` 用 `mkdtemp`，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。

| 命令 | 退出码 | tests / pass / fail / cancelled / skipped / todo |
| --- | --- | --- |
| `node --test "test/unit/*.test.ts"`（全量单测） | 1 | 184 / 177 / 7 / 0 / 0 / 0 |
| `node --test "test/integration/*.test.ts"`（全量集成） | 1 | 208 / 195 / 13 / 0 / 0 / 0 |
| `node --test "test/e2e/*.test.ts"`（全量 E2E） | 1 | 208 / 144 / 64 / 0 / 0 / 0 |
| `node --test test/e2e/sequence-tree.test.ts test/e2e/player-controls.test.ts test/e2e/sequence-timeline.test.ts`（三个新增 E2E） | 1 | 38 / 6 / 32 / 0 / 0 / 0 |

单元层 7 条失败 = 3 个整文件（模块不存在）+ 1 条 MD 口径 + 3 条新校验口径。
集成层 13 条失败 = 4 条 meta/health 口径 + 2 条 PUT/尺寸响应 + 3 条锚点校验 + 1 条 `timeline.json` 不读 + 3 条 CLI。
E2E 层 64 条失败全部集中在「新增 `data-testid` 不存在」「旧锚点仍判需复核」「旧时间轴提示仍在」，以及 144 条既有用例通过；三个新增 E2E 文件单独跑为 6 通过 / 32 失败，6 条通过项正是 §5 的阳性对照。

> 说明：E2E 基线在缺失节点处按 5s 上限给出可读失败（`page.setDefaultTimeout(5000)`），不再出现 30s 空转。

---

## 3. 失败清单（原始摘录）

### 3.1 单元：模块/导出不存在

```
✖ test/unit/sequence-anchor.test.ts
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../src/shared/sequence-anchor.ts'
  imported from .../test/unit/sequence-anchor.test.ts
```

```
✖ test/unit/sequence-nav.test.ts
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../src/shared/sequence-nav.ts'
```

```
✖ test/unit/sequence-tree.test.ts
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../src/shared/sequence-tree.ts'
```

### 3.2 单元：MD 仍按 `timelines` 取 fps

```
✖ MD 补充：fps 兜底链 compositionFps → defaultFps → 30
  AssertionError [ERR_ASSERTION]: 60fps 下 60 帧 = 1 秒
  actual:   '- 帧：60（00:02.00）'
  expected: /（00:01\.00）/
```

`RenderOptions.timelines` 在基线上不存在，传 `compositionFps` 被忽略，fps 回落到 30。

### 3.3 单元：新锚点校验口径未实现

| 编号 | 断言消息 | 期望 / 实际 |
| --- | --- | --- |
| S-V02 | `201 字符应被拒绝` | 期望 `ok=false`；实际 `ok=true` |
| S-V03 | `大于绝对帧应被拒绝` | 期望 `ok=false`；实际 `ok=true` |
| S-V04 | `原生锚点带 actId 应被拒绝` | 期望 `ok=false`；实际 `ok=true` |

```
✖ S-V02 shotId 长度上限 200：200 通过，201 拒绝
  AssertionError [ERR_ASSERTION]: 201 字符应被拒绝
  true !== false
✖ S-V03 shotRelativeFrame 不得大于 absoluteFrame（absFrom ≥ 0 的必要条件）
  AssertionError [ERR_ASSERTION]: 大于绝对帧应被拒绝
  true !== false
✖ S-V04 原生锚点（seq: 前缀）必须 actId 与 actRelativeFrame 均为 null
  AssertionError [ERR_ASSERTION]: 原生锚点带 actId 应被拒绝
  true !== false
```

### 3.4 集成：meta/health 仍暴露时间轴

```
✖ HTTP-07 GET /api/health → 200，只含 {ok:true}（timeline 字段已退役，裁决 U7）
  AssertionError [ERR_ASSERTION]: health 仍返回 timeline：{"ok":true,"timeline":{...}}
✖ HTTP-01 GET /api/meta 字段齐全，且不再含 5 个 timeline 键（裁决 U7）
  AssertionError [ERR_ASSERTION]: meta 仍返回 timelines：[...]
✖ PUT /api/compositions 注册合成 → meta 回显，defaultCompositionId 选中
  AssertionError [ERR_ASSERTION]: PUT 响应不再回显 timelines
✖ A-I04 全部合法（16:9 / 9:16 / 21:9）→ 200，响应不再含 timeline 键
  AssertionError [ERR_ASSERTION]: PUT 响应不应再回显 timelines
```

### 3.5 集成：锚点校验仍查时间轴表

```
✖ S-I02 原生锚点带 actId → 400，文案点出 actId（防止新旧语义混写）
  AssertionError [ERR_ASSERTION]: 期望 400，实际 200：{"id":"...","status":"open",...}
✖ AUDIT-C2 原生锚点：actId 非 null → 400（新旧语义混写）
  AssertionError [ERR_ASSERTION]: 实际 200 {...}
✖ AUDIT-C3 原生锚点：actRelativeFrame 非 null → 400
  AssertionError [ERR_ASSERTION]: 实际 200 {...}
✖ S-I04 shotRelativeFrame > absoluteFrame → 400（absFrom ≥ 0 的必要条件）
  AssertionError [ERR_ASSERTION]: 期望 400，实际 200
✖ S-I05 shotId 超过 200 字符 → 400
  AssertionError [ERR_ASSERTION]: 期望 400，实际 200
```

### 3.6 集成：仍读 `timeline.json`

```
✖ S-I07 review 目录里的 timeline.json 不被读取：非法内容也照常启动与写入
  Error: 时间轴不是合法 JSON：.../vr-review-ignored-timeline-.../timeline.json
    at startServer (.../src/server/index.ts:110:11)
```

### 3.7 集成：CLI `--timeline` 仍校验、无废弃提示

```
✖ R1-CLI-09 --help → 退出码 0，列出全部参数
  AssertionError [ERR_ASSERTION]: --timeline 用法行未标注废弃：--timeline <path>   时间轴 JSON（按合成 ID 分桶）；默认 <review>/timeline.json
✖ R1 --timeline 任意值（含不存在路径）→ 服务正常启动、stderr 一次性废弃提示、不读文件
  AssertionError [ERR_ASSERTION]: stderr 未打印 --timeline 废弃提示：""
✖ R1 未指定端口：默认 4400，被占用时回退且服务可用（兼容本机并行预览）
  AssertionError [ERR_ASSERTION]: 回退实例：/api/meta 不应再返回 timelineBinding（裁决 U7）
```

### 3.8 E2E：新增 `data-testid` 不存在

```
✖ S-E01 扫描遮罩：切换合成时出现 [data-testid=sequence-scan]，结束后消失
  Error: 未找到 [data-testid=sequence-scan]：扫描遮罩尚未实现（R11-SEQ-01）
✖ S-E03 扫描完成后大纲出现全部可见序列（含 1 帧、条件渲染、Series 段）
  AssertionError [ERR_ASSERTION]: 大纲结构键不符：[]
✖ S-E10 面包屑路径：嵌套显示 A / B / C，间隙显示 —
  Error: 未找到 [data-testid=breadcrumb-path]：序列面包屑尚未实现（R11-SEQ-02）
✖ P-E01 倍速控件：select 含 0.5x/1x/1.5x/2x，默认 1x
  Error: 未找到 [data-testid=playback-rate]：倍速切换（R11-PLAYER-01）尚未实现
✖ T-E01 多轨：3 行序列轨，深度 0/1/2 各一行
  Error: 未找到 [data-testid=timeline-sequence-row]：多轨时间轴尚未实现（R11-SEQ-03）
✖ N-E10 大纲结构：Hero 与 Pic 两个平级序列都存在，层级相同
  AssertionError [ERR_ASSERTION]: 大纲缺 Hero：[]
```

### 3.9 E2E：原生锚点未落盘、旧锚点仍判需复核

```
✖ S-E15 原生锚点：新建意见写入 seq:<key>、actId=null、相对帧 = abs - absFrom
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  + 'Seq-Nested'
  - 'seq:Act1#0/Scene#0/Beat#0'
```

```
✖ D-03 旧锚点历史意见：可读可选中，不因无序列被判失效（零迁移）
  AssertionError [ERR_ASSERTION]: 旧锚点不得因无序列被误判失效
  actual: '...⚠ 需人工复核：该合成时间轴缺失，无法核实'
```

### 3.10 E2E：仍读 `timeline.json`（非法内容直接启动失败）

```
✖ R11-SEQ-05 E2E review/timeline.json 存在时无提示条、不影响新建意见
  Error: 时间轴不是合法 JSON：.../timeline.json（Expected property name or '}' ...）
    at startServer (.../src/server/index.ts:110:11)
```

### 3.11 E2E：示例工程旧镜头色带断言

```
✖ 示例：底部两条序列块为 Act1-深海浮游 90 帧、Act2-机械剖面 300 帧
  AssertionError [ERR_ASSERTION]: 缺 Act1-深海浮游 序列块：[]
✖ L08-01 真实 CLI 打开示例：... 
  AssertionError [ERR_ASSERTION]: 缺第一幕序列块：[]
```

---

## 4. 用例与需求映射

见[测试设计 §5](remotion-native-timeline-test-design.md#5-需求--用例映射)。要点：

| 需求 | 主证据 |
| --- | --- |
| R11-SEQ-01 | 3 个单测文件整文件失败（模块不存在）+ `S-E01…S-E04` |
| R11-SEQ-02 | `S-E05…S-E13`、`N-E02`、`N-E10…N-E21` |
| R11-SEQ-03 | `T-E01…T-E07`、`N-E22…N-E27`、时间轴新增 3 例 |
| R11-SEQ-04 | `S-V02…S-V05`、`S-I02/S-I04/S-I05`、`AUDIT-C2/C3`、`S-E15`、`D-03` |
| R11-SEQ-05 | `S-I07`、`HTTP-01/07`、`A-I04`、`R1 --timeline`、`R1-CLI-09`、`R11-SEQ-05 E2E`、`T-E06/T-E07` |
| R11-PLAYER-01…03 | `P-E01…P-E11` 全部失败（控件不存在） |

---

## 5. 阳性对照（同批通过，证明未误伤既有契约）

| 编号 | 层 | 保护的行为 | 基线结果 |
| --- | --- | --- | --- |
| S-V05 | U | 旧锚点的 `actId` / `actRelativeFrame` 语义保留 | 通过 |
| MD-04b | U | 旧锚点按原 `shotId` 分组 | 通过 |
| AUDIT-C1 | I | 旧锚点不因「镜头不在表里」被拒 | 通过 |
| AUDIT-C4 | I | 帧范围仍校验（≥ duration → 400） | 通过 |
| AUDIT-C5 | I | 合法原生锚点不被误伤 | 通过 |
| S-I01 | I | 原生锚点创建成功并原样落盘 | 通过 |
| S-I03 | I | 旧锚点照常创建 | 通过 |
| S-I06 | I | 合成级哨兵锚仍可创建 | 通过 |
| AUDIT-A / D1–D3 | I | MD 自愈、Host/Origin 同源 | 通过 |
| S-E16 | E | 序列间隙写合成级哨兵锚（`shotId = compositionId`） | 通过 |
| S-E17 | E | 序列夹具全程零 console error | 通过 |
| P-E12 | E | 播控夹具全程零 console error | 通过 |
| T-E05 / T-E06 / T-E07 | E | 整栈高度、旧色带退役、零序列回退单轨 | 通过 |
| N-E01 / N-E03…N-E09 | E | 导航折叠、目录树、搜索、徽章、摘要、切合成 | 通过 |
| N-E24 / N-E25 / N-E27 | E | 自由拖拽轨、意见刻度、跨行播放头 | 通过 |
| 时间轴 10 例 | E | 点击/拖拽/刻度/键盘语义不变 | 通过 |
| `render/pick/resolution-*` 等 | E | 与序列无关的既有用例 | 通过 |

---

## 6. 参考实现自校验（防止把错误期望交给开发 Worker）

三个新增单测文件先用 `~/tmp` 下的**一次性参考实现**跑过（不入库），确认期望值内部自洽且可实现：

| 文件 | 参考实现结果 |
| --- | --- |
| `sequence-tree.test.ts`（28 例） | 28/28 通过 |
| `sequence-nav.test.ts`（7 例） | 7/7 通过 |

自校验期间修正了 4 类**测试侧**错误（都已落回仓库）：

1. `parent` 在注册表里是**父节点随机 id**，不是名字。测试助手原先直接传名字，导致子节点被当成根、窗口全错；改为 `parentName` / `parentId` 由 `tree()` 解析。
2. 父时钟长度 ≠ 源码帧数。`rate=2` 的父序列 `durationInFrames=100` 时，`TSequence.duration` 是 **50**；S-U08/S-U11 的声明值原先写成 100，已按父时钟长度修正。
3. 叶阶梯不只含嵌套子节点：`Fast`、`Trimmed` 这类没有子节点的顶层序列同样是叶。S-U36 已补上。
4. 隐藏父的压平子节点（`HiddenChild`）是**顶层组目标**（`depth=0`），不是只有可见父的子节点才算；S-U35 已按 R3 修正。

> 这 4 处属于测试自身的口径错误，不是产品缺陷；修正后参考实现全绿，说明期望值可以被一份符合设计的实现满足。

### 6.1 窗口公式的口径澄清（供开发 Worker 对齐）

系统设计 §3.5 的**伪代码**写 `a = pA + (n.from - n.trim) / pr`，对根级 trim 序列会得出 `[0,90)`（`from=10, trim=20`）；而同一节的**实测表**与浏览器采样都是 `[10,110)`。两者矛盾时以实测表为准（§10.5 要求「必须包含 §3.5 的 8 组实测样例」）：

- 窗口起点只由 `from` 决定，`trim` 只平移**局部时钟**（F10）；
- 正确表达式是 `a = pA + n.from / pr`，`trim` 只影响 `localOf`。

测试 `S-U04`/`S-U05`/`S-U06` 锁定这一口径。参考实现按此公式与 Remotion 的 `cumulatedFrom` 链一致，28 例全绿。

---

## 7. 只读边界与隔离

- 本轮只写 `test/unit/`、`test/integration/`、`test/e2e/`、`test/fixtures/sequences/`（新增）、
  `test/fixtures/aspect-nav/timeline.json` 与 `test/fixtures/aspect-invalid/timeline.json`（删除）、
  `doc/remotion-native-timeline-test-design.md`、`doc/release-v0.4.0-tdd-evidence.md`、`doc/README.md`、`test/README.md`。
- `git status --short src/ bin/ examples/ package.json` 为空：业务代码零改动。
- 所有浏览器运行在 `~/tmp` 的独立夹具副本上，`--review-dir` 唯一命名，服务 `port: 0`；
  未接管任何已运行预览，只结束本任务创建的进程；未写 `/tmp` 或 `/private/tmp`。
- 未修改被审示例工程 `examples/review-animation/`（改源码的用例一律先复制到 `~/tmp` 再改副本）。
- 未提交、未打标签、未推送。
