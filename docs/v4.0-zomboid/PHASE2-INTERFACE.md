# 《废土拾荒》v4.0 Phase 1 → Phase 2 接口说明

本文件记录 Phase 1 落地的底座接口，供 Phase 2 接入 5 张精绘 WebP 底图、精雕丧尸/小队精灵与特效时直接复用。

## 1. 底图热插槽（零代码接入）

- 清单：`js/config/scene-assets.js`
  - `SCENE_ASSETS.enabled`：Phase 1 为 `false`（不发起任何图片请求、零 404，自动使用程序像素兜底背景）。Phase 2 将 5 张 WebP 放到 `assets/scenes/tier1.webp` ~ `tier5.webp` 后改为 `true` 即可热启用。
  - `files`：各营地阶（1~5）对应文件名；`dir`：目录前缀（默认 `assets/scenes/`）。
  - `horizon`：底图地平线相对高度（0~1，默认 `0.78`），`stage-canvas.js` 以 `cover` 裁切并令底图地平线对齐场景地面线。
  - `pixelated`：是否保持锐利像素缩放（默认 true，`imageSmoothingEnabled = false`）。
- 加载失败自动静默回退到程序兜底背景；不会抛出异常。

## 2. 舞台渲染模块 `js/ui/stage-canvas.js`

- 入口：`initStageCanvas({ getState, onTapZombie, onClaimAirdrop })`；`getStageDebug()` 返回调试信息；`stopStageCanvas()` 停止 rAF。
- 分层：
  - Layer 0 `drawAssetLayer(tier, atmo)`：WebP 底图 / `drawFallbackScenery(tier, atmo)` 兜底安全屋 + 公路。
  - Layer 1 `drawWeather(atmo, t)`：昼夜循环（薄雾清晨 → 灰黄午后 → 血色黄昏 → 起雾细雨黑夜）+ 暖光。
  - Layer 2 精灵：`drawSquadMember()`（tank/ranger/medic/scavenger 职业外观、休整蹲坐/包扎、血条）、`drawWorker()`、`drawZombie()`（walker/boss/armored/crawler/hospital/industrial/deep/runner 变体，受击闪白 + 击退 + 头顶微型血条）。
  - Layer 3 `drawEffects()` + `drawAirdrop()`：枪口火光、弹道、治疗绿十字、伤害/暴击/战利品飘字、蓝/紫/金掉落发光箱、BOSS 横幅、降落伞空投箱。
- 精雕替换点：Phase 2 在 `drawZombie` / `drawSquadMember` 内部替换为 WebP/雪碧图精灵即可，布局与事件坐标（`computeSquadLayout` / `computeEnemyLayout`）保持不变。
- 点击命中：点击右侧 `x >= 0.46 * W` 触发 `onTapZombie`；命中空投箱（`hitTestCrate`）优先触发 `onClaimAirdrop`。
- 减少动效：监听 `prefers-reduced-motion: reduce`，降低雨滴/云雾粒子数量并保持可读性。
- `#scene` 契约：保留 `.scene.camp-tier-1..5` 与 `#scene-phase` / `#scene-tier`；子节点仅 `<canvas id="stage-canvas">` 与 `.scene-hud`，初始化后永不重建（MutationObserver childList = 0）。

## 3. 引擎事件流与交互接口

- `js/engine/stage.js`（纯内存，不落存档、不写 `localStorage`、不消耗 RNG）：
  - `pushStageEvent(evt)` / `getStageEvents()` / `consumeStageEvents()` / `clearStageEvents()` / `stageEventCount()`，环形队列上限 30。
  - `withoutStageEvents(fn)`：离线模拟、`estimateSquadHourly` 已包裹，避免伪事件。
  - 事件类型：`engage`、`bossSpawn`、`attack`、`playerTap`、`heal`、`kill`、`loot`、`rareDrop`、`wipe`、`sortie`、`airdropSpawn`、`airdropClaimed`、`airdropExpired`。
  - 空投运行时：`tickAirdrop(state, dt)`（在线每 60~90s 生成、存活 25s）、`spawnAirdrop(state)`、`getAirdropView(state)`、`finishAirdrop(state, reason)`。
- `js/engine/combat.js`（同时由 `game.js` 透传）：
  - `tapZombie(state, now = Date.now())`：仅 `mode === 'fight'` 且距上次点击 ≥ 0.3s 生效；伤害 `max(3, Math.round(小队总攻 × 0.35))`；击杀最后一只丧尸正常调用 `onVictory` 结算。返回 `{ ok, dmg, dealt, killed, victory, target, enemyName }`。
  - `claimAirdrop(state)`：每个空投箱仅可领取一次；奖励约 30~60 秒当前废料产出的废料 + 少量食物/净水 + 1~2 芯片（Phase 3 起 2 枚）。
- `js/main.js` 动作：`handleAction('tapZombie')`、`handleAction('claimAirdrop')`；调试句柄 `window.__WASTELAND__` 新增 `tapZombie / claimAirdrop / spawnAirdrop / getAirdrop / stageDebug`。
- 常量：`STAGE_QUEUE_MAX = 30`、`STAGE_TAP_COOLDOWN = 0.3`、`AIRDROP_MIN_GAP = 60`、`AIRDROP_MAX_GAP = 90`、`AIRDROP_LIFE = 25`。

## 4. Phase 2 建议改动点

1. 放入 `assets/scenes/tier1.webp` ~ `tier5.webp`，把 `SCENE_ASSETS.enabled` 设为 `true`（可按实际底图微调 `horizon`）。
2. 在 `stage-canvas.js` 的精灵绘制函数中接入精雕雪碧图（建议保留 `enemyFx[i]` 受击/击退状态与 `enemyLayout` 坐标，以便复用现有子弹轨迹与飘字）。
3. 如需新增特效，直接消费 `consumeStageEvents()` 的事件即可，无需改动引擎数值与长线模拟。