import {getCompositions} from '@remotion/renderer';
import type {CompositionInfo} from '../shared/types.ts';

/**
 * 从 bundle 读取合成元数据。
 *
 * ⚠️ 注意：这个函数需要 bundle 里存在 Studio 的 renderEntry（它会注入
 * window.getStaticCompositions）。我们的自定义 entry 没有那个注入，
 * 所以运行时工作台**不使用**这个函数——合成信息直接从浏览器里的
 * CompositionManager 读（见 ui/App.tsx 的 useHarvest）。
 *
 * 保留此函数仅用于 CLI 的 --list 之类的离线查询场景，且需要改成
 * 用 Studio 的 entry 打包。当前阶段未启用。
 */
export async function readCompositions(bundleDir: string): Promise<CompositionInfo[]> {
  const comps = await getCompositions(bundleDir, {inputProps: {}} as any);
  return comps.map((c) => ({
    id: c.id,
    width: c.width,
    height: c.height,
    fps: c.fps,
    durationInFrames: c.durationInFrames,
    folderName: (c as any).folderName ?? null,
  }));
}

export function pickDefaultComposition(comps: CompositionInfo[]): CompositionInfo | null {
  if (comps.length === 0) return null;
  return (
    comps.find((c) => /-16x9$/.test(c.id)) ??
    comps.find((c) => !/^Scene-/.test(c.id)) ??
    comps[0]
  );
}
