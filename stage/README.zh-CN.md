# Wearable Stage 上手

需要跟随演奏者速度时，打开[随拍乐队](JAM.zh-CN.md)。本页介绍定速排练与鼓手切镜。

[下载单文件排练台](https://github.com/twu3202/wearable-ssvep/raw/refs/heads/master/docs/wearable-stage.html) · [鼓手切镜示例](../docs/media/drum-cuts.mp4) · [八小节合奏试听](../docs/media/ensemble.m4a) · [完整接口说明](README.md)

保存 HTML 后用浏览器打开。选「音乐合奏 → 自动演示 → 开始排练」，100 BPM 下约 19.2 秒。先听鼓和贝斯进场，再听和弦加入，最后鼓退出，留出自己演奏的位置。也可以切到「手动排练」，点按方块或用方向键。在合奏结束后下载 WAV，在切镜结束后下载 JSON 或 CSV。手机的文件预览器可能禁用脚本，请用支持 JavaScript 和 Web Audio 的浏览器打开，播放时保持页面在前台。

| 位置 | 名义频率 | 鼓手切镜 | 音乐合奏 |
|---|---|---|---|
| 上 | 8 Hz | 手部 | 开关鼓 |
| 下 | 10 Hz | 脚部 | 撤销 |
| 左 | 12 Hz | 全景 | 开关贝斯 |
| 右 | 14 Hz | 手脚分屏 | 开关和弦 |

**鼓手切镜**从全景开始。拍摄时先让三台相机使用共同的同步参考，后期对齐三段素材，再确定排练起点。以下命令假设排练在对齐后的视频第 1.5 秒开始，使用 FFmpeg 8+、libx264 和 ffprobe。切镜保留全景音轨。网页只记录选择与时间，不采集相机或麦克风。

```sh
node stage/render-cuts.mjs take.json wide.mp4 hands.mp4 kick.mp4 edit.mp4 --offset-ms 1500
```

**音乐合奏**按 4/4 拍循环 Dm9、G13、Cmaj9、A9。每小节预订一次变化，进入下一小节前 320 毫秒锁定，晚到的指令顺延。虚线表示已排队。撤销优先取消还没锁定的选择，否则回到上一次编配。最长 64 小节。WAV 包括已开始的小节和完整尾奏小节，只包含合成伴奏。当前按预设 BPM 播放，尚未实现自动跟拍。

## 接入自己的解码器

- **手机内嵌**　把单文件放进应用的 WebView，选「应用内解码器」并开始。使用同一页面中的 [WearableStage.current() 和 submit()](README.md#phone-callback) 送入解码结果。蓝牙采集、原生保存、手机与眼镜无线通信由接入应用负责。已用 Chromium 模拟手机尺寸测试。
- **本机主机**　在仓库根目录执行 `node stage/server.mjs`，使用 Node.js 22+。打开 [127.0.0.1:18765](http://127.0.0.1:18765)，选「解码器」并开始。用另一个终端运行 `python3 stage/decoder.py --demo`，即可通过 Python 发送模拟选择。结束时自动存到启动目录下的 `takes/`。关闭网页不会停止主机，请先结束排练，再用 Ctrl+C 退出。
- **眼镜端**　独立 [Stage APK](../glasses/RokidSSVEPProbe/stage/) 默认只显示静态四块，不加载相机和模型。可以通过 [ADB 端口转发](README.md#android-display) 显示当前模式和反馈。网页的「台架联动」只接受当前已激活的台架段内的选择。断连最多约 900 毫秒后主机不再接收该段的新选择，恢复后需要重新确认。演示请保持静态，主动刺激仅用于无人佩戴的光学台架。
- **OBS**　提前配置四个场景，用 [preview 模式](README.md#optional-obs-switching) 测试。只有明确使用 `--obs program` 才会改动节目画面，鼓手模式开始时会立即切至全景。切镜清单独立保存，不能证明 OBS 实际播出了哪一帧。

每次开始新场次后，只创建一个发送器。Python 3.9+ 接口示例从仓库根目录运行。

```python
from stage.decoder import Stage

stage = Stage()

def on_window(slot, confidence, window_end_ms):
    return stage.send(slot, confidence, at_ms=window_end_ms)
```

按上、下、左、右传入 0、1、2、3 或 `up`、`down`、`left`、`right`。时间戳取采样窗口结束时的 Unix 毫秒整数，需与主机同一时基且严格递增。置信度至少为 0.8，触发后必须在后续确认静息的窗口发送 `None, 0` 才会解锁。低置信度、换方向和暂时没消息都不会解锁。两次动作至少间隔 500 毫秒。超过 1 秒、超前 100 毫秒以上、跨场次或乱序的事件都会被拒绝。上述阈值供工程联调用，需用实际脑电重新标定。

当前验证覆盖模拟器、浏览器、合成选择和视频素材。实机光输出、无线回传、真人打鼓时的肌电与运动干扰、真实 OBS 现场切换仍待验证。
