# 《废土拾荒》v3.0 · Phase 1 交卷报告（核心引擎 + 数值模拟 + 可玩底版）

## 1. 仓库与分支

- 仓库路径：`C:\Users\lihao\orca\projects\wasteland-scavenger`
- 开发分支：`v3-idle-rework`（基于 `main` v2.1 提交 `dc21b46`；`main` 未改动、未合并、未 push main）
- 最新 commit：`7125f65`（v3.0 Phase 1: 核心引擎 + 数值模拟 + 模块化挂机界面）+ 本报告归档提交
- 远端推送状态：**未能推送**。`git push -u origin v3-idle-rework` 返回 `remote: Permission to lihaonan745-stack/wasteland-scavenger.git denied to lihaonan745-stack. / 403`（当前环境 Git 凭据无写权限，未使用 force）。全部改动已提交在本地 `v3-idle-rework` 分支，可由协调者/有权限的账号直接推送该分支。
- 零构建纯静态站点：无打包器、无运行时依赖、无 npm 安装步骤；Node 仅用于测试/模拟/烟雾验证。

## 2. 模块目录清单与架构说明

```
index.html                      语义化 480px 移动端布局：顶栏（📻收件箱红点/🔊/⚙️）+ 像素营地场景 + 资源栏 + 5 Tab + 底部导航 + 模态框根
css/style.css                   WASTELAND-OS 暗色终端美学：CSS 变量 + 5 阶营地场景类 .camp-tier-1..5 + 响应式
js/config/resources.js          资源元数据/解锁阶段/补给档位标签/Phase 与 5 阶场景名
js/config/buildings.js          8 座建筑：指数费用 base*rate^lv、每级产出/耗能、Phase 阈值、手动加速常量
js/config/zones.js              6 区域 × 10 层：敌人 HP/ATK 成长、BOSS 倍率、掉落表、品质权重、战斗节拍
js/config/gear.js               5 品质/4 槽位/4 职业/词条生成权重/分解/强化公式/名称
js/config/tech.js               24 科技节点 / 4 分支（后勤 5 · 工业 5 · 战术 6 · 自动化 8）
js/config/events.js             12 个无线电电报（每条 3 选项：稳健/均衡/进取）+ 收件箱/协议常量
js/config/prestige.js           大迁徙 4 项里程碑 / 辐尘公式 / 10 个车队天赋
js/config/achievements.js       18 项永久成就（每项 +1% 全局产出）与图鉴
js/engine/state.js              状态创建/规范化容错(normalizeState)/可复现 RNG(mulberry32)/旧世界先驱礼包/日志
js/engine/economy.js            修正汇总 getMods / 补给档位 / 产销 / 建筑报价与购买 / 岗位 / 均衡 / 抢收
js/engine/combat.js             自动战斗状态机（回合制 1s/回合）/职业属性/治疗与仇恨/推进/受挫回退刷装备/每小时预估
js/engine/loot.js               装备生成/自动分解/一键穿戴最强/芯片强化/背包上限/图鉴
js/engine/events.js             电报计时投递（收件箱 5 条上限）/阅读选项结算/AI 协议自动抉择与兜底
js/engine/offline.js            simulateOffline：分段模拟营地+小队+自动分解+电报，返回结构化「📡 离线战报」
js/engine/save.js               localStorage 适配（注入式 storage）/每 5s 节流由 main 控制/Base64 导出导入/旧档迁移/内存存储
js/engine/game.js               tick 主循环 / 研究科技 / 成就 / 大迁徙 / 天赋
js/ui/scene.js                  5 阶像素营地场景 class 切换与像素小人数量同步
js/ui/audio.js                  Web Audio 零素材合成 BGM（C 大调 112BPM 田园循环，沿用 v2.1）+ 10 个操作音效
js/ui/format.js                 数字/速率/百分比/时长/装备词条文本格式化
js/ui/modals.js                 离线战报 / 无线电收件箱与电报阅读 / 设置与 Base64 存档 / 欢迎引导 / 确认框
js/ui/renderer.js               严格增量 DOM 渲染器（核心！）：所有卡片只建一次，每帧仅更新 textContent/class/disabled/style/width；列表（日志/背包/已装备）按签名局部追加或复用节点；操作全部容器事件委托
js/main.js                      启动：读档 → 离线补产结算 → 初始化 UI/模态框 → 250ms 主循环 → 5s 节流存盘 → visibilitychange/beforeunload/pagehide 存盘 → 原生 AndroidBridge.schedule 提醒钩子
tests/engine.test.mjs           47 项单元测试（node tests/engine.test.mjs）
tests/sim-longterm.mjs          8 切片 7 天长线无头模拟（node tests/sim-longterm.mjs）
tests/browser-smoke.mjs         无头 Chrome/Edge CDP 浏览器烟雾验证（node tests/browser-smoke.mjs）
docs/GDD-v3.md                  最终落地公式与数值表（Phase 2 QA / Phase 3 前端可直接查阅）
docs/verify/unit-test.txt       单元测试原始输出
docs/verify/sim-longterm.txt    长线模拟原始输出（4 张切片表 + 里程碑 + 断言）
docs/verify/browser-smoke.txt   浏览器烟雾验证原始输出
docs/smoke/*.png                390px 移动端截图（营地 / 小队 / 迁徙）
```

