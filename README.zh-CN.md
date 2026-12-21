# Wearable SSVEP

**让刺激目标出现在眼前的实物旁边。** 这个研究项目把稳态视觉诱发电位（SSVEP）实验的显示端放到光波导眼镜上。第一套实现运行在 Rokid Glasses 上，装好后可独立渲染，无需让人一直面对电脑显示器。

[English](README.md) · [编译与安装](docs/INSTALL.md) · [启动参数](docs/SESSIONS.md) · [时序测量](docs/TIMING.md)

![第一人称模拟视野，桌上杯子和盆栽各叠加一个绿色空心方框，仍能看清物体表面。](docs/images/waveguide-view.png)

*AI 生成的静态示意图。绿框模拟光波导叠加的光，亮度仅供示意。图中没有使用镜片实拍、实物识别结果或脑电数据。*

## 怎样用这两个方框做选择实验

1. **放置目标。** 可以直接指定两个矩形，也可以让手机用一张照片找出人脸、人体或显著区域。手机找出的区域不带“杯子”“盆栽”这样的物品类别。眼镜端另有独立的人脸检测。
2. **锁住位置。** 空心方框保留物体中间的纹理。锁定后固定的是显示像素，转头后不会自动跟随房间里的物体。
3. **编码选项。** 实验模式让两个目标按指定的频率与相位改变亮度。周期性视觉刺激可以在 EEG 中诱发相应的稳态响应。
4. **外部解码。** 另接脑电设备，同步测量刺激和脑电，再判断使用者注视了哪一项。证据不足时应允许不选。**本仓库目前实现刺激呈现与帧间隔记录，尚未接入 EEG 采集、分类、眼动追踪或执行控制。**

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

## 四条实验路径

| 路径 | 已实现 | 适合检查 |
|---|---|---|
| 固定网格 | 眼镜离线绘制 1–12 个方块，无需相机 | 复现基础帧间隔。传统网格使用零底亮度方波。 |
| 指定矩形 | 通过深链或 Android 参数传入显示坐标 | 同一布局下比较实心块和空心框。无效列表会让目标区留空。 |
| 手机快照 | [Swift 辅助代码](ios/ObjectSSVEP.swift)通过 Vision 找候选区域，映射并筛选，再下发坐标 | 比较物体位置、距离和映射误差。需自行取得 CXR-L。 |
| 眼镜端人脸检测 | 使用 Camera2 或 YuNet，单击锁定 | 比较跟随和冻结时的定位。只定位人脸，不识别身份。 |

保留原 Android 包名与 `ssvepprobe://run` 深链，方便已有手机端继续接入。其他型号眼镜的坐标、亮度、实际刷新与按键行为需要重新验证。

## 已有数据能说明什么

原项目在一台 Rokid Glasses 上记录到约 **59.84 Hz** 的帧回调，报告的 3,800 帧窗口间隔标准差为 **0.96 ms**，整段记录中 **99.7%** 落在单个周期附近。系统声明 60 Hz，绘制面为 480 × 640，中间 480 × 480 可放目标。肉眼可分辨约 16 档绿色，接近黑色时能看到抖动。

这些是历史记录，仓库没有附那次原始 CSV。回调时间不能证明镜片出光相位，也不能推断脑控正确率。可在仓库根目录用以下命令分别统计整段数据和 HUD 最近至多 600 个间隔。

```sh
python3 tools/frame_stats.py /path/to/frames_123.csv
python3 -m unittest discover -s tools
```

本版自有代码采用 [Apache-2.0](LICENSE)，此前按 [MIT](docs/history/MIT.txt) 发布的版本保留原许可。第三方组件沿用各自许可。YuNet 权重、ONNX Runtime 和测试图来源见 [NOTICE](NOTICE) 及[英文版署名](README.md#code-and-attribution)。[Rokid 官方 SDK 与样例](https://open.rokid.com/?lang=cn)需另行获取。本项目为独立研究。
