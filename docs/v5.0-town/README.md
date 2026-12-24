# 《废土拾荒》v5.0 Phase 1 · 桌面底边像素活体镇

## 交付范围

- 默认入口 `index.html`：蓝天桌面天幕 + 底部 320px 全宽像素镇 + 白色贴纸描边。
- 56×11 逻辑网格（24px/格，1344×264），`js/ui/town-canvas.js` 使用 Canvas 2D，DPR≤2 采样且 `imageSmoothingEnabled=false`。
- 纯视觉 `js/engine/town-sim.js`：独立 mulberry32 种子，不读取/写入 state、不消耗 `state.rngState`、不调用经济。村民数量严格跟随 `state.survivors`，岗位跟随 `state.jobs`，沿道路工作/休息/搬运；含 2 辆运输车。
- `js/ui/v5-ui.js`：5 个上方天幕抽屉、8 资源补给铭牌、地图建筑气泡；所有数值来自原 engine/config。
- `js/v5-main.js`：继续使用 `SAVE_KEY=wasteland_scavenger_v3_idle`、原 `loadGame/saveGame`、5 秒节流、`visibilitychange`、`beforeunload/pagehide/blur`、`AndroidBridge.schedule`。在线推进沿用 `tick/tickAirdrop/tickHorde/tickHeroics`，离线仍只走 `simulateOffline`。
- 原 `js/engine/*`、`js/config/*`、`assets/scenes/tier1..5.webp` 未修改。

## Phase 2 美术精雕接口

Canvas 绘制函数集中在 `js/ui/town-canvas.js` 的 `draw()`：

- `tree / fence / crops / well / workshop / windmill / ark / wonder / house / person / drawCarry` 都是纯 Canvas 逻辑像素绘制，可直接替换为 Phase 2 精灵图集；保持 24px 网格和 `ctx.imageSmoothingEnabled=false`。
- `BUILDING_SITES` 是建筑命中、定位、气泡与升级粒子的唯一坐标表。
- `enemyPoints(s, state)` 合并常规 `state.combat.enemies` 与 `getHordeView(state).zombies`；保留 `boss` 血条。
- `addTownUpgrade(id, lv)` 触发暖金火花与 `▲ Lv.X`；`triggerTownHordeFx('fire'|'flare')` 触发血月支援特效。
- `town-sim.js` 输出村民 `{id,role,x,y,state,carry,path,dir,animT}`；Phase 2 可按 `role/carry/state` 替换更完整的挥锄、举包、行走帧。
- `initTownCanvas` 暴露 `panTo/panBy/getDebug/getSim/select/destroy`。

### 调试句柄 `window.__WASTELAND__`

- 状态与存档：`getState/saveNow/grantResources/seedState/setPopulation/getClock/storageKey`
- 长卷：`getTown/panTo/panDefense/getTownSim/selectBuilding/closeBuildingBubble`
- 抽屉：`openDrawer/closeDrawer/getOpenDrawer/setMode/setTransparent`
- 建筑：`action('buyBuilding'|'buyWonder',{id})/upgradeBuilding/upgradeWonder/refresh`
- 战斗：`startHorde/useMolotov/useFlare/advanceHorde/getHorde/tapZombie/claimAirdrop/spawnAirdrop/getAirdrop/focusTarget/getFocusEnemyIndex`
- 大招：`getHeroics/setHeroRage/triggerUltimate`
- 电台：`action('openInbox'|'openSettings'|'openGuide'|'toggleSound')`

Phase 2 可继续深化：精灵图集与更多动作帧、装备红绿逐词条对比、芯片强化按钮、电台复杂选项 UI；当前均保留原 engine 动作入口，不影响核心公式。

## 验证

```sh
node tests/engine.test.mjs        # 48/48
node tests/sim-longterm.mjs       # 19/19
node tests/qa-blackbox.mjs        # 22/22
node tests/qa-v5-pixel-town.mjs   # 35/35 + 4 张截图
```

截图目录：`docs/v5.0-town/`。