**关键架构点**
- `js/engine/*` 零 DOM 依赖、零第三方库，Node 可直接 `import`；在线 250ms tick 与离线 1s 步进调用同一套 `tick(state, dt)`，不存在两套规则。
- **零焦虑**：无人口死亡逻辑；补给不足只按 充足100% / 紧缺50% / 枯竭25% 降效并令小队休整 10s→20s。全队倒地仅休整回满，绝不删人。
- **增量渲染**：`renderer.js` 只在 `initRenderer()` 创建节点；每次 `render(state)` 仅做带缓存的属性写入；背包/日志按引用签名判断局部追加，不整表 `innerHTML=""`。烟雾测试用 `MutationObserver` 验证 1 秒内 6 个核心容器 `childList` 变动为 0。
- **离线统一**：`simulateOffline(state, elapsedSec)` 以 1s 步进调用同一 `tick`，通过 `addResource` 的 `state._offlineEff` 统一按 75%（可升 100%）缩放正收益；上限 8h，科技扩到 12/18/24h；返回战报对象给模态框。
- **存档**：key `wasteland_scavenger_v3_idle`；5 秒节流 + 切后台/关闭立即存；Base64 UTF-8 安全导出/导入；检测到旧 `wasteland_scavenger_v3`（v2.1）或 `wasteland_scavenger_v2` 自动迁移并一次性发放「旧世界先驱礼包」（食物+200/净水+200/废料+300/芯片+20/零件+15）。
- **调试句柄**：`window.__WASTELAND__ = { version, getState(), saveNow(), refresh(), storageKey }`，仅供 QA/烟雾读取观察。

## 3. 单元测试结果（47 / 47 通过）

命令：`node tests/engine.test.mjs` → 退出码 0；原始输出见 `docs/verify/unit-test.txt`。

