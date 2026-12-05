# 后室 · Backrooms（安卓手机版）

第一人称恐怖探索游戏。TypeScript + three.js + Vite，最终用 Capacitor 打 APK。

## 当前进度

| 模块 | 文件 | 状态 |
|---|---|---|
| 走廊/房间地图生成 + A* 寻路 | `src/logic/maze.ts` | ✅ 9 项测试通过 |
| 第一人称移动 + 圆-格子碰撞 | `src/logic/player.ts` | ✅ 14 项测试通过 |
| 程序化贴图（墙纸/地毯/吸音板） | `src/render/textures.ts` | ✅ 首版 |
| 场景渲染（实例化墙体 + 四盏动态灯 + 雾 + 暗影实体） | `src/render/world.ts` | ✅ 首版 |
| 后处理（胶片噪点 / 暗角 / 色差 / 灯闪 / 脏点） | `src/render/post.ts` | ✅ 首版 |
| 实体 AI（视线 + 听觉 + 巡逻/调查/追逐/抓取） | `src/logic/entity.ts` | ✅ 9 项测试通过 |
| 音效（灯管嗡鸣 / 脚步 / 心跳 / 远处金属） | `src/audio/rig.ts` | ✅ 首版 |
| 触屏操作（左摇杆 + 右转头） | `src/input/touch.ts` | ✅ 首版 |
| 存档 / 层级切换 / APK | — | ⬜ 未开始 |

## 本地开发

```bash
npm install
npm run dev          # 手机浏览器打开 http://<电脑局域网IP>:5173
npm run test         # 23 项单元测试
npm run typecheck
npm run build        # 产出 dist/
```

地址栏参数：`?seed=123456&w=44&h=58` 换地图。

## 它会来找你

地图里有一个暗影实体：**看见你**（16 米内、中间没墙）会加速追；**听见你**（22 米内跑动）会过来查看；你站着不动、它就走远。追到 1 米内就结束。

压力越大人形越近，画面噪点更重、灯更暗、心跳更快。

## 操作

- **左半屏按住拖动**：移动（推到底自动跑）
- **右半屏拖动**：转头
- 桌面调试：`WASD` / 方向键移动，`Shift` 冲刺

## 设计约定

1. **逻辑与渲染分离**：`src/logic/` 里的代码不 import three、不碰 DOM，全部可在 node 里跑 vitest。
2. **零外部素材**：贴图用 Canvas 画，音效用 WebAudio 合成，仓库里不放 png/mp3。
3. **手机优先**：像素比上限 1.5、不用实时阴影、墙体和地板走 InstancedMesh，目标 60fps。

## 目录

```
src/logic/    纯逻辑：地图、碰撞、寻路（可单测）
src/render/   three.js 渲染：贴图、场景
src/input/    触屏与键盘输入
src/main.ts   启动与主循环
```
