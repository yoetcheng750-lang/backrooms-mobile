# TypedArray uniform `.set()` 全局审计与 WebGL 冒烟测试

## 审计范围

检索项目中的 TypeScript / JavaScript / MJS 源码（排除 `node_modules` 和构建输出），并额外检查 Android 目录中的预编译 JS 资源。检索了 `Float32Array`、`Float64Array`、各类整数 TypedArray、shader uniform 声明，以及所有 `.set(` 调用点。

## 审计结果

- `src/render/post.ts` 的 `uResolution` 是 `Float32Array([1, 1])`。配置路径现在通过 `setPostResolution()` 分别写入索引 `[0]` 和 `[1]`，不调用 TypedArray 的 `.set(source, offset)`。
- 全部源码 `.set(` 命中项中，唯一对 TypedArray 实例调用 `.set()` 的位置是 `src/render/bakeTextures.ts:229`：

  ```ts
  imageData.data.set(buffer.subarray(y * stride, (y + 1) * stride), (size - 1 - y) * stride);
  ```

  该调用符合 TypedArray API：第一个参数是源 TypedArray，第二个参数是目标数组起始 offset，用于按行复制反转后的像素数据；参数类型和含义正确，不属于把第二个向量分量误当 offset 的错误。
- 其余 `.set()` 调用属于 `Map`、Three.js `Vector3` / `Euler` / `Object3D` 等对象，不是 TypedArray uniform 调用。
- Android 预编译 bundle 中检索到的灯光 shader `uResolution` 是普通数组，通过 `[0]` / `[1]` 写入。bundle 内第三方 Three.js 代码还有 `BufferAttribute.array.set(source, offset)` / `copyArray(source)` 形式，这是 TypedArray 的合法复制 API；`.value.set(width, height)` 命中项对应 Three.js `Vector2` uniform（例如 shadow-map resolution、transmission sampler size、anisotropy vector），不是 TypedArray。没有发现应用自己的 TypedArray uniform 使用 `.set(width, height)`。
- 源码中没有发现第二处同类错误。

## 新增验证

- `src/render/post.test.ts` 新增后处理 `configure(1536, 699, false, 0.12)` 调用的单元测试，并验证 HDR 扩展探测路径。
- `qa/webgl-post-smoke.html`、`qa/webgl-post-smoke.ts` 与 `qa/webgl-post-smoke.mjs` 构成独立浏览器冒烟入口：真实创建 WebGL 2 上下文和 Three.js `WebGLRenderer`，调用实际 `createPostFX().configure()`，执行一帧后处理绘制并检查 `gl.getError()`。
- `qa/webgl-post-smoke.ts` 已加入 `tsconfig.json` 的 `include`。
- 在去除仓库内不完整的 `node_modules` 类型目录后，单独用全局 TypeScript 5.8.3 编译 `src/render/postResolution.ts` 并执行生成的 JS，三项 helper 运行检查通过：1536×699 写入、非法尺寸归一、数组长度不足时抛出 `RangeError`。这仅验证 helper，不代表全工程 `tsc` 通过。
- 命令：`npm run test:smoke:webgl`。默认使用 `/usr/bin/chromium` 和 SwiftShader，可通过 `CHROMIUM_PATH` 指定其他 Chromium 可执行文件。

## 当前运行环境结果（2026-12-06）

本次环境的 npm registry DNS 访问失败（`EAI_AGAIN`），依赖安装未完成；虽然安装中断留下部分 `node_modules` 目录，但项目所需的 `vite`、`vitest`、`three`、`playwright` 包都没有可用的完整安装。因此不能把项目级测试或构建记为通过。

| 检查 | 本环境结果 | 说明 |
|---|---|---|
| 全局 `tsc --noEmit` | 未跑通 | 全局 TypeScript 5.8.3 启动后因缺少 `vite/client` 类型入口而停止；未完成项目类型检查 |
| `vitest run` | 未跑 | 项目 Vitest 可执行文件未安装 |
| `vite build` | 未跑 | 项目 Vite 可执行文件未安装 |
| `npm run test:smoke:webgl` | 未跑 | 执行入口时因缺少 Playwright 包而停止；无法启动自动化浏览器测试 |

**结论：** 静态审计未发现额外的 TypedArray uniform `.set()` 偏移误用，测试和冒烟测试入口已加入工程；但本次没有完成用户要求的三项正式测试和 WebGL 浏览器冒烟运行，因此不据此宣称工程通过构建或实机启动验证。