覆盖清单（全部 ✅）：
1. 指数造价：8 建筑 `ceil(base*rate^lv)`；×1 / ×10 逐级求和一致；MAX 连买至余额不足下一级；资源不足不扣费；铁皮算盘 -6%/级；Phase 1→2→3→4 与场景阶 1→5；建筑/岗位产出说明由公式实时计算（升级/科技后数值变化）。
2. 零焦虑：补给档位 100/50/25%；食物归零 1 小时人口不减、资源非负、枯竭档位废料精确 = 4×0.045×0.25×3600=162；电力不足只降效；紧缺→枯竭平滑过渡。
3. 岗位：总数 ≤ 人口；自动均衡解锁后按瓶颈分配（农夫/取水员覆盖消耗、技术员≥1、余量拾荒）；手动抢收 10s 产量 + 20s 冷却、自动化后 ×1.5；科技 24 节点 4 分支、前置/资源校验；离线扩容 8→12→18→24h 与机制解锁。
4. 小队：槽位 1→2→3→4（科技 + T1 首通）；全自动遭遇击杀掉落；自动推进清层与 BOSS 后解锁下一区 + 首通 +1 幸存者；团灭绝不死亡、休整 10s / 缺补给 20s 后满血；连续受挫回退刷装备并记录 blocked；四职业协同（医官治疗/护卫吸伤/技师掉落）；每小时预估返回有限数值；手动切区/层受解锁约束。
5. 装备：4 槽位 5 品质词条范围与成长；反哺营地词条实装；白/绿自动分解、蓝装需科技、紫/金永保留、背包上限替换；分解公式；一键穿戴最强按职业权重；芯片强化 +1~+10、费用指数增长、上限与资源校验、强化工艺 +25%/-15%。
6. 无线电：12 条事件各 3 选项标签齐全且至少 1 个免费项；收件箱最多 5 条未读、满箱 30s 重试、不重复；选项扣费/效果/负资源钳制；临时 buff 随时间衰减；3 种 AI 协议标签选择与资源不足降级兜底；全事件×全协议自动结算不产生非有限数。
7. 离线：1h 战报字段完整、效率 75%、白绿自动分解仅保留蓝+；同种子 0.75 效率收益对比 1.0 效率约 0.6~0.82（因休整差异）且 100% 离线与在线一致；默认 8h 封顶、24h 截断 `capped=true`，三级扩容后 24h 不截断；沉睡协议 75%→87.5%→100%；0/NaN 秒安全；离线自动通关 BOSS 并保留稀有装备。
8. 大迁徙：4 项里程碑校验；辐尘公式（3 区+方舟1+16 科技 → 14；方舟 2 → 18）；重置资源/建筑/科技/小队/进度并保留成就/图鉴/历史辐尘/天赋；每点历史辐尘 +3% 全局；10 天赋费用/上限/效果（拾荒教条/先驱视野/沉睡协议/老兵血统/满载而归/幸运拾荒）；余烬火种与文明残卷（保留最近 3 项科技）。
9. 存档：旧 `wasteland_scavenger_v3` 自动迁移并仅发一次先驱礼包（旧 key 备份移除）；新 key 保存与读取一致；Base64 导出/导入往返一致、非法输入安全报错；损坏/NaN/Infinity/负数/缺失字段规范化修复；2 小时混合离线在线多轮循环零非有限数。

## 4. 长线无头数值模拟（8 切片 · 全部断言 19/19 通过）

命令：`node tests/sim-longterm.mjs`（seed=20261216，时间轴 7 天；普通玩家首日 12 次上线、之后每 8 小时一次=3 次/天；上线处理电报/均衡人力/研究科技/升级建筑/换装强化芯片；其余交给离线引擎）。完整原始输出见 `docs/verify/sim-longterm.txt`。

### 表 1 · 营地与小队概览

| 切片 | 时刻 | Phase | 场景阶 | 人口 | 建筑总级 | 科技 | 小队 | 通关区 | 击杀 | 废料累计 | 背包 | 辐尘(持/累) | 迁徙 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 10 分钟 | 10m | 1 | 1 | 4 | 3 | 0 | 1人 荒废便利店2层 | 0 | 53 | 108 | 0 | 0/0 | 0 |
| 1 小时 | 1.0h | 1 | 1 | 4 | 9 | 1 | 1人 荒废便利店3层 | 0 | 410 | 1273 | 1 | 0/0 | 0 |
| 4 小时 | 4.0h | 2 | 2 | 8 | 15 | 8 | 3人 静默中心医院3层 | 2 | 1317 | 8484 | 6 | 0/0 | 0 |
| 12 小时 | 12.0h | 3 | 4 | 10 | 35 | 12 | 3人 静默中心医院4层 | 2 | 1727 | 54.3k | 13 | 0/0 | 0 |
| 24 小时 | 1.00d | 4 | 5 | 10 | 72 | 19 | 3人 锈蚀工业区3层 | 3 | 2301 | 145.5k | 57 | 0/0 | 0 |
| 48 小时 | 2.00d | 2 | 2 | 7 | 19 | 10 | 3人 静默中心医院3层 | 2 | 3834 | 22.3k | 56 | 0/14 | 1 |
| 7 天 | 7.00d | 4 | 5 | 10 | 97 | 22 | 4人 辐射军事基地7层 | 4 | 3854 | 299.9k | 60 | 2/58 | 4 |
| 首次大迁徙后 24 小时 | 2.33d | 3 | 4 | 8 | 46 | 15 | 3人 锈蚀工业区3层 | 3 | 4125 | 79.9k | 60 | 0/14 | 1 |

### 表 2 · 资源存量与补给效率

