# The Backrooms（Android）

第一人称沉浸式恐怖 · 生存探索 · 层级解谜。

- 设计方案：[GAME-DESIGN.md](GAME-DESIGN.md)
- 现状与路线图：[ROADMAP.md](ROADMAP.md)
- 功能清单：[FEATURES.md](FEATURES.md)
- 素材来源与许可：[CREDITS.md](CREDITS.md)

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
| Android APK | `android/` | 通过 Capacitor 和 Gradle 构建 |
| 存档 / 层级切换 | — | 未开始 |

## 形态

**只做 APK，不做网页版。** 打开即横屏全屏（`sensorLandscape` + 沉浸式，隐藏状态栏和导航栏），游戏期间屏幕常亮。

网页产物（`dist/`）只是 Capacitor 打包的中间物，不再部署到 GitHub Pages。

## 本地开发

在项目根目录使用 Node.js 24。

```bash
npm ci
npm run dev          # 手机浏览器打开 http://<电脑局域网IP>:5173
npm run test         # 32 项单元测试
npm run typecheck
npm run build        # 产出 dist/
npm run preview      # 通过 HTTP 预览 dist/
```

用终端给出的 HTTP 地址打开游戏。安卓浏览器和 WebView 需要支持 WebGL 2。

用地址栏参数 `?seed=123456&w=44&h=58` 换地图。宽、高各支持 16 至 80 格，超出范围或格式错误时使用默认值。

## 构建 Android Debug APK

准备 JDK 21、Android SDK Platform 37.0 和 Build Tools 36.0.0。

```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`

## 屏幕方向与全屏

- `AndroidManifest.xml`：`android:screenOrientation="sensorLandscape"`，允许左右翻转，不允许竖屏
- `MainActivity.java`：沉浸式全屏（隐藏状态栏/导航栏，边缘上滑临时呼出）、`FLAG_KEEP_SCREEN_ON`
- 横屏下垂直 FOV 收到 60°，避免超宽比例鱼眼；HUD 贴顶部安全区

```bash
```

Windows 使用 `gradlew.bat assembleDebug`，APK 位于 `android/app/build/outputs/apk/debug/app-debug.apk`。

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
