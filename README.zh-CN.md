# Wearable SSVEP

**把视觉刺激放进眼前的真实场景。** 这套研究工具在光波导眼镜上绘制目标、记录帧间隔。首个实现运行在 Rokid Glasses 上，装好后可以独立显示刺激，无需一直面对电脑屏幕。

[English](README.md) · [编译与安装](docs/INSTALL.md) · [目标布局](docs/SESSIONS.md) · [时序测量](docs/TIMING.md)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/drone-still.jpg">
  <img src="docs/images/drone-waveguide.gif" width="100%" alt="山谷中悬停的无人机，机身上叠加一块轻微移动的实心绿色光块。">
</picture>

*光波导视野模拟 · [查看静帧](docs/images/drone-still.jpg)*。背景由 AI 生成。实心绿块缓慢移动，亮度恒定，动画没有实验频闪。当前应用没有接入无人机跟踪或飞控。

## 物体移动时，绿块应该留在哪里？

想象你正看着上方的无人机。绿块跟随机身，能一直指向它，却也在视野中移动。把绿块锁在眼镜的显示坐标上，无人机又可能飞出框外。如果把绿块移到旁边，镜头和机身更容易看清，但两架无人机交错时，使用者可能认错绿块对应的对象。

这个取舍会影响稳态视觉诱发电位（SSVEP）实验。周期性的视觉刺激可以在脑电中诱发相应的稳态响应。在实验模式下，研究者给不同选项分配频率和相位，外部 EEG 系统同步记录后，就可以尝试判断使用者关注了哪一项。

**本仓库实现刺激呈现和帧间隔记录。** 支持指定矩形、固定网格，以及人脸标记的跟随与锁定。脑电采集、意图解码、通用物体跟踪和设备控制仍需另行接入。

## 先看不闪烁的预览

需要 JDK 17、Android SDK 34 和本地 Gradle。本次使用 Gradle 9.6.1。手机安装路径见[安装指南](docs/INSTALL.md)。

```sh
cd glasses/RokidSSVEPProbe
gradle :app:assembleDebug :app:testDebugUnitTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.eegdrone.ssvepprobe/.MainActivity --es wave preview --ei seconds 10
```

当前版本从应用图标启动也会显示两个静止的绿色空心方框。预览不请求相机，不做亮度调制，没有启动闪光。方框位置固定，桌面空着也能看见。原来的 APK 可能在启动时闪光，请先确认安装的是 `1.1-dev`（版本号 2）。

> **频闪风险。** 主动刺激可能诱发光敏性发作。公开展示请保持静态预览，主动刺激先在无人佩戴的台架上验证。行走、驾驶及操作机械时请勿使用。涉及人的实验需进行适当的安全审查并有人监督。[光敏风险说明](https://www.epilepsy.com/what-is-epilepsy/seizure-triggers/photosensitivity)

想看和无人机动图相同比例的**实心绿块**，可用当前版本运行下方命令。眼镜只叠加绿色光块，背景是你眼前的实景。绿块固定显示 10 秒。

```sh
adb shell am start -n com.eegdrone.ssvepprobe/.MainActivity --es wave preview --es boxes 136,284,208,72 --es style fill --ei bright 100 --ei seconds 10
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
