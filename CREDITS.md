# 素材来源与许可

本项目**不含任何从《逃离后室》提取的模型、贴图、地图或文案**。只参考它的玩法机制与画面氛围。

## 音频

| 文件 | 来源 | 许可 | 说明 |
|---|---|---|---|
| `public/music/menu.ogg` | 用户提供：`/storage/emulated/0/YOET/笛意 - 【逃离后室】Main（主菜单）.FLAC` | 用户自备素材，仅本机自用 | 主菜单音乐；转码为 96kbps Opus，从 3.5 秒开始循环 |
| `public/sfx/click1.ogg` | [Kenney UI Audio](https://kenney.nl/assets/ui-audio)（镜像 [Calinou/kenney-ui-audio](https://github.com/Calinou/kenney-ui-audio)） | **CC0 1.0** | 按钮点击 |
| `public/sfx/rollover2.ogg` | 同上 | **CC0 1.0** | 菜单悬停 |
| `public/sfx/switch13.ogg` | 同上 | **CC0 1.0** | 设置项切换 |

其余所有音效（灯管嗡鸣、脚步、心跳、金属声）都是运行时用 **WebAudio 合成**，没有音频文件。

### 恐怖音效库 vol.1（用户提供，`/storage/emulated/0/YOET/听觉模型/`）

| 文件 | 来源 | 用途 |
|---|---|---|
| `public/audio/step/carpet-1~4.ogg` | Carpet Footstep (1-4) | 地毯脚步，随机轮播 |
| `public/audio/entity/growl-1~4.ogg` | Monster Growl (1,2,3,4) | 实体低吼 |
| `public/audio/world/door-1~2.ogg` | Creaking Door (1-2) | 出口门开启 |
| `public/audio/world/wind-1~2.ogg` | Ambient Wind (1,6) | 环境风，循环 |

全部转码为 48~56kbps Opus，总计约 560 KB。

## 贴图

全部用 **Canvas 在运行时生成**，仓库里没有任何图片素材：

| 贴图 | 生成方式 |
|---|---|
| 墙纸 | `src/render/textures.ts`：竖向条纹 + 泛黄污渍 + 噪点 |
| 地毯 | 短绒噪点 + 潮斑 + 接缝 |
| 天花板吸音板 | 方格 + 霉点 |
| Smiler 笑脸 | Canvas 画的眼睛与咧嘴（当前版本已被 Hound 取代，保留备用） |

## 模型

全部用 three.js 基础几何体在代码里拼装：

| 对象 | 组成 |
|---|---|
| Hound（实体） | 胶囊躯干 + 球体肩部 + 圆柱颈/四肢/尾巴 + 盒状头 + 发光裂口 |
| 灯具 | InstancedMesh 的长方体灯管 |
| 墙体/地板/天花板 | InstancedMesh 的 PlaneGeometry |

## 字体

使用系统字体（`-apple-system` / `PingFang SC` / `Noto Sans CJK SC`），不打包任何字体文件。

## 关于《逃离后室》

参考对象：**Escape the Backrooms**（Fancy Games）。
本项目只学：四档画质与性能取舍、实体感知机制（听觉/视觉/记忆）、主菜单的电影感构图、后室的色调与氛围。
不复制：模型、贴图、地图布局、文案、音效。
