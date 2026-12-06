# 代码全貌 · 2.0.65

统计于 2026-12-06 · commit `4a03c2d`

---

## 总量

| 类别 | 文件 | 行数 |
|---|---|---|
| 源码（不含测试） | 44 | **11,815** |
| 单元测试 | 19 | 2,016 |
| 浏览器回归脚本 | 8 | 1,323 |
| 样式 | 1 | 1,318 |
| HTML | 1 | 464 |

---

## 顶层

| 文件 | 行数 | 职责 |
|---|---|---|
| `src/main.ts` | 3,238 | **总装**。所有系统在这里接线：循环、交互注册、任务推进、结算、设置、开发者面板、上帝模式 |
| `src/config.ts` | 135 | 所有可调参数的唯一来源：operations / encounter / entity / steam / post / **三档难度** |

---

## `src/logic/` · 3,106 行 · 纯逻辑，不碰 three 和 DOM

| 文件 | 行 | 导出 | 职责 |
|---|---|---|---|
| `maze.ts` | 413 | 10 | 按行存储的网格（0 墙 / 1 可走）、迷宫生成、A* 寻路 |
| `entity.ts` | 478 | 12 | 实体 AI 五状态机、感知（视觉 + 听觉）、抓取判定、难度倍率 |
| `level.ts` | 478 | 12 | 关卡物件摆放、墙面锚点、连通性校验、任务物件诊断 |
| `player.ts` | 365 | 15 | 移动与碰撞（圆 vs 网格）、体力、步态、**上帝模式飞行** |
| `save.ts` | 207 | 13 | localStorage 存档、损坏检测 |
| `quest.ts` | 167 | 7 | 数据驱动任务系统 |
| `hiding.ts` | 160 | 11 | 凹室躲藏：入口位、内部位、朝向、视线 |
| `inventory.ts` | 144 | 17 | 背包与道具，容量有限，支持堆叠 |
| `interact.ts` | 142 | 3 | 交互：距离 + 视线 + 朝向锥 + 冷却 |
| `hearing.ts` | 131 | 8 | 听觉：穿墙衰减 + 定位误差 |
| `levels.ts` | 101 | 6 | 六张地图定义（3 张开放 / 3 张锁定） |
| `encounter.ts` | 99 | 6 | 60 秒出生保护、刷新点选择、死亡换点 |
| `log.ts` | 86 | 6 | 错误日志 |
| `nightmare.ts` | 63 | 1 | 梦魇遭遇：暗处选点、5 秒时限、照亮消失 |
| `operations.ts` | 46 | 11 | 任务链常量、7 种死因的中英标签 |
| `sanity.ts` | 26 | 5 | 理智消耗与恢复 |

**关键约束**：这一层是 node 里直接跑单测的，**一旦 import three 或操作 DOM，131 项测试就跑不起来**。

---

## `src/render/` · 3,196 行 · three.js

| 文件 | 行 | 职责 |
|---|---|---|
| `world.ts` | 985 | **场景总装**：网格、灯光、实体、道具、相机、渲染循环 |
| `bakeTextures.ts` | 452 | 材质来源优先级：打包 WebP → IndexedDB → GPU 烘焙兜底 |
| `props.ts` | 363 | 关卡物件 3D 表现（配电箱 / 总闸 / 柜子 / 车 / 出口） |
| `bacteria.ts` | 267 | 程序化备用实体（GLB 加载失败时用） |
| `post.ts` | 193 | 后处理：调色、暗角、**红绿色差**、VHS、径向模糊 |
| `lobbyLighting.ts` | 166 | 灯光烘焙、接触阴影、灯闪种子 |
| `tendril.ts` | 165 | GLB 实体加载、步态、抓取动作 |
| `menuScene.ts` | 159 | 主菜单背景 |
| `textures.ts` | 150 | 程序化贴图（Canvas 现画） |
| `deathTape.ts` | 90 | 死亡录像带：采样、回放、释放 |
| `sanityOverlay.ts` | 77 | 低理智笑脸叠层 |
| `quality.ts` | 40 | 三档画质、阴影档位、分辨率计算 |
| `doorway.ts` | 38 | 门洞几何 |
| `device.ts` | 19 | GPU 能力探测 |
| `grab.ts` | 15 | 抓取演出的姿态曲线 |
| `postResolution.ts` | 13 | 后处理分辨率写入（修过 TypedArray.set 的坑） |
| `smilerArt.ts` | 4 | 笑脸参考图的裁剪区 |

