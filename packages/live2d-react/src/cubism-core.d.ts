// 声明由应用在 React 启动前加载的 Cubism Core 全局对象。

// 播放器只需确认 Core 已加载；真实 API 由 pixi-live2d-display 内部消费。
declare global {
  interface Window {
    Live2DCubismCore?: unknown;
  }
}

export {};
