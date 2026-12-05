# 开发路线图 · 对照现状

> 目标见 GAME-DESIGN.md。这份文件只讲**现在有什么、还差什么、下一步做什么**。

---

## 一、现状盘点（代码里真的能跑的）

| 系统 | 状态 | 位置 |
|---|---|---|
| 第一人称移动 | ✅ 分层摇杆（走/快走/跑）、碰撞、滑墙 | `src/logic/player.ts` |
| 体力 | ✅ 跑耗、快走微耗、走/站恢复、耗尽降档 | 同上 |
| 自由视角 | ✅ 偏航 + 俯仰（±69°） | `src/input/touch.ts` |
| 程序化地图 | ✅ 房间 + 走廊网格、A\* 寻路 | `src/logic/maze.ts` |
| 实体 AI | ✅ 巡逻 / 调查 / 追逐 / 抓取 + 视觉记忆 | `src/logic/entity.ts` |
| 实体建模 | ✅ Bacteria 人形（大头、长臂、驼背、三指） | `src/render/bacteria.ts` |
| 材质 | ✅ GPU 烘焙 albedo/normal/roughness + IndexedDB 缓存 | `src/render/bakeTextures.ts` |
| 后处理 | ✅ 噪点、暗角、色散、灯闪 | `src/render/post.ts` |
| 音频 | ✅ 环境嗡鸣、脚步、心跳、金属声（实时合成）+ UI 音效 | `src/audio/` |
| 主菜单 | ✅ 3D 走廊背景 + 手持漂移 + 音乐 | `src/render/menuScene.ts` |
| HUD | ✅ 顶栏 / 左侧功能栏 / 任务面板 / 物品栏 / 动作键 | `index.html` |
| 档案 | ⚠️ 只有 Bacteria 一页静态图鉴 | `index.html` |
| 死亡演出 | ✅ 1.4 秒被抓镜头 + 红闪 + 重击音 | `src/main.ts` |
| 进场 | ✅ LEVEL 0 卡片 | `src/main.ts` |

---

## 二、差距表

### P0 · 让 Level 0 成为「能通关的关卡」（Batch 8 已完成）

| 项 | 状态 |
|---|---|
| 交互系统（距离 / 视线 / 朝向 / 冷却） | ✅ `src/logic/interact.ts` |
| 任务系统（数据驱动 / 前置 / 进度 / 事件） | ✅ `src/logic/quest.ts` |
| 背包（堆叠 / 拾取 / 丢弃 / 切换 / 容量） | ✅ `src/logic/inventory.ts` |
| 关卡物件与连通性校验 | ✅ `src/logic/level.ts` |
| 物件 3D 表现与状态 | ✅ `src/render/props.ts` |
| 手电电量与电池补充 | ✅ |
| 调试模式（FPS / 烘焙 / 贴图 / 实体距离） | ✅ 设置里开关 |

### P1 · 让它像完整的游戏

5. 理智值（黑暗 / 实体威胁累积 → 视觉扭曲、幻听）
6. 生命值 + 医疗用品
7. 层级切换（Level 0 → Level 1）与存档
8. 空间音频（脚步混响按空间变化）
9. 更多档案条目（层级资料、幸存者留言）

### P2 · 让它有重复可玩性

10. 随机恐怖事件（灯闪、人影、广播、空间错位）
11. 物资随机刷新
12. 多结局与隐藏剧情

### P3 · 远期

13. 多人联机

---

## 三、Batch 8（已完成）：交互 + 任务 + 背包

**目标：进入 Level 0 后，真的能一路做到「恢复供电 → 找到出口离开」。**

> 实现状态：交互 / 任务 / 背包 / 道具 / 关卡物件 / 连通性校验 / 调试模式 ✅
> 待补：拾取音效细节（P1）、柜门/电闸动画（P1）、Level 1 切换（Batch 10）

### 8.1 交互系统

- `src/logic/interact.ts`：可交互物接口
  ```ts
  interface Interactable {
    id: string;
    x: number; z: number;
    radius: number;
    label: string;        // 交互键显示的提示
    onInteract(): void;
  }
  ```
- 每帧找玩家 2.2 米内最近的可交互物，把 `label` 显示在交互键上（如「开启配电箱」）
- 交互键触发 `onInteract()`

### 8.2 道具与背包

- `src/logic/inventory.ts`：道具表 + 容量（5 格）
  - 手电（有电量，开灯每秒 -0.6%）
  - 电池（使用后手电 +50%）
  - 钥匙（开特定的门）
  - 门禁卡（Level 1 用，先占位）
  - 杏仁水（恢复理智，P1 接）
- 热键栏格子与真实道具绑定，选中格高亮

### 8.3 任务系统

- `src/logic/quest.ts`：任务定义 + 状态
  ```ts
  { id, title, steps: [{ text, done }], progress }
  ```
- Level 0 的主线：
  1. 寻找并开启配电箱（0/2）
  2. 恢复区域供电
  3. 找到出口并离开
- 任务事件总线：`quest.emit('breaker', 1)` → 面板实时更新

### 8.4 Level 0 关卡物件

- 2 个配电箱（贴墙，交互 1.2 秒后亮灯）
- 1 个总闸（两个配电箱都开才能拉）
- 1 扇出口门（供电恢复后才能开）
- 3 个储物柜（随机出电池 / 档案）
- 2 份档案（解锁图鉴条目）

### 8.5 验收标准