| 切片 | 食物 | 净水 | 废料 | 电力 | 零件 | 数据 | 芯片 | 效率 |
|---|---|---|---|---|---|---|---|---|
| 10 分钟 | 98 | 3 | 34 | 0 | 0 | 0 | 5 | 100% |
| 1 小时 | 230 | 196 | 558 | 0 | 0 | 0 | 39 | 100% |
| 4 小时 | 1032 | 1928 | 2844 | 222 | 155 | 14 | 36 | 100% |
| 12 小时 | 11.1k | 2879 | 15.0k | 4598 | 1491 | 1066 | 40 | 100% |
| 24 小时 | 22.2k | 381 | 56 | 12.2k | 7618 | 18 | 7 | 100% |
| 48 小时 | 80 | 3547 | 35 | 4642 | 213 | 308 | 9 | 100% |
| 7 天 | 8031 | 47.6k | 8 | 329.4k | 54.5k | 17.5k | 4 | 100% |
| 首次大迁徙后 24 小时 | 126 | 11.2k | 55 | 28.1k | 90 | 826 | 13 | 100% |

### 表 3 · 建筑等级明细（菜棚/水站/拆解场/风电/零件厂/科研站/整备室/方舟）

| 切片 | 菜棚 | 水站 | 拆解场 | 风电 | 零件厂 | 科研站 | 整备室 | 方舟 |
|---|---|---|---|---|---|---|---|---|
| 10 分钟 | 2 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| 1 小时 | 3 | 3 | 3 | 0 | 0 | 0 | 0 | 0 |
| 4 小时 | 5 | 4 | 5 | 1 | 0 | 0 | 0 | 0 |
| 12 小时 | 8 | 4 | 9 | 9 | 3 | 1 | 1 | 0 |
| 24 小时 | 17 | 4 | 17 | 11 | 12 | 8 | 2 | 1 |
| 48 小时 | 3 | 5 | 5 | 6 | 0 | 0 | 0 | 0 |
| 7 天 | 6 | 7 | 37 | 14 | 12 | 12 | 4 | 5 |
| 首次大迁徙后 24 小时 | 11 | 6 | 6 | 9 | 12 | 2 | 0 | 0 |

### 表 4 · 小队战力 / 净废料每小时 / 下次迁徙辐尘

| 切片 | 槽位 | 战力 | ATK | HP | 职业 | 净废料/h | 下次辐尘 |
|---|---|---|---|---|---|---|---|
| 10 分钟 | 1 | 172 | 27 | 75 | ranger | 358 | 0 |
| 1 小时 | 1 | 201 | 27 | 132 | ranger | 1058 | 0 |
| 4 小时 | 3 | 567 | 66.7 | 508 | ranger,tank,medic | 2923 | 8 |
| 12 小时 | 3 | 1034 | 135.4 | 817 | ranger,tank,medic | 8194 | 9 |
| 24 小时 | 3 | 2204 | 298.5 | 1671 | ranger,tank,medic | 20.1k | 14 |
| 48 小时 | 3 | 1542 | 210.7 | 1207 | ranger,tank,medic | 8156 | 8 |
| 7 天 | 4 | 21537 | 3177.2 | 17088 | ranger,tank,medic,scavenger | 196.8k | 37 |
| 首次大迁徙后 24 小时 | 3 | 2060 | 287.4 | 1493 | ranger,tank,medic | 8140 | 10 |

### 里程碑时间线（关键）

- 解锁科技：温室自动耕种 40m · 自动推进 1.5h
- Phase 2 铁皮前哨 1.5h → Phase 3 地下掩体 6.0h → Phase 4 末日方舟/方舟奇观 Lv1 24.0h
- 小队：2 人 3.0h · 3 人（通关 T1）4.0h · 4 人（满编科技）160h（第二/三轮起提前）
- 区域：T1/T2 4.0h · T3 24.0h · T4 104h；T5/T6 为 7 天后仍可追求的目标
- 首次达成大迁徙条件 & 首次大迁徙：**32.0h（1.33d）**，落在要求 24~48h 区间
- 迁徙时间点：40h→（模拟输出）1.33d → 3.00d → 4.33d → 5.67d（共 4 次）；7 天切片：已迁徙 4 次，历史辐尘 58，22 项科技，4 人满编，正推进 T5 级区域，仍有天赋与 T6 可追求

### 断言结果（19/19 ✅）

切片完整 8/8；全程零 NaN/Infinity/负资源；Phase 2≤12h（1.5h）、Phase 3≤48h（6h）、Phase 4 首轮≤48h（24h）；首次大迁徙 24~48h（32h）；7 天仍持续推进（4 次迁徙/尘 58/科技 13）；8 切片均有击杀与正收益；24h≥3 人且全程满编 4 人；科技 24h≥10（19）7d≥12（13）；首次迁徙后 24h 明显强于首轮同期 24h；最终人口未减少。

