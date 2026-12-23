# Paseo Simulator

[English](OVERVIEW.md) · **简体中文**

在 Paseo 桌面版的工作区右栏点击「+」，选择「iOS 模拟器」或「Android 模拟器」。也可从命令中心打开。两者是独立标签，需并排时用 Paseo 分栏。

[![复现订单超时并验证修复](assets/simulator.png)](assets/simulator.mp4)

[观看 42 秒中文演示](assets/simulator.mp4)

示例中，Agent 在 Android 测试应用中点击「重试」，从日志确认请求在 10 秒后超时。修复后，重复相同步骤，订单加载成功。以下均为分镜插图。

| [![点击重试后请求仍然超时](assets/gallery/01-retry.jpg)](assets/gallery/01-retry.jpg) | [![从工作区右栏打开模拟器](assets/gallery/02-open.jpg)](assets/gallery/02-open.jpg) | [![在 Mac 上测试 Android 和 iOS 设备](assets/gallery/03-devices.jpg)](assets/gallery/03-devices.jpg) |
|:---:|:---:|:---:|
| [![在实时画面上滑动和点击](assets/gallery/04-stream.jpg)](assets/gallery/04-stream.jpg) | [![技能指导测试，工具执行操作](assets/gallery/05-tools.jpg)](assets/gallery/05-tools.jpg) | [![Agent 找到重试按钮并等待结果](assets/gallery/06-control.jpg)](assets/gallery/06-control.jpg) |
| [![从应用日志确认十秒超时](assets/gallery/07-logs.jpg)](assets/gallery/07-logs.jpg) | [![修复后重复测试，订单加载成功](assets/gallery/08-retest.jpg)](assets/gallery/08-retest.jpg) | [![Paseo Simulator](assets/gallery/09-simulator.jpg)](assets/gallery/09-simulator.jpg) |

## 连接 iPhone 真机

