# Backrooms 2.0.89 — 第二轮运行流程审计

基准：Backrooms-2.0.89-startup-audio-achievement-fix.zip。保留原有游戏素材、UI、地图、难度及双救援规则；没有生成 APK。

## 修复和优化

| 文件 | 改动 |
|---|---|
| src/main.ts | 关卡提示和关卡音频推迟至入场；加载中 WebGL 上下文丢失的清理；避免旧加载会话写入状态；任务恢复后再订阅通知；交互冷却使用实际模拟时间，成功交互清除旧目标；碰撞回退后累计成就移动距离；死亡分支停止当帧后续业务；后台恢复重置渲染时间；合并重复音频唤醒监听；体力条仅在数值变化时更新；菜单不可见时停止绘制；地图额外诊断仅在需要时计算。 |
| src/audio/samples.ts | 环境音量/压低状态未改变时跳过重复更新，拒绝非法音量，隔离音频停止异常。 |
| src/audio/rig.ts | 延迟音效计时器在暂停、释放时取消；异步恢复检查释放状态；重复释放安全。 |
| src/audio/footsteps.ts | 清理播放结束引用，拒绝非法帧参数及释放后更新；四个原版地毯采样不变。 |
| src/audio/sfx.ts | 释放时移除初始手势监听并重置解锁状态。 |
| src/audio/music.ts | 暂停停止检查定时器，取消过期暂停计时器，释放后不再播放。 |
| src/render/bakeTextures.ts | IndexedDB 打开超时/阻塞回退、关闭迟到连接、非阻塞可选缓存写入，避免后台 RAF 阻塞烘焙。 |
| src/logic/quest.ts | 先提交任务完成及依赖解锁状态，再发送通知；观察者和错误日志异常互相隔离。 |
| src/logic/interact.ts | 无效 dt 防护，先平方距离过滤，再计算距离；成功交互即清除当前目标。 |
| src/logic/session.ts | 错误日志抛异常时仍继续释放其他资源。 |
| src/logic/runtime-regression.test.ts | 新增任务事务/交互冷却/清理异常三项回归测试。 |

## 实际验证

- 静态契约脚本：53 个运行模块、150 个唯一 HTML ID、230 处 ID 引用、35 项打包资源，全部通过。
- Node 断言适配器：145/145（原 142 + 新 3），覆盖纯逻辑、输入与纯画质计算的测试子集。并非完整 Vitest。
- 选定修改模块使用本地 TypeScript 严格模式验证（音频、启动/成就 UI、任务/交互/会话）；不是全工程类型检查。
- Chromium 独立测试：使用真实 HTML/CSS、转译模块和内嵌资源适配器；耳机图像解码/跳过/自动结束、成就队列/重复抑制/暂停恢复/音频异常、四个真实 OGG 解码、四种移动采样均通过。非整游戏端到端验证。
- 80 个 TS 文件共 15907 行（含测试），执行运行模块静态扫描和重点调用链人工复核；未声称逐字逐行人工覆盖所有代码、第三方库及生成产物。

## 限制及构建

本地 npm 离线安装因缺少 yauzl 缓存失败，且 Node 22 不满足 Capacitor CLI 要求的 Node >=24。完整 Vitest、全工程类型检查、Vite/WebGL 集成构建及 Android 真机测试均未完成。浏览器对本地 URL 导航存在限制，因此使用独立内嵌测试。没有实测 FPS、内存或耗电改善数据。

Android 工程内的 assets/public 是基准包已有的生成产物，本次不手工修改旧 bundle。不能直接以旧产物进行 Gradle 打包；应使用现有 GitHub Actions（Node 24，npm ci，类型检查/测试，Vite build，浏览器回归，cap sync android，Gradle）。本地同样需先 npm run build 再 npx cap sync android。现有工作流保留不变。

测试输出：AUDIT-RUNTIME-LOGIC-RESULTS.txt、AUDIT-RUNTIME-CHECKS.txt。
