# Paseo Simulator

在 Mac 上边写代码边操作 Android 和 iOS 模拟器与真机。让 Agent 在 Android 上复现问题、查看应用日志，再按相同步骤验证修复。

**打开入口**　Paseo 桌面版 → 工作区右栏 **＋** → **Android 模拟器** 或 **iOS 模拟器**。真机也从这两个面板进入。也可以在命令中心搜索 `Android` 或 `iOS`，选择「打开 Android 模拟器」或「打开 iOS 模拟器」。

[安装与连接](#安装与连接) · [中文设置指南](OVERVIEW.zh-CN.md) · [Android Skill](skills/paseo-android-control/SKILL.md) · [English setup and permissions](OVERVIEW.md)

## 从复现到复测

以订单请求超时为例。点击图片查看大图。入口、测试应用和日志为示意，设备画面来自项目截图。

| [![点击重试后仍然超时](assets/gallery/01-retry.jpg)](assets/gallery/01-retry.jpg) | [![工作区右栏点加号打开模拟器](assets/gallery/02-open.jpg)](assets/gallery/02-open.jpg) | [![Android 和 iOS 模拟器与真机](assets/gallery/03-devices.jpg)](assets/gallery/03-devices.jpg) |
|:---:|:---:|:---:|
| [![实时视频流与触控](assets/gallery/04-stream.jpg)](assets/gallery/04-stream.jpg) | [![Skill 与设备控制工具](assets/gallery/05-tools.jpg)](assets/gallery/05-tools.jpg) | [![Agent 读屏、点击并等待结果](assets/gallery/06-control.jpg)](assets/gallery/06-control.jpg) |
| [![按应用筛选超时日志](assets/gallery/07-logs.jpg)](assets/gallery/07-logs.jpg) | [![修复后重复操作验证结果](assets/gallery/08-retest.jpg)](assets/gallery/08-retest.jpg) | [![Paseo Simulator](assets/gallery/09-simulator.jpg)](assets/gallery/09-simulator.jpg) |

## 安装与连接

在运行 Paseo 服务的 Mac 上启用插件，并准备 Git 和 npm。插件以服务账号的权限运行，安装前请检查源码。当前分支要求 Paseo 0.21.0 或更高版本。下面固定安装的 `v0.1.1` 标签要求 Paseo 0.22.2 或更高版本。

```sh
paseo plugin add git:zwmmm/paseo-simulator --ref v0.1.1
paseo plugin ls paseo-simulator
```

安装时按锁文件准备 JavaScript 依赖。插件不附带 ADB、系统镜像或平台投屏程序。按[设备设置指南](OVERVIEW.zh-CN.md)准备需要的平台即可。

| 设备 | 运行条件 | 打开面板后 |
| --- | --- | --- |
| Android 模拟器 | SDK Platform-Tools、scrcpy-server 3.3.3、Android Emulator 和匹配的系统镜像 | 选已有设备，点「连接」或「启动并连接」。没有设备时可「创建并启动」 |
| Android 真机 | Platform-Tools、scrcpy-server 3.3.3。USB 支持 Android 5.0+，无线调试需 Android 11+ | 点击顶部设备名 →「连接真机」，可用 USB、无线扫码、六位码配对或手动输入连接地址。选中真机后点「开始投屏」 |
| iOS 模拟器 | Apple Silicon Mac、Xcode、iOS 运行时和 Baguette 0.6.0 | 连接或启动已有设备，也可用本地运行时创建并启动 |
| iPhone 真机（实验性） | iOS 27+、Xcode 27+、开发者模式、开发者磁盘映像、Mac 端投屏程序和 HEVC 硬件解码 | 在「连接真机」查看准备步骤。首次用 USB 配对并信任电脑，刷新后选择真机并「开始投屏」。已配对且可被发现时可用同一网络连接 |

## 工作区功能

- **设备管理**　两个平台各有独立标签和设备选择器，支持刷新、切换设备和工作区分栏。打开标签只读取设备列表。新建的模拟器会保留数据，供下次使用。
- **实时投屏与交互**　设备持续传输视频流，桌面端解码显示，无需反复截图刷新。可点击、长按、滑动和拖动。Android 与 iOS 模拟器使用 H.264，iPhone 真机需要 HEVC 硬件解码。
- **工具栏**　回到主屏、预览并保存 PNG 截图。Android 还可返回上一级。Android 设备与 iOS 模拟器可切换应用、锁屏或唤醒、调节音量。iOS 模拟器还可切换静音。
- **预览管理**　隐藏标签会释放视频流，返回时重新连接。「更多 → 断开预览」只停止投屏，不关闭模拟器，也不会解除无线配对。

## 让 Agent 测试手机

在支持插件工具的前台会话中保持目标预览可见。已确认的 Android 模拟器默认允许控制。真机每次投屏后都要在「更多 → 允许本工作区 Agent 控制」中授权。同一平台只保留一台已授权设备。可随时选择「停止 Agent 控制」或断开预览。

### Android 模拟器与真机

[`paseo-android-control` Skill](skills/paseo-android-control/SKILL.md) 指导 Agent 使用 `android_control`。例如，在测试应用打开订单详情后，可以这样提问：

> 点击一次「重试」，等页面返回结果。如果仍然超时，查看该应用最近十分钟的警告，再检查崩溃记录。列出复现步骤、实际结果和相关日志，隐藏个人信息。修复后按相同步骤复测。

| 能力 | 工具操作 |
| --- | --- |
| 连接与检查 | `connect` 说明任务，可限制应用或设为只读。用 `observe` 读取控件、文字与坐标，`screenshot` 保存画面 |
| 交互 | `tap` 点击、连点或长按，`type` 输入文字，`swipe` 滑动，`drag` 拖动，`pinch` 双指缩放，`key` 发送按键 |
| 自动化 | `wait_for` 等待控件，`read_list` 滚动读取并续读列表，`batch` 按条件执行最多 50 步 |
| 应用测试 | `apps` 查找应用，`launch` 按名称、包名或应用链接启动，可指定语言与地区。`app` 安装测试 APK、停止或卸载应用 |
| 日志与崩溃 | `logs` 按应用、时间、级别和关键词筛选 logcat，查看崩溃与无响应记录。只能看到应用已写入的内容 |
| 设备环境 | `device` 查看设备信息，测试明暗主题、屏幕方向、折叠状态和模拟器定位。支持尝试恢复设置，模拟定位可能保留最后的坐标 |
| 文件交换 | `files` 列出交换目录、上传内容、向手机推送文件或拉回本机 |
| 前台任务 | `task_run` 在当前工作区启动可见任务。通过 `task_list`、`task_status`、`task_wait`、`task_steer`、`task_cancel` 列出、查询、等待、补充要求或中止任务 |
| 接管与结束 | `handoff` 交还用户并撤销授权。`release` 结束任务，可导出临时 HTML 和 JSON 摘要 |

### iPhone 真机

`iphone_control` 仅操作当前工作区已授权的 iPhone 真机。用 `observe` 获取可见控件及坐标，再用 `tap`、`swipe`、`key` 或 `type` 点击、滑动、发送按键或输入文字。iOS 模拟器支持手动交互，不由该工具控制。

## 测试数据与权限

实时画面通过 Paseo 服务传到桌面。Agent 的工具结果可能发给当前模型服务商，包括界面文字、截图、日志和文件内容。请使用测试账号，密码和验证码交由本人输入。文字输入可能使用剪贴板，卸载应用可能删除数据，推送到手机的文件在断开后仍可能保留。

## English quick start

In Paseo Desktop on macOS, click **+** in the workspace’s right sidebar and choose **Android 模拟器** or **iOS 模拟器**. You can also search for Android or iOS in the Command Center. Select an emulator, simulator or physical phone, then connect or start mirroring. The panel controls are in Simplified Chinese.

[Device setup](OVERVIEW.md#device-setup) · [Agent access and data](OVERVIEW.md#access-and-data) · [Android panel screenshot](assets/android-preview.png)
