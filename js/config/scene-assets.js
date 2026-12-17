// v4.0 Phase 2：Canvas 防线底图热插槽 manifest（5 张 960×420 精绘安全屋底图已就位）
// 底图由老板 Gemini 出图、预加工为 960×420 轻量 WebP（5 阶合计约 292 KB），存于 assets/scenes/。
// 实测构图（逐行亮度剖面）：路缘石线 y≈73%，底部平坦柏油公路带 y≈74%~95%，双黄线 y≈83%~84%，
// 近端白色边线 y≈95% —— 精灵脚底基准线取 0.875H（见 STAGE_DESIGN.groundRatio），稳稳踩在公路带上。
// 加载失败仍会静默回退到 stage-canvas.js 的程序兜底背景，不会抛异常。

export const SCENE_ASSETS = {
  enabled: true,
  dir: 'assets/scenes/',
  files: {
    1: 'tier1.webp',
    2: 'tier2.webp',
    3: 'tier3.webp',
    4: 'tier4.webp',
    5: 'tier5.webp',
  },
  // 脚底基准线相对高度（0~1）：位于底图公路带中段，双黄线与近端边线之间
  horizon: 0.875,
  // 5 张底图是锐利粗描边暗黑手绘插画（非像素风）：关闭像素化缩放，开启高质量平滑
  pixelated: false,
  // 各阶底图暖光源（篝火 / 窗户 / 探照灯 / 聚变核心）的实测横向位置（舞台坐标 0~1），
  // 供 Layer 1 呼吸暖光晕对位，不遮挡底图细节
  focalX: { 1: 0.18, 2: 0.415, 3: 0.29, 4: 0.2, 5: 0.5 },
};

export function getSceneAssetUrl(tier) {
  const t = Math.max(1, Math.min(5, Math.floor(Number(tier) || 1)));
  const f = SCENE_ASSETS.files[t];
  return f ? `${SCENE_ASSETS.dir}${f}` : null;
}
