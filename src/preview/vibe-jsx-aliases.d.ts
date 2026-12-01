/** webpack alias 声明的虚拟模块类型（仅类型检查用，运行时由 alias 解析）。 */

declare module '@vibe/real-jsx-dev-runtime' {
  const mod: unknown;
  export default mod;
  export const Fragment: unknown;
  export const jsxDEV: (...args: any[]) => unknown;
}

declare module '@vibe/real-jsx-runtime' {
  const mod: unknown;
  export default mod;
  export const Fragment: unknown;
  export const jsx: (...args: any[]) => unknown;
  export const jsxs: (...args: any[]) => unknown;
}
