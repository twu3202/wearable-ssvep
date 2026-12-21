# Wearable SSVEP

**双手在打鼓时，也能选择下一个镜头或下一小节的伴奏。** Wearable SSVEP 在光波导眼镜上绘制四个实心绿块，把外部脑电解码器给出的选择变成切镜或编配动作。没有眼镜和 EEG 设备也能先用模拟输入排练。

[English](README.md) · [下载离线排练台](https://github.com/twu3202/wearable-ssvep/raw/refs/heads/master/docs/wearable-stage.html) · [应用上手](stage/README.zh-CN.md) · [眼镜端源码](glasses/RokidSSVEPProbe/stage/) · [显示测试工具](docs/INSTALL.md)

## 先排练一遍

保存 [wearable-stage.html](docs/wearable-stage.html)，用浏览器打开。选择「音乐合奏 → 自动演示 → 开始排练」，听一段八小节的伴奏。切到「手动排练」后可以点按方块或用方向键控制。页面保持静态，不会频闪。

![浏览器排练台。第二小节正在播放鼓和贝斯，虚线表示和弦将在第三小节加入。](docs/images/stage-console.png)

| 应用 | 上 | 下 | 左 | 右 | 输出 |
|---|---|---|---|---|---|
| 鼓手切镜 | 手部 | 脚部 | 全景 | 手脚分屏 | [合成素材三机位剪辑](docs/media/drum-cuts.mp4)、JSON、CSV，可选接 OBS |
| 音乐合奏 | 开关鼓 | 撤销 | 开关贝斯 | 开关和弦 | [八小节试听](docs/media/ensemble.m4a)、WAV、编配 JSON |

**从选择到动作**　[轻量眼镜应用](glasses/RokidSSVEPProbe/stage/)只画四个绿块和反馈。外部解码器把选择、置信度和采样窗口时间交给[手机回调或本机桥接程序](stage/README.zh-CN.md)。程序过滤过期结果，确认静息后才允许下一次触发。切镜立即记下时间，音乐变化等到下一可用小节再执行。眼镜无需运行相机模型或音频合成。

用 Node.js 22+ 执行 `node stage/server.mjs`，打开[本机排练台](http://127.0.0.1:18765)，选「解码器」并开始。另开终端执行 `python3 stage/decoder.py --demo`，即可向程序送入模拟选择。结束后会保存 JSON。

**验证范围**　已测试浏览器播放、导出、模拟输入，以及 480 × 640 Android 模拟器通过 ADB 转发接收反馈、断线和恢复。Stage 在 Rokid 实机上的光输出、手机无线连接、真人脑电解码和现场 OBS 切换仍待验证。原来的相机和时序测试工具继续作为独立 APK 保留。

## 无人机操控概念

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/drone-still.jpg">
  <img src="docs/images/drone-waveguide.gif" width="100%" alt="社区公园中的无人机，上、下、左、右各有一个独立的实心绿块。机身和螺旋桨清晰可见。">
</picture>

*免手操控概念演示 · [查看静帧](docs/images/drone-still.jpg)*。四个独立的实心绿块分布在**同一架无人机周围**。公园背景由 AI 生成，缓慢轮流高亮只为说明四个选项，未展示实际刺激频闪或脑电解码结果。

想象你透过眼镜直接看着面前的无人机。希望它往你视野的右边移动，就注视**右侧绿块**。其余三块分别代表左移、上升、下降。中间留空，机身和旋翼都能看清。

实验时，可以给每个绿块分配不同的亮度变化模式。周期性的视觉刺激能够诱发稳态视觉诱发电位（SSVEP），外部 EEG 解码器据此判断使用者关注的方向。还需要第五种结果，**不发指令**。只看飞机或扫视环境时，系统应保持静默。

**目前能做什么**　原有测试工具可以呈现刺激、记录帧间隔、定位人脸。[四方向预览](docs/SESSIONS.md#preview-four-directional-pads)使用固定的显示坐标，绿块常亮。仓库尚未实现无人机跟踪、脑电解码或飞控连接。

## 显示测试工具的静态预览

需要 JDK 17、Android SDK 34 和本地 Gradle。本次使用 Gradle 9.6.1。手机安装路径见[安装指南](docs/INSTALL.md)。

```sh
cd glasses/RokidSSVEPProbe
gradle :app:assembleDebug :app:testDebugUnitTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.eegdrone.ssvepprobe/.MainActivity --es wave preview --ei seconds 10
```

当前版本从应用图标启动也会显示两个静止的绿色空心方框。预览不请求相机，不做亮度调制，没有启动闪光。方框位置固定，桌面空着也能看见。原来的 APK 可能在启动时闪光，请先确认安装的是 `1.1-dev`（版本号 2）。

> **频闪风险。** 主动刺激可能诱发光敏性发作。公开展示请保持静态预览，主动刺激先在无人佩戴的台架上验证。行走、驾驶及操作机械时请勿使用。涉及人的实验需进行适当的安全审查并有人监督。[光敏风险说明](https://www.epilepsy.com/what-is-epilepsy/seizure-triggers/photosensitivity)

把静止的桌面物体放在视野中央，运行下方命令，可以看到**四个实心绿块**在四周常亮 10 秒。预览只绘制绿块，不带背景照片，也不连接无人机。

```sh
adb shell 'am start -a android.intent.action.VIEW -d "ssvepprobe://run?wave=preview&style=fill&boxes=222,236,36,36%3B222,368,36,36%3B96,302,36,36%3B348,302,36,36&bright=100&seconds=10" -p com.eegdrone.ssvepprobe'
```

## 四条实验路径

| 路径 | 已实现 | 适合检查 |
|---|---|---|
| 固定网格 | 眼镜离线绘制 1–12 个方块，无需相机 | 复现基础帧间隔。传统网格使用零底亮度方波。 |
| 指定矩形 | 通过深链或 Android 参数传入显示坐标 | 同一布局下比较实心块和空心框。无效列表会让目标区留空。 |
| 手机快照 | [Swift 辅助代码](ios/ObjectSSVEP.swift)通过 Vision 找候选区域，映射并筛选，再下发坐标 | 比较物体位置、距离和映射误差。需自行取得 CXR-L。 |
| 眼镜端人脸检测 | 使用 Camera2 或 YuNet，单击锁定 | 比较跟随和冻结时的定位。只定位人脸，不识别身份。 |

保留原 Android 包名与 `ssvepprobe://run` 深链，方便已有手机端继续接入。其他型号眼镜的坐标、亮度、实际刷新与按键行为需要重新验证。

<details>
<summary>对照示例 · 在两件日常物品上放置空心框</summary>

![桌上的杯子与盆栽各有一个空心绿框。](docs/images/waveguide-view.png)

*AI 生成的桌面示意图。* 空心框保留中心纹理，发光面积也更小。可以在相同位置、背景和实测亮度下比较两种样式。[手机辅助代码](ios/ObjectSSVEP.swift)能找出显著区域，但不会给出“杯子”这样的物品类别。

</details>

## 已有数据能说明什么

原项目在一台 Rokid Glasses 上记录到约 **59.84 Hz** 的帧回调，报告的 3,800 帧窗口间隔标准差为 **0.96 ms**，整段记录中 **99.7%** 落在单个周期附近。系统声明 60 Hz，绘制面为 480 × 640，中间 480 × 480 可放目标。肉眼可分辨约 16 档绿色，接近黑色时能看到抖动。

这些是历史记录，仓库没有附那次原始 CSV。回调时间不能证明镜片出光相位，也不能推断脑控正确率。可在仓库根目录用以下命令分别统计整段数据和 HUD 最近至多 600 个间隔。

```sh
python3 tools/frame_stats.py /path/to/frames_123.csv
python3 -m unittest discover -s tools
```

## 许可与署名

本版自有代码采用 [Apache-2.0](LICENSE)，此前按 [MIT](docs/history/MIT.txt) 发布的版本保留原许可。第三方组件沿用各自许可。YuNet 权重、ONNX Runtime 和测试图来源见 [NOTICE](NOTICE) 及[英文版署名](README.md#code-and-attribution)。[Rokid 官方 SDK 与样例](https://open.rokid.com/?lang=cn)需另行获取。本项目为独立研究。