在「iOS 模拟器」标签点击顶部设备名，选择「连接真机」查看步骤。支持 iOS 27 及以上的 iPhone。插件调用 Mac 上的 [Pinky CoreDevice 驱动](https://github.com/DIYgod/pinky/blob/09a3a9c625d2149cd3019be66772d20cbfbe1019/docs/notes/ios.md)，不在手机上安装助手。

1. 在运行 Paseo 服务的 Mac 上安装并打开一次 Xcode 27 或更新版本，按提示完成开发者组件安装。首次准备手机需要对应的 [Apple 开发者磁盘映像](https://github.com/DIYgod/pinky/blob/09a3a9c625d2149cd3019be66772d20cbfbe1019/README.zh-CN.md#L124)。Mac 端的投屏程序见下方「运行环境」。
2. 用支持数据传输的 USB 线连接 iPhone。解锁手机，确认是自己信任的电脑后点「信任」。在 Xcode → Open Developer Tool → [Device Hub](https://developer.apple.com/documentation/xcode/managing-your-simulated-and-physical-devices-in-device-hub/) 选中手机。出现 Pair 按钮时，点它完成配对。
3. 在 iPhone「设置 → 隐私与安全性」打开[开发者模式](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)，按提示重启、解锁并确认开启。没有开关时先在 Device Hub 发起配对。开发者模式会降低设备的安全防护，只在受信任的开发环境中开启。
4. 在插件点「刷新设备」，从「真机」选择 iPhone，再点「开始投屏」。首次请使用 USB。以后两端在同一网络、已配对且 Mac 能无线发现该手机时，也可选用 Wi-Fi。插件不会替你打开手机的无线连接设置。

只打开设备列表不会启动投屏。投屏后可以点击、长按、拖动、回到主屏幕或截图。结束时选「更多 → 断开预览」。切换到隐藏标签后会释放投屏程序，回到标签时会重新建立预览。Agent 需重新授权。

如果看不到设备，可在终端运行 `xcrun devicectl list devices` 检查 Mac 能否识别它。已配对但连不上时，请解锁手机，在 Device Hub 检查设备状态。关闭其他投屏窗口、通话或正在使用相机与麦克风的应用后重试。部分应用会限制屏幕共享。

## 连接 Android 真机

打开「Android 模拟器」，点击顶部设备名称。若手机已列在「真机」下，直接选中它，点「开始投屏」。第一次连接时，点设备列表底部的「连接真机」。USB 和无线任选一种，无需创建模拟器。

### 先准备电脑和手机

- **电脑**　在运行 Paseo 服务的 Mac 上准备 ADB。已装 Android Studio 的用户可在 SDK Manager 中安装或更新 Android SDK Platform-Tools。也可[下载 Mac 版平台工具](https://developer.android.com/tools/releases/platform-tools?hl=zh-cn)，解压后把 `platform-tools` 文件夹放到 `~/Library/Android/sdk/`。在终端执行 `adb version`，能看到版本号就说明终端能找到 ADB。若未配置 PATH，可执行 `~/Library/Android/sdk/platform-tools/adb version`。
- **投屏文件**　从 [scrcpy 3.3.3 的发布页](https://github.com/Genymobile/scrcpy/releases/tag/v3.3.3) 下载 `scrcpy-server-v3.3.3`，保留文件名，放在 Mac 的 `~/Library/Caches/paseo-simulator/` 目录下。可在访达按 ⇧⌘G 前往 `~/Library/Caches/`，没有 `paseo-simulator` 时新建该文件夹。插件在开始投屏时校验文件并将它临时传入所选手机。
- **手机**　打开「设置 → 关于手机」，连续点按「版本号」7 次，按提示解锁。回到设置搜索「开发者选项」。部分机型把版本号放在「软件信息」里。已开启的用户可跳过这一步。[查看各机型的设置路径](https://developer.android.com/studio/debug/dev-options?hl=zh-cn)

### 用 USB 连接

适用于 Android 5.0 及以上手机。请使用能传输数据的 USB 线。

1. 在手机「开发者选项」打开「USB 调试」，用数据线连接运行 Paseo 的 Mac。
2. 解锁手机。出现「允许 USB 调试」时，确认是自己信任的电脑再点「允许」。
3. 在插件的「连接真机 → USB」点「刷新设备」，在「真机」下选择手机，点「开始投屏」。

### 用 Wi-Fi 扫码配对

手机需运行 Android 11 或更高版本。手机和 Mac 要连接同一 Wi-Fi，且网络允许设备互相访问。首次无线配对无需插线。

1. 在手机「开发者选项」打开「无线调试」，点进该设置页。
2. 在插件点「连接真机 → 无线配对」。Mac 会显示一张有效期为 90 秒的二维码，请勿转发。过期后可点「重新生成二维码」。
3. 在手机的「无线调试」页面点「使用二维码配对设备」，用这里打开的扫码器扫描 Mac 上的二维码。
4. 插件会尝试连接已配对的手机。回到设备列表后，在「真机」下选中手机，点「开始投屏」。如果进入「无线连接」，按下方步骤手动连接。

### 扫码不便时，用六位码配对

1. 在插件「无线配对」下点「改用六位配对码」。
2. 在手机「无线调试」中点「使用配对码配对设备」，保持弹窗打开。
3. 把弹窗中的 IPv4 地址和端口一起填入「配对地址」，再输入六位配对码，点「配对」。接下来进入「无线连接」。

### 手机已配对，如何再次连接

保持手机「无线调试」开启，在插件的「无线连接」点「刷新设备」。若列表中仍没有手机，重新打开「无线连接」，填写手机**无线调试主页**上的地址，点「连接」。随后在「真机」下选择手机，点「开始投屏」。

| 插件中的输入框 | 在手机哪里找 | 格式示例 |
| --- | --- | --- |
| 配对地址 | 「使用配对码配对设备」弹窗 | `192.168.1.8:37123` |
| 连接地址 | 「无线调试」主页的「IP 地址和端口」 | `192.168.1.8:42151` |

两个端口通常不同，请以手机当前显示的值为准。配对成功后，除非在手机上取消配对或撤销授权，通常无需重新配对。

### 连不上时先检查

| 现象 | 处理方法 |
| --- | --- |
| 找不到本机 ADB | 确认安装位置，按下方「本机 ADB」设置路径，再刷新设备。 |
| USB 没有弹出授权提示 | 解锁手机，确认已打开 USB 调试，换一根支持数据传输的线或换一个 USB 口再试。 |
| 扫码后一直等待 | 确认两端在同一网络，检查 Mac 是否允许本地网络访问。部分访客网络会隔离设备。也可改用六位码并手填连接地址。 |
| 手机未出现在「真机」中 | 在运行 Paseo 的 Mac 上执行 `adb devices -l`。显示 `device` 时刷新列表，`unauthorized` 时在手机确认授权，`offline` 时重新插线或查看新的无线连接端口。 |
| 能选手机但投屏报错 | 检查 `~/Library/Caches/paseo-simulator/scrcpy-server-v3.3.3` 的位置和版本。若能看到画面却无法点击，部分机型还需在开发者选项里打开「USB 调试（安全设置）」并重启手机，详见 [scrcpy 控制要求](https://github.com/Genymobile/scrcpy/blob/v3.3.3/README.md#prerequisites)。 |

「断开预览」只停止投屏。要解除电脑的无线配对，请在手机「无线调试 → 已配对的设备」里选中电脑并取消配对。USB 调试授权可在开发者选项中撤销。[查看 Android 官方连接说明](https://developer.android.com/tools/adb?hl=zh-cn)

## 本机 ADB

插件不携带、不下载 ADB。使用运行 Paseo 服务的电脑上的 ADB 服务，默认地址为 `127.0.0.1:5037`。可通过 `ADB_SERVER_SOCKET` 或 `ANDROID_ADB_SERVER_PORT` 指定本机端点。

服务未启动时，插件调用用户已安装的 `adb start-server`。可在 Paseo 服务进程环境中将 `PASEO_ADB` 设为可执行文件的绝对路径，例如 `/opt/homebrew/bin/adb`。未指定时依次查找 `ANDROID_HOME`、`ANDROID_SDK_ROOT`、`~/Library/Android/sdk` 的 `platform-tools`，再查找 Homebrew 和 `PATH`。真机无需安装 Android Emulator 或创建虚拟设备。

## 模拟器和操作

打开标签只读取设备列表。优先复用现有设备，选择后点「连接」或「启动并连接」。没有可用模拟器时，点「创建并启动」会用已安装的系统镜像创建一台，保留数据供下次使用。

画面支持点击、长按和拖动。顶部有设备切换、主屏幕、截图和 Android 返回键。模拟器和 Android 真机的「更多」内有应用切换、锁屏、音量和断开预览。隐藏标签会释放视频流，断开预览不会关闭模拟器。工具栏截图由桌面端保存为 PNG。

## iPhone Agent 权限

真机默认关闭。投屏后选择「更多 → 允许本工作区 Agent 控制」，支持插件工具的前台会话才能使用 `iphone_control`。该工具只操作当前工作区中明确授权的 iPhone，不控制 iOS 模拟器。若有多台 iPhone 同时授权，先关闭其他设备的授权。

先用 `observe` 读取可见控件及中心坐标，再用 `tap`、`swipe`、`key` 或 `type` 操作。控件内容可能包括私人信息。输入文字时，驱动可能暂时使用手机剪贴板并尝试恢复。不要让 Agent 输入密码或验证码。可随时在「更多」停止授权或断开预览。

## Android Agent 权限

支持插件工具的前台工作区会话可使用 `android_control`。确认是模拟器后默认启用。真机默认关闭，需要在本次投屏的「更多」中选择「允许本工作区 Agent 控制」。只在信任工作区内的 Agent 时开启。授权期间该工作区内可用此工具的 Agent 能读取屏幕并操作设备。

- 按照 [Android 控制 Skill](https://github.com/zwmmm/paseo-simulator/blob/main/skills/paseo-android-control/SKILL.md) 先用 `connect` 说明目标，再根据返回的控件操作。纯查看任务可加 `read_only`。工具支持点击、长按、双指缩放、拖动、中文输入、条件批处理、等待和列表续读。手动与 Agent 操作共用投屏的 scrcpy 通道。中文和特殊字符可能覆盖手机剪贴板。
- 可按应用读取 logcat 和崩溃记录。网络排障只看应用写入日志的内容，无需导出文件、设置代理或安装证书。日志、控件和截图可能含有隐私数据。
- 可通过交换目录收发文件、安装测试 APK、停止或卸载应用。卸载可能删除应用数据。屏幕旋转、主题、折叠状态和应用语言会在释放时尝试恢复。仅模拟器支持设置定位，可能保留上次坐标。
- `task_run` 使用当前工作区的前台 Agent 开一个可见任务，沿用发起会话的模型。可查询、等待、补充指令或中止。只允许发起会话管理本次授权内创建的任务。
- `release` 结束当前任务，可导出临时 HTML 和 JSON 摘要。`handoff` 交给用户并停止授权。多台设备同时授权时拒绝操作。撤销授权或结束预览会清除插件的本机临时文件，已传到手机的文件会保留。

## 运行环境

- macOS、Paseo 0.21.0 或更高版本，桌面端需支持 WebCodecs 的 H.264 解码。
- Android 需安装 [SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools)。使用模拟器还需安装 Android Emulator 和匹配电脑架构的手机镜像。
- iOS 模拟器需 Apple Silicon Mac、Xcode 和 iOS 运行时。将 [Baguette 0.6.0](https://github.com/tddworks/baguette/releases/tag/v0.6.0) 的 macOS arm64 发行包解压到服务账号的 `~/Library/Caches/paseo-simulator/baguette-0.6.0/`，保留 `Baguette` 可执行文件及同目录资源。
- iPhone 真机需桌面端支持 HEVC 硬件解码。Mac 首次安装或清理缓存后，在插件目录运行 `sh server/iphone/build.sh`。构建需要 Go 1.27.3 或更新版本及网络连接。脚本校验指定版本的 Pinky 源码、运行测试，将连接程序和许可证放到 `~/Library/Caches/paseo-simulator/`。运行时无需 Go 或 Pinky 桌面应用。

## 数据去向

实时画面经 Paseo 服务传到桌面客户端。Agent 的提示词和工具结果可能发送给当前配置的模型服务商，其中可能包含界面文字、截图、日志和文件内容。建议使用测试账号，密码和验证码由你亲自输入。通过 Git 安装时需要 Git 和 npm，安装过程按锁文件准备 JavaScript 依赖。iPhone 真机支持仍处于实验阶段。
