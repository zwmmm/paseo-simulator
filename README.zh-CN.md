# Paseo Simulator

[English](README.md) · **简体中文**

在 macOS 的 Paseo 桌面版里，边写代码边操作 Android 模拟器、iOS 模拟器和真机。让 Agent 复现 Android 问题、检查应用日志，再用相同的步骤验证修复。

在工作区右栏点击「+」，选择「Android 模拟器」或「iOS 模拟器」。真机也从对应面板连接。还可以在命令中心搜索 Android 或 iOS。

[安装](#安装) · [设备配置](OVERVIEW.zh-CN.md) · [Android 控制技能](skills/paseo-android-control/SKILL.md)

[![复现订单超时并验证修复](assets/simulator.png)](assets/simulator.mp4)

[观看 42 秒中文演示](assets/simulator.mp4)

## 从复现到复测

示例中，Agent 在 Android 测试应用中点击「重试」，从日志确认请求在 10 秒后超时。修复后，重复相同步骤，订单加载成功。以下均为分镜插图。 点击插图可放大。

| [![点击重试后请求仍然超时](assets/gallery/01-retry.jpg)](assets/gallery/01-retry.jpg) | [![从工作区右栏打开模拟器](assets/gallery/02-open.jpg)](assets/gallery/02-open.jpg) | [![在 Mac 上测试 Android 和 iOS 设备](assets/gallery/03-devices.jpg)](assets/gallery/03-devices.jpg) |
|:---:|:---:|:---:|
| [![在实时画面上滑动和点击](assets/gallery/04-stream.jpg)](assets/gallery/04-stream.jpg) | [![技能指导测试，工具执行操作](assets/gallery/05-tools.jpg)](assets/gallery/05-tools.jpg) | [![Agent 找到重试按钮并等待结果](assets/gallery/06-control.jpg)](assets/gallery/06-control.jpg) |
| [![从应用日志确认十秒超时](assets/gallery/07-logs.jpg)](assets/gallery/07-logs.jpg) | [![修复后重复测试，订单加载成功](assets/gallery/08-retest.jpg)](assets/gallery/08-retest.jpg) | [![Paseo Simulator](assets/gallery/09-simulator.jpg)](assets/gallery/09-simulator.jpg) |

## 安装

在运行 Paseo 服务的 Mac 上开启插件功能，安装 Git 和 npm。插件使用服务账号的权限运行，安装前请检查源码。Paseo Simulator v0.1.5 要求 Paseo 0.21.0 或更高版本。

```sh
paseo plugin add git:zwmmm/paseo-simulator --ref v0.1.5
paseo plugin ls paseo-simulator
```

安装时按锁文件准备 JavaScript 依赖。按需准备以下设备工具，下载地址、文件位置和构建步骤见[配置指南](OVERVIEW.zh-CN.md)。

| 设备 | 运行条件 | 连接方式 |
| --- | --- | --- |
| Android 模拟器 | SDK Platform-Tools、scrcpy-server 3.3.3、Android Emulator 和匹配的系统镜像 | 启动或连接已有设备，也可从镜像创建 |
| Android 真机 | Platform-Tools 和 scrcpy-server 3.3.3。USB 需 Android 5.0+，无线调试需 Android 11+ | 从设备菜单连接真机，使用 USB 或 Wi-Fi 扫码、六位码配对。发现失败时手动输入连接地址，选中手机后开始投屏 |
| iOS 模拟器 | Apple 芯片的 Mac、Xcode、iOS 运行时和 Baguette 0.6.0 | 启动或连接已有设备，也可用已安装的运行时创建 |
| iPhone（实验性） | iOS 27+、Xcode 27+、开发者模式、开发者磁盘映像、Mac 连接程序和 HEVC 硬件解码 | 通过 USB 配对并信任 Mac，刷新并选择手机投屏。已配对且可发现时也可在同一网络连接 |

## 工作区操作

- **选择设备**。两个平台有独立标签，可刷新、切换或分栏。打开面板只列出设备。新建的虚拟设备会保留数据。
- **操作画面**。在视频上点击、长按、滑动或拖动。Android 和 iOS 模拟器使用 H.264，iPhone 真机使用 HEVC 硬件解码。
- **工具栏**。回到主屏幕、预览截图或保存 PNG。Android 支持返回。Android 和 iOS 模拟器还可切换应用、锁屏、唤醒、调音量。iOS 模拟器可切换静音。
- **断开预览**。隐藏标签会释放视频流，返回时重新连接。断开预览会保留运行中的虚拟设备和无线配对。

## 让 Agent 测试

预览可见时，当前工作区内支持插件工具的前台 Agent 默认可控制 Android 模拟器、Android 真机和 iPhone。同一平台请只保留一台设备的预览。选择「更多 → 断开预览」即可停止控制。

### Android 模拟器和真机

[Android 控制技能](skills/paseo-android-control/SKILL.md) 指导 Agent 使用 `android_control`。Android 和 iPhone 都可用 `{"action":"tap","help":true}` 查询参数，不会操作设备。执行时用 `{"action":"tap","args":{"x":120,"y":340}}`。旧版平铺参数仍可用，请勿混用两种格式。

在测试应用打开订单详情页后，可以这样提问。

> 点一次「重试」并等待结果。如果再次超时，检查这个应用最近十分钟的警告和崩溃记录。报告操作步骤、实际结果和相关日志，隐去个人信息。等我修复后，再按相同步骤测试。

| 任务 | 操作 |
| --- | --- |
| 连接和观察 | 用 `connect` 说明目标，可限制应用或设为只读。用 `observe` 读取控件、文字和坐标，用 `screenshot` 截屏。 |
| 交互 | `tap` 支持点击、连点和长按。用 `type` 输入文字，`key` 发送按键，`swipe`、`drag`、`pinch` 滑动、拖动和缩放。 |
| 自动化 | `wait_for` 等待控件，`read_list` 滚动续读，`batch` 最多执行 50 个条件步骤。 |
| 测试应用 | `apps` 列出应用，`launch` 按名称、包名或链接启动，可指定语言和地区。`app` 安装测试 APK、停止或卸载应用。 |
| 排障 | `logs` 按应用、时间、级别和关键词筛选日志，查看崩溃和无响应记录。请求详情取决于应用写入的日志。 |
| 测试环境 | `device` 查看设备、调整主题、旋转、折叠状态或模拟器定位。释放时会尝试恢复设置，定位可能保留。 |
| 文件 | `files` 列出交换目录，上传、推送或拉取文件。 |
| 前台任务 | `task_run` 启动可见任务，用 `task_list`、`task_status`、`task_wait`、`task_steer` 和 `task_cancel` 查看、等待、补充指令或取消。 |
| 结束 | `handoff` 交还控制权，Agent 需等到重新连接预览后才能操作。`release` 结束任务，可导出临时 HTML 和 JSON 摘要。 |

### iPhone 真机

`iphone_control` 仅操作当前工作区正在投屏的 iPhone。用 `observe` 读取可见控件和坐标，再用 `tap`、`swipe`、`key` 或 `type` 操作。iOS 模拟器仅支持手动操作。

## 测试数据和权限

画面经 Paseo 服务传到桌面端。工具返回的文字、截图、日志和文件内容可能发送给配置的模型服务商。请使用测试账号，亲自输入密码和验证码。

输入文字可能改变剪贴板，卸载可能删除应用数据，传入设备的文件可能在断开后保留。详见[数据去向](OVERVIEW.zh-CN.md#数据去向)。
