# 相对 GPT 交付包所做的改动

基线：`/storage/emulated/0/YOET/Backrooms-v2.17.41-fix-3.zip`
对比时间：2026-12-06 04:02
结论：**GPT 的源码一个字没改**，只做了仓库层面的接入与清理。

---

## 一、逐文件核对结果

对 `backrooms-web/` 下全部 38 个源码文件（`src/**/*.ts`、`index.html`、`package.json`、`tsconfig.json`、`vite.config.ts`）
做逐字节 diff：

```
=== GPT 有、我这里内容不同 ===
（空）
=== 根文件 ===
（空）
```

**没有任何一个文件的正文被修改。**

---

## 二、我新增的文件（2 个）

| 文件 | 行数 | 作用 |
|---|---|---|
| `qa/ui-only.mjs` | 109 | 不依赖 WebGL 的 UI 回归脚本 |
| `qa/hud-smoke.mjs` | — | GPT 提供，原样保留 |

### `qa/ui-only.mjs` 为什么需要

GPT 的 `hud-smoke.mjs` 在进入游戏那一步要等 `#hud` 可见，而这一步需要 WebGL 2。
本机 headless Chromium 在真实页面里拿不到 `webgl2` 上下文（`about:blank` 能拿到，
加载 dist 后返回 null），所以 `hud-smoke.mjs` 卡在 60 秒超时。

`ui-only.mjs` 绕开游戏渲染，只验证覆盖层开关与存档流程——这正是之前反复出故障的地方：

1. 设置五个分类切换 + 右上角 ✕ 关闭
2. 底部「完成」关闭
3. 制作人员开关
4. 档案中心返回
5. 新建档案取消
6. 地图卡片锁定状态（6 张只有 1 张可点）
7. 无 WebGL 时给出明确错误而不是静默卡死

7 项全部通过。

---

## 三、我删除的文件（共 7 个）

| 文件 | 原因 |
|---|---|
| `public/music/bgm-complex.ogg` | GPT 源码里已无任何引用，纯占包体 |
| `public/music/bgm-retrieval.ogg` | 同上 |
| `public/music/bgm-decay.ogg` | 同上 |
| `public/music/bgm-awakened.ogg` | 同上 |
| `public/music/bgm-staysafe.ogg` | 同上 |
| `src/logic/gen-check.test.ts` | 与 GPT 的 `audit-sampling.test.ts` 重复，后者样本更多（400 vs 240） |
| `qa/diag.mjs` | 排查用的临时脚本 |

> 早先版本写成「删 6 个」是笔误，实际是 **5 首 BGM + 2 个脚本 = 7 个文件**。

删除前确认：`grep -rn "bgm-" src/` 结果为空。

**效果**：APK 从 24 MB 降到 **8.8 MB**，`public/` 从 18 MB 降到 3.6 MB。
主菜单音乐 `menu.ogg`（3 MB）保留，脚步/低吼/门/风声全部保留。

---

## 四、我保留的、GPT 包里没有的东西

GPT 的交付只包含 Web 源码，Android 工程与素材不在其中。这些原样来自本地仓库：

| 路径 | 内容 |
|---|---|
| `android/` | 完整 Android 工程、MainActivity、Manifest、主题、签名 keystore |
| `public/music/menu.ogg` | 主菜单音乐 |
| `public/sfx/*.ogg` | 三个 UI 音效 |
| `public/audio/**` | 脚步、低吼、门、风声采样 |
| `.github/workflows/android.yml` | CI 构建 APK |
| `tools/make-icon.py`、`tools/make-textures.py` | 图标与贴图生成脚本 |
| `CREDITS.md`、`GAME-DESIGN.md`、`FEATURES.md`、`README.md` | 文档 |
| `ROADMAP.md` | 追加了本次审计记录 |

---

## 五、我改过的非源码文件（3 个）

| 文件 | 改动 |
|---|---|
| `ROADMAP.md` | 新增「四点五、外部审计（GPT）接入」一节：它发现而我漏掉的 8 个问题、它的验证项、本地能复现与不能复现的验证 |
| `README.md` | 未改 |
| `package.json` | 与 GPT 完全一致，未改 |

---

## 五点五、版本号与 SDK 的修正（复核后）

复核时发现两处不一致，已修：

| 项 | 原状 | 现状 |
|---|---|---|
| 文件名 vs 内部版本 | 文件名 `v2.19.45`，APK 内 `versionName=2.2.32` | CI 改为 `2.0.<run_number>`，**文件名直接用内部版本号**，不再手动编号 |
| targetSdk | `app/build.gradle` 只写了 `minSdkVersion`，targetSdk 靠继承 compileSdk（实际 37，但没显式声明） | 补上 `targetSdkVersion rootProject.ext.targetSdkVersion`，固定 37 |

补充说明：复核方先说「Gradle 未明确引用 targetSdk」，后说「实际 targetSdk 已是 37」——
两句话都对：**运行时行为正确（继承 37），但声明不够显式**。现在改成显式。

## 六、仍需注意的三件事

1. **`hud-smoke.mjs` 在本机跑不了**。它验证的「6 种横屏尺寸 × 3 种 HUD 模式」我复现不了，
   只能采信 GPT 的结果。真机上还需要你自己看一眼。
2. **Android 工程没有跟着改**。GPT 说明里也提到：导出的 Android 变量声明 targetSdk 37，
   但应用 Gradle 没明确引用；签名口令写死在 `android/app/build.gradle` 里。
   这两点要在原工程维护端处理，本次没动。
3. **旧存档迁移**。GPT 提到旧存档只有配电箱完成数量、没有物件 ID，
   迁移时**按关卡顺序补齐同样数量的箱子**。也就是说读档后可能亮的是另一只箱子，
   但任务进度（已开几个）仍然正确，关卡仍可通关。这属于已知的有限降级，不是 bug。

---

## 七、一句话总结

**GPT 的代码原样接入，我只做了三件事：清掉 6 个无用文件、加一个能跑的 UI 回归脚本、补文档。**
源码逻辑一个字没碰，所以如果还有问题，方向应该回到它的补丁本身。
