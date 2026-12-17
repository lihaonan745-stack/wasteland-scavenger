// v4.0 Phase 1：Canvas 防线底图热插槽 manifest
// Phase 1 老板在 Gemini 出图期间 enabled = false → 不发起任何图片请求（零 404、零控制台报错），
// stage-canvas.js 自动降级为程序绘制的横版像素安全屋 + 荒野公路兜底背景。
// Phase 2 将 5 张精绘 WebP 放入 assets/scenes/tier1.webp ~ tier5.webp 后把 enabled 改为 true，
// 即可零代码改动热启用；加载失败仍会静默回退到兜底背景。

export const SCENE_ASSETS = {
  enabled: false,
  dir: 'assets/scenes/',
  files: {
    1: 'tier1.webp',
    2: 'tier2.webp',
    3: 'tier3.webp',
    4: 'tier4.webp',
    5: 'tier5.webp',
  },
  // 底图中地平线所在相对高度（0~1）：cover 裁切时对齐画面底部地平线
  horizon: 0.78,
  // 像素风锐利缩放
  pixelated: true,
};

export function getSceneAssetUrl(tier) {
  const t = Math.max(1, Math.min(5, Math.floor(Number(tier) || 1)));
  const f = SCENE_ASSETS.files[t];
  return f ? `${SCENE_ASSETS.dir}${f}` : null;
}