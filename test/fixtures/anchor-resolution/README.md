# `anchor-resolution` 夹具（红测专用）

「意见两态 + 定义级定位」的独立夹具，与 `examples/review-animation` 完全解耦，
因此不受示例 390 帧改动影响。

- 单合成 `Anchors-16x9`，1280×720，30fps，180 帧，无外部素材。
- 运行时由 `test/support/fixtures.ts` 复制到 `<home>/tmp/vr-anchor-resolution-<随机>`。
- 仓库内本目录只读；需要变体时复制到 `~/tmp` 再改副本。

## 场景与坐标

| 元素 | 构造 | 用途 | 合成坐标 |
| --- | --- | --- | --- |
| `anchors-stable` | 元素**自身** `data-review-id` | 稳定身份优先匹配 | (160, 160) |
| 三个 `<rect>` | `[0,1,2].map`，React key 区分 | 同定义多实例 | 第二个在 (420, 290) |
| `anchors-group` | 祖先 `data-review-id` 包两个同构子元素 | 祖先 id 只缩小范围 | 第一个在 (800, 300) |
| 两个同构 `<circle>` | 无 key、无自身 id、源码完全一致 | 实例不可唯一确认 | 第一个在 (1050, 200) |
| 两个 `anchors-dup` | 重复 `data-review-id` | 重复 id 不得当身份 | (200, 600) / (320, 600) |
| `anchors-removable` | 帧 < 60 才渲染 | 删除目标 | (1100, 600) |

## 变体（测试在 `~/tmp` 副本里做）

| 变体 | 做法 |
| --- | --- |
| 行号漂移 | 在目标元素前插入注释行 |
| 格式化 | 重排属性换行/缩进 |
| 改定义 | 改属性值（如 `fill`） |
| 删除目标 | 删掉该元素 |
| 稳定 ID 改指 | 把 `data-review-id` 移到另一个宿主元素 |

## 复现

```sh
mkdir -p "$HOME/tmp"
export TMPDIR="$HOME/tmp"

npm run typecheck
node --test test/unit/anchor-resolution.test.ts
node --test test/integration/complete-reopen.test.ts
node --test test/e2e/anchor-resolution.test.ts
node --test test/e2e/resolution-status.test.ts
node --test test/e2e/resolution-draft.test.ts
```

红测阶段预期：单元与集成全部失败（缺解析入口、缺 `/complete` 与 `/reopen` 端点），
E2E 的定位与草稿用例失败，`S-05` / `S-06` / `D-05` / `D-06` / 无 console error 等
「现有行为已满足」的用例通过。