> 平衡备注：模拟脚本默认 `SIM_HOURS=168`；`SIM_HOURS=48` 可快速验收首轮节奏；`SIM_VERBOSE=1` 输出每次上线快照（调试策略/数值用）。

## 5. 浏览器烟雾验证证据（31 / 31 通过）

命令：`node tests/browser-smoke.mjs`（内置 Node 静态 HTTP 服务 + 本机 Headless Chrome CDP；视口 390×844 移动端）。原始输出见 `docs/verify/browser-smoke.txt`，截图见 `docs/smoke/01-camp-mobile.png`、`02-squad-mobile.png`、`03-prestige-mobile.png`。

已验证项（全部 ✅）：
- 首屏零 JS 异常 / console.error / HTTP ≥400 / 404；390px 无横向溢出；初始场景 `camp-tier-1` / 「Phase 1 · 荒野篝火」；资源栏 9 格中仅显露 Phase1 四项（食物/净水/废料/幸存者）；4 岗位 / 8 建筑中 3 座可见；底部 5 Tab；天赋 10 项 / 成就 18 项。
- 营地操作：点击升级温室菜棚（45.1→9.1 废料，升 Lv1）；「抢收」立即获得 10s 产量并进入冷却；岗位 +/- 受人口上限约束（满员 + 禁用）；×1/×10/×1 切换同步按钮文案；首次欢迎弹窗可关闭。
- 5 个 Tab 切换（营地/小队/装备/科技/迁徙）单面板显隐；小队页 1 队员 / 6 区仅 1 区解锁 / 10 层按钮 / 4 职业切换生效（点医官→`medic`）；每小时收益预估 6 格渲染。
- 科技页：4 分支 24 卡，注入 1000 废料后点击「研究」→ `crop_rotation` 写入科技列表、按钮变为「已研究」禁用。
- 装备页：5 档自动分解开关（白锁定勾选禁用、蓝未解锁禁用、紫/金永久保留）；一键穿戴最强无异常。
- 无线电：设置 2 条未读 → 顶栏 📻 红点显示「2」→ 打开收件箱列出 2 卡 → 点击阅读弹出「🚚 流浪商队」3 个选项 → 选择第一个可负担项后结算移出收件箱（剩 1/2），关闭弹窗。
- 存档：`localStorage['wasteland_scavenger_v3_idle']` 写入 2119 bytes JSON；设置弹窗生成 Base64 导出码（2932 chars）并成功导入还原；点击关闭后恢复。
- 刷新读档：刷新后温室菜棚 Lv1、已研究 `crop_rotation` 保留；通过 `Page.addScriptToEvaluateOnNewDocument` 将存档 `lastTick` 改为 1 小时前后刷新：完整走「读档 → 离线补产 3600s → 弹出 📡 离线战报（效率 75%）」，点击战报主按钮收下物资关闭，资源/击杀增加，全程无报错。

## 6. 留给 Phase 2（苦力2 QA）的注意事项

1. **启动方式**：仓库根目录执行 `python -m http.server 8080` 后访问 `http://127.0.0.1:8080/index.html`（ES Modules 需 http 协议，file:// 不可用）。
2. **QA 命令**：`node tests/engine.test.mjs`（47 项）、`node tests/sim-longterm.mjs`（19 项断言 + 8 切片）、`node tests/browser-smoke.mjs`（需本机 Chrome/Edge；可用 `CHROME_PATH` 指定）。
3. **重点回归方向**：
   - 手机 375~430px 真机点击不吞、无横向滚动、双指缩放禁用；iOS Safari 100vh 与安全区；音频首次交互解锁。
   - 离线结算边界：`elapsed` 60s 阈值、8h 封顶、离线扩容三级、沉睡协议 100%、离线期间自动分解蓝/紫/金规则。
   - 事件：收件箱满 5 条不新增、视频/后台冻结后 `dt>60s` 走离线引擎并弹战报；`radio_ai` 三种协议下的自动结算与资源不足降级。
   - 迁徙：达成 4 项里程碑→二次确认→重置项/保留项（成就/图鉴/辐尘/天赋）；「文明残卷」保留最近 3 科技；「余烬火种」开局建筑；「先驱视野」开局自动化。
   - 旧档迁移：在 devtools 写入 `wasteland_scavenger_v3`（旧 v2.1 JSON）后刷新 → 新档 + 先驱礼包 + 旧 key 移入 `_backup`。
   - 导出/导入：Base64 含中文/长进度、非法字符串报错不崩。
