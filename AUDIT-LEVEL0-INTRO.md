# Level 0 入场过场接入记录

基准：Backrooms-2.0.89-early-level-fixes.zip（先前 2.0.93 APK 的游戏源码基准）。本次仅处理过场与相关加载流程；上一轮只读审计列出的其他缺陷未作修复。未生成 APK。

## 实现
- 新建存档表单创建成功时显式传递 newArchive=true；只有 Level 0 且非继续运行才播放。所有原有读档、强制加载、死亡重试、切层入口默认 false。
- 进入档案选择/创建界面即为同一个视频元素设置 preload=auto、开始加载并缓存 PNG 原始首帧。浏览器自行决定预加载量；不保证下载全片。离开档案或选择不播放的入口后释放视频。
- 使用原生内联 H.264/AAC video，无系统控件；全屏 object-fit:cover，非16:9屏幕裁边，原 Android Manifest 已固定 sensorLandscape。首帧 PNG 保持可见直至实际播放帧到达，防止系统占位图闪现。
- 过场播放由新建按钮手势直接触发；关闭旧音乐，再开始地图、材质等正常加载。加载最低时长与过场分别等待，Promise.all 通过后才进入游戏。普通加载4秒、强制加载10秒均不变；计时从场景进入加载阶段开始。
- 任意位置长按1.5秒跳过，右下角进度圆环；松开、指针取消、失焦、后台切换会重置长按。另支持聚焦跳过键后长按 Space/Enter。视频自然结束或跳过后220ms淡出，真实加载未完则回到原加载界面。播放出错或前台连续6秒无进度自动回退，自动播放受限时尝试静音播放。后台时暂停媒体，恢复时续播。
- 取消会话时立即停止播放并清理监听器、计时器和视频源。启动防重入，保持 HUD、成就及关卡玩法不变。

## 媒体质量
原视频 82,594,662 字节，优化后 82,594,615 字节。使用 ffmpeg -c copy -movflags +faststart，未重编码；因此几乎没有减少体积（仅47字节容器开销），但索引移至文件头以改善启动。原/新视频及音频压缩数据 SHA-256 均一致：
0,v,SHA256=b20adefabf15864b562e2fe2249ec3f71a82be7a87fd04e5a63bdf49adea9e79
1,a,SHA256=4619d4bd56ea358fc45ecb1cdfcbf868b11fe786e62a7ca5242690c02f5af3ab
- 1920×1080、60fps、1850视频帧、30.882540秒容器时长，H.264 Constrained Baseline / AAC；完整媒体 ffmpeg 解码无错误。额外 PNG 首帧约654KiB。

## 本地实际验证
- 新模块 TypeScript 5.8.3 独立严格检查（含 noUnusedLocals、noUnusedParameters、noUncheckedIndexedAccess）通过。
- 静态契约检查 AST 模式通过：55运行模块、161唯一HTML ID、245处ID引用、37个指定打包资源。
- Chromium 真实 HTML/CSS 和新模块独立测试：本地浏览器导航受管理员限制，改用内联测试，媒体使用原视频前5秒 stream-copy 样本；验证真实解码、横屏铺满、短按取消、CDP触屏长按跳过、保留加载、视频自然结束、会话取消、坏视频回退，未发现 pageerror。
PASS rules, poster and real predecoded first frame (5s stream-copy sample)
PASS real H264 playback, full-screen cover
PASS short hold cancels
PASS long hold skip + loading remains + media release
PASS natural media end
PASS session abort
PASS invalid resource fallback

## 待验证
- npm ci --offline 缺少缓存依赖（yauzl），Node 22 亦低于 Capacitor CLI 所需 Node 24。未执行整项目构建、完整 Vitest、完整游戏 WebGL 或 Android 真机测试。
- 新增 qa/level-intro-smoke.mjs（正确 MP4 MIME 与 HTTP Range 的本地服务器，使用完整视频）及 GitHub Actions 检查步骤；此脚本已通过语法检查，完整 CI 执行仍待验证。
- 旧 Android Web 构建产物未改；必须重新 vite build + cap sync android 再生成 APK（现有 GitHub 工作流包含）。
- 实机是否完全无首帧等待、GPU负载下的播放帧率、声音及过场后的视觉观感待真机验证。