---

## `src/audio/` · 1,774 行

| 文件 | 行 | 职责 |
|---|---|---|
| `rig.ts` | 634 | 环境层 + 交互音效合成（14 种 cue） |
| `danger.ts` | 358 | 空间嘶吼、追逐底噪、实体喘息、玩家呼吸 |
| `music.ts` | 275 | BGM：原生 loop + 双实例交叉淡化两条路径 |
| `samples.ts` | 159 | 真实录音采样层（恐怖音效库 vol.1） |
| `samples.ts` | 159 | 门、风、低吼等采样 |
| `footsteps.ts` | 139 | 脚步短采样队列 |
| `events.ts` | 127 | 理智嗡鸣、追逐压力、处决 |
| `sfx.ts` | 82 | UI 音效（Kenney，CC0） |

---

## `src/input/` · 410 行

| 文件 | 行 | 职责 |
|---|---|---|
| `touch.ts` | 276 | 摇杆、视角拖动、键盘 |
| `layout.ts` | 134 | 按键布局存取、越界与重叠检测、默认位置 |

---

## 单元测试 · 19 文件 / 2,016 行 / 131 项

| 覆盖对象 | 文件 | 行 |
|---|---|---|
| 玩家移动与体力 | `player.test.ts` | 297 |
| 实体 AI | `entity.test.ts` | 261 |
| 关卡生成 | `level.test.ts` | 228 |
| 存档 | `save.test.ts` | 118 |
| 躲藏 | `hiding.test.ts` | 98 |
| 遭遇刷新 | `encounter.test.ts` | 94 |
| 任务链常量 | `operations.test.ts` | 56 |
| 地图抽样 400 种子 | `audit-sampling.test.ts` | — |
| 三张图可达性 | `maps.test.ts` | — |
| 其他 | 声音、后处理、布局、道具、画质、GLB、抓取、梦魇、理智 | — |

---

## 浏览器回归 · 8 脚本 / 1,323 行

| 脚本 | 行 | 本机能否跑 |
|---|---|---|
| `ui-only.mjs` | 110 | ✅ **能**（纯 DOM） |
| `hud-smoke.mjs` | 324 | ❌ 需要 WebGL2 |
| `chase-smoke.mjs` | 284 | ❌ |
| `movement-smoke.mjs` | 169 | ❌ |
| `operations-smoke.mjs` | 181 | ❌ |
| `maps-smoke.mjs` | 92 | ❌ |
| `webgl-post-smoke.mjs` | 86 | ❌（会输出 SKIP） |

---

## Level 2 相关代码（你说最吓人的那关）

想改的话，这些是入口：

| 关注点 | 位置 |
|---|---|
| 蒸汽伤害与周期 | `config.ts` → `operations.steamDamagePerSecond` / `steamCycleSeconds` |
| 45 秒逃生倒计时 | `config.ts` → `DIFFICULTIES[*].escapeSeconds` |
| 阀门交互 | `main.ts` → `operateFeature` 的 `valve` / `isolation` 分支 |
| 管道敲击引怪 | 同上 `pipe` 分支 |
| 怪物配置 | `config.ts` → `entity.*` 与 `entity.hound` |
| 关卡灯光色调 | `render/world.ts` → `theme` 里 `style === 'service'` 的部分 |

---

## 一句话总结结构

```
main.ts（总装）
  ├─ logic/     数据与规则，无渲染依赖，单测覆盖
  ├─ render/    three.js，读 logic 的状态画出来
  ├─ audio/     WebAudio，读 logic 的事件发声
  └─ input/     触屏与键盘，写回 logic 的输入结构
```

**改玩法去 `logic/`，改画面去 `render/`，改手感参数去 `config.ts`。**