4. **已知设计偏好（不是 Bug）**：
   - 首轮首日 4h 左右连续通关 T1/T2（因自动推进一旦战力够会快速打完整区 1~10 层）；T3 要 24h，T4 要 104h，T5/T6 留给 7 天后与多周目。
   - 自动推进中团灭会回退 1 层并记录 `progress.blocked`，直到战力提升 8% 再自动挑战；离线不会无限灭团。
   - 新档开局资源足够直接购买温室菜棚（废料 45 ≥ 36），若资源不足按钮禁用并显示「升级 ×1 ✕」。
   - 数值模拟 Bloom：首轮 32h 达成迁徙为当前平衡目标；如需调慢/调快，集中改 `js/config/buildings.js`（costBase/costRate/输出）、`tech.js`（cost）、`zones.js`（baseHp/baseAtk）与 `prestige.js`（PRESTIGE_REQ）。

## 7. 留给 Phase 3（前端干活）的注意事项

1. **不要破坏增量渲染约定**：`js/ui/renderer.js` 全部卡片/列表仅在 `initRenderer()` 构建，`render(state)` 每 250ms 只改属性；请保持事件委托（`button[data-action]` / `data-bld-buy` / `data-bld-boost` / `data-job` / `data-cls` / `data-zone` / `data-floor` / `data-tech-id` / `data-inv-act` / `data-talent-id`）或整体重写时保留相同的稳定容器 id。禁止在 tick 中 `innerHTML=""` 全量重建。
2. **视觉资产入口**：
   - 主题变量集中在 `css/style.css` 顶部 `:root`。
   - 5 阶像素营地场景由 `.scene.camp-tier-1..5` 控制（`js/ui/scene.js` 设置 class 与 `#scene-phase/#scene-tier` 文本）；可替换场景为 `<canvas>`/WebGL/SVG，但保持 `.camp-tier-N` 状态类语义与 5 阶映射（`js/config/resources.js: CAMP_TIERS`）。
   - 可继续扩展底部 Tab 内动效、卡片层级、微交互；请保留移动优先 480px、底部固定 Tab 与 safe-area 处理。
3. **数据契约**：渲染所需一切来自 `window` 之外不可用——请通过 `js/engine/*` 只读函数读取：`getRates/getMods/getMods`、`getBuildingDisplayOutput`、`getJobDisplayOutput`、`getMemberStats/getSquadStats/estimateSquadHourly`、`getTechTreeState`、`getTalentStateList`、`checkPrestige/calcDustGain`。建筑/岗位产出说明必须保持公式驱动，不要写死数字。
4. **音效**：`js/ui/audio.js` 为零素材 Web Audio 合成 BGM + 10 个 sfx；若换音频引擎请保留 `initAudio/sfx/setSoundEnabled/suspendAudio/resumeAudio` 接口与 `state.settings.sound` 开关。
5. **截图证据**：`docs/smoke/` 下三张 390px 截图（营地/小队/迁徙）可作为改版前基准；烟雾脚本 `tests/browser-smoke.mjs` 可在改版后复跑回归（31 项断言含增量 DOM / 离线弹窗 / 事件 / 存读档）。
6. **部署**：纯静态文件（`index.html`、`css/`、`js/`），无构建产物；上传到云服务器静态目录即可。`docs/` 与 `tests/` 不必随站点发布，但保留在仓库供 QA/回归使用。
7. **已预留但未做的增强**（可按需纳入后续）：场景 5 阶更精细的像素美术/粒子；事件历史回放 UI；装备对比弹窗；迁移动画；多语言。

## 8. 验证原始输出索引

- `docs/verify/unit-test.txt` — 47/47 通过
- `docs/verify/sim-longterm.txt` — 4 张切片表 + 里程碑 + 19/19 断言通过
- `docs/verify/browser-smoke.txt` — 31/31 通过（Chrome headless CDP，390×844）
- `docs/smoke/01-camp-mobile.png`, `02-squad-mobile.png`, `03-prestige-mobile.png`
