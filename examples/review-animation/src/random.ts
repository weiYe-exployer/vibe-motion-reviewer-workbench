/** 固定 seed 的确定性伪随机数（mulberry32）。
 *
 * 用途：星空、生物分布等「看起来随机」的布局。
 * 用固定 seed 保证每次渲染、每台机器得到完全相同的画面——
 * 审阅与 E2E 都依赖「同一帧永远是同一张图」。
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 在 [min, max) 内取一个确定性的浮点数。 */
export function randBetween(rnd: () => number, min: number, max: number): number {
  return min + rnd() * (max - min);
}
