import React from 'react';
import {createRoot} from 'react-dom/client';
import {Internals} from 'remotion';
import {WorkbenchApp} from '../ui/App.tsx';

/**
 * 工作台运行时 entry。
 *
 * 被塞进目标项目自己的 webpack entry 数组末位（原位置是 Studio 的 previewEntry）。
 * 这里的 Root 就是目标项目 registerRoot() 注册的组件。
 *
 * 必须在渲染前确保 sequence stack traces 已开启——dev 构建会自动开，
 * 这里再调一次是幂等保险（函数内部有 stackTracesEnabled 标志）。
 */
function boot(): void {
  const enable = (window as unknown as {remotion_enableSequenceStackTraces?: () => void})
    .remotion_enableSequenceStackTraces;
  try {
    enable?.();
  } catch {
    // 忽略：prod 构建里不存在，此时源码定位会降级，不影响画面
  }
}

boot();

Internals.waitForRoot((Root) => {
  const el =
    document.getElementById('root') ??
    document.body.appendChild(Object.assign(document.createElement('div'), {id: 'root'}));

  createRoot(el).render(React.createElement(WorkbenchApp, {Root: Root as React.FC}));
});