1. 走到配电箱前，交互键显示「开启配电箱」
2. 开两个配电箱 → 任务面板第一条打勾、进度 1/3
3. 拉总闸 → 场景灯全亮、第二条打勾
4. 走到出口门 → 交互 → 切到 Level 1 占位页（或显示「门在另一侧」）
5. 手电电量会掉；捡电池能补
6. 被抓时任务进度保留在结算页

---

## 四、后续批次（草案）

| 批次 | 内容 |
|---|---|
| Batch 9 | 理智值、生命值、医疗用品、低理智视觉扭曲 |
| Batch 10 | Level 1 场景、层级切换、存档 |
| Batch 11 | 空间音频、更多档案、图鉴展开 |
| Batch 12 | 随机恐怖事件、物资随机、二周目变化 |
| Batch 13 | Smiler、Hound 两种新实体 + 躲藏机制 |

---

## 四点六、Batch 9.2 · UI 公共交互系统修复

### 根本原因（一个，影响全部按钮）

`closeSettingsInGame()` 的第一行是：

```ts
if (!inGameSettings) return;
```

而 `inGameSettings` 只在**游戏内**打开设置时才为 true。
在主菜单点「设置」时它是 false —— 于是：

- 右上角 ✕ → 调用 `closeSettingsInGame()` → 立刻 return
- 底部「完成」→ `persistSettings()` → 同一个函数 → 立刻 return
- 底部「恢复默认」→ 同上
- 「保存设置」→ 同上

**三个按钮全部表现为「点了完全没反应」，但事件其实都触发了。**
这不是单个按钮的 bug，是一个函数的早退条件写错。

### 第二个根因：没有统一的界面出口

每个界面各自 `classList.add('hidden')`，没有统一的「关闭当前层」：

- `#saves` 的「返回」走 `data-action="back"`，只恢复 `#menu`，没隐藏 `#saves`
- `showScreen()` 的清理列表里**没有 `layoutEditor`**，编辑器一旦打开就盖住一切

### 修复

1. 新增界面状态机：`showScreen(name)` 唯一入口，`closeOverlay()` 唯一出口
2. `closeSettings()` 去掉早退，分「游戏内 / 主菜单」两条路径，都必然关闭面板
3. `ALL_SCREENS` 覆盖全部 7 个覆盖层，包含 `layoutEditor`
4. 所有 ✕ / 完成 / 返回 / 取消 / 确认 都改走 `closeOverlay()`
5. 每个关闭按钮显式 `preventDefault + stopPropagation`，避免被 canvas 的手势吃掉

### 本批新增

| 功能 | 状态 |
|---|---|
| HUD 三模式（完整 / 折叠 / 沉浸） | 已实现，记忆上次选择 |
| 折叠模式功能菜单 | 已实现 |
| 自动存档右上角提示 | 已实现 |
| 拾取 / 任务完成通知 | 已实现 |
| 错误日志（localStorage，最近 50 条） | 已实现，开发者面板可查、可清空 |
| 全局未捕获异常钩子 | 已实现 |

## 四点半、Batch 9 修复验收表

| 验收项 | 状态 | 依据 |
|---|---|---|
| 返回主菜单后玩家立即停止 | 已实现，待真机 | `stop()` 里 `session.abort()` + `cancelAnimationFrame` + `input.dispose()` |
| 返回主菜单后实体与音效停止 | 已实现，待真机 | `audio.dispose()`、`ambient.stopWind()`、`world.dispose()` |
| 重进游戏不重复注册监听器 | 已实现，单测覆盖 | 所有会话监听器挂在同一个 `AbortController.signal` |
| 点击开始游戏进入档案中心 | 已实现，单测覆盖 | `action === 'start'` → `openSavesScreen()` |
| 创建 / 编辑 / 删除存档 | 已实现，单测 7 项 | `src/logic/save.ts` + `save.test.ts` |
| 存档跨重启保留 | 已实现，单测覆盖 | localStorage 持久化 |
| 读档恢复任务与背包 | 已实现，待真机 | `begin(slot)` 里恢复 player/inventory/torch/quest |
| 地图选择（LOCKED 不可点） | 已实现，单测覆盖 | `src/logic/levels.ts`，只有 level-0 是 open |
| 冷启动全屏 | 已实现，待真机 | `FLAG_FULLSCREEN` 在 `super.onCreate` 前设置 + `shortEdges` |
| 设置界面能关闭且不留遮罩 | 已实现 | `quitToMenu()` 统一清理四个遮罩 |
| 层级提示 1~2 秒 | 已实现 | 1500ms |
| 调试信息默认隐藏 | 已实现 | 版本号、meta、FPS、烘焙数据默认 `hidden` |
| 连续进出 10 次无异常 | **未验证** | 需要真机脚本，当前环境无法执行 |

### 尚未实现
- 背景自动暂停（切后台暂停实体）——代码里有 `visibilitychange`，但只做了音频唤醒，没做暂停
- 检查点、难度选择、自定义 HUD
- Level 1 及之后的层级

## 五、约束（一直有效）

1. **不上图片素材**：贴图一律 GPU 烘焙 + 缓存。
2. **不在每帧算噪声**：所有程序化细节烘焙一次。
3. **帧率底线 55fps**（中档），掉下来先砍阴影再砍灯。
4. **每批一个 APK**，Actions 绿了才算交付。
5. **每批一个 commit**。
6. 实体以逃生为核心，不做战斗。
