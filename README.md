# Paseo Simulator

**English** · [简体中文](README.zh-CN.md)

Control Android emulators, iOS simulators and physical phones alongside your code in Paseo Desktop on macOS. Ask an agent to reproduce an Android bug, inspect app logs and repeat the same steps after a fix.

**Open the panel** in your workspace by clicking **+** in the right sidebar and choosing **Android Simulator** or **iOS Simulator**. Use the same panels for physical phones. You can also search for `Android` or `iOS` in the Command Center. The controls are in Simplified Chinese.

[Installation](#installation) · [Device setup](OVERVIEW.md#device-setup) · [Android agent skill](skills/paseo-android-control/SKILL.md)

[![Reproduce an order timeout and verify the fix](assets/en/simulator.png)](assets/en/simulator.mp4)

[Watch the 42-second demo](assets/en/simulator.mp4)

## From bug report to retest

In this illustrated example, the agent taps Retry in an Android test app. The logs show a ten-second timeout. After the fix, the same steps load the order. Click any illustration to enlarge it.

| [![The request times out again after a retry](assets/en/gallery/01-retry.jpg)](assets/en/gallery/01-retry.jpg) | [![Open the panel with the plus button in the right sidebar](assets/en/gallery/02-open.jpg)](assets/en/gallery/02-open.jpg) | [![Android and iOS virtual and physical devices](assets/en/gallery/03-devices.jpg)](assets/en/gallery/03-devices.jpg) |
|:---:|:---:|:---:|
| [![Swipe and tap on a live video stream](assets/en/gallery/04-stream.jpg)](assets/en/gallery/04-stream.jpg) | [![How the skill guides the agent through device tools](assets/en/gallery/05-tools.jpg)](assets/en/gallery/05-tools.jpg) | [![The agent finds Retry, taps it and waits for the result](assets/en/gallery/06-control.jpg)](assets/en/gallery/06-control.jpg) |
| [![Filter app logs for timeouts](assets/en/gallery/07-logs.jpg)](assets/en/gallery/07-logs.jpg) | [![Repeat the test after the fix](assets/en/gallery/08-retest.jpg)](assets/en/gallery/08-retest.jpg) | [![Paseo Simulator](assets/en/gallery/09-simulator.jpg)](assets/en/gallery/09-simulator.jpg) |

## Installation

Enable plugins and install Git and npm on the Mac running the Paseo daemon. Review the source before installing. Plugins run with the daemon user's permissions.

Paseo Simulator v0.1.5 requires Paseo 0.21.0 or later.

```sh
paseo plugin add git:zwmmm/paseo-simulator --ref v0.1.5
paseo plugin ls paseo-simulator
```

Installation uses the lockfile for JavaScript dependencies. You supply ADB, system images and mirroring tools for the platforms you use. See the [setup guide](OVERVIEW.md) for download links, file locations and build instructions.

| Device | Requirements | How to connect |
| --- | --- | --- |
| Android emulator | SDK Platform-Tools, scrcpy-server 3.3.3, Android Emulator and a compatible system image | Select an existing emulator and connect or start it. If none exists, create one from an installed image. |
| Android phone | Platform-Tools and scrcpy-server 3.3.3. USB requires Android 5.0+. Wireless debugging requires Android 11+. | Open the device menu and choose the physical phone option. Connect over USB or pair over Wi-Fi with a QR code or six-digit code. If discovery fails, enter the connection address manually. Select the phone and start mirroring. |
| iOS simulator | Apple silicon Mac, Xcode, an iOS runtime and Baguette 0.6.0 | Start or connect to an existing simulator, or create one from an installed runtime. |
| iPhone (experimental) | iOS 27+, Xcode 27+, Developer Mode, a developer disk image, the Mac bridge and hardware HEVC decoding | Pair over USB and trust the Mac. Refresh the device list, select the iPhone and start mirroring. A paired, discoverable phone can also connect over the same network. |

## Workspace controls

- **Manage devices.** Android and iOS have separate tabs and device selectors. Refresh the list, switch devices or use a split view. Opening a tab only lists devices. New virtual devices retain their data between sessions.
- **Interact with live video.** Tap, long-press, swipe and drag directly on the stream. The desktop client decodes incoming video without polling for screenshots. Android devices and iOS simulators use H.264. Physical iPhones require hardware HEVC decoding.
- **Use the toolbar.** Go Home, preview screenshots and save them as PNG files. Android also supports Back. Android devices and iOS simulators support app switching, lock and wake, and volume controls. The iOS simulator also has a mute toggle.
- **Manage previews.** Hiding a tab releases the stream. Returning reconnects it. Disconnecting the preview leaves the virtual device running and preserves wireless pairing.

## Test with an agent

Foreground agents with plugin tools in the current workspace can control Android emulators, Android phones and iPhones by default while the preview is visible. Keep only one preview per platform visible. Disconnect the preview from the three-dot menu to stop access.

### Android emulators and phones

The [`paseo-android-control` skill](skills/paseo-android-control/SKILL.md) guides the agent through the `android_control` tool. For Android and iPhone, send an action and its arguments, e.g. `{"action":"tap","args":{"x":120,"y":340}}`. To inspect fields without touching a device, send `{"action":"tap","help":true}`. Existing flat calls still work. Avoid mixing flat fields with `args`.

With the test app open on the order details screen, try this prompt.

> Tap Retry once and wait for the result. If the request times out again, check this app's warnings from the last ten minutes and look for crashes. Report the steps, actual result and relevant logs. Redact personal information. After I apply the fix, repeat the same test.

| Task | Actions |
| --- | --- |
| Connect and inspect | Start with `connect` and describe the task. Optionally restrict the app list or use read-only mode. Read controls, text and coordinates with `observe`. Capture the screen with `screenshot`. |
| Interact | Use `tap` for single taps, repeated taps or long presses. Enter text with `type`, send a `key`, or use `swipe`, `drag` and `pinch`. |
| Automate steps | Use `wait_for` to wait for controls, `read_list` to scroll and resume reading a list, and `batch` to run up to 50 conditional steps. |
| Test apps | Find installed `apps`. Use `launch` with a name, package or app link and optional language and region. Use `app` to install a test APK, stop an app or uninstall it. |
| Diagnose failures | Use `logs` to filter logcat by app, time, severity and keyword. Check crash and application-not-responding records. Request details are available only if the app logged them. |
| Change test conditions | Use `device` to inspect the device, change appearance, rotate the display, adjust fold state or set an emulator location. The tool can attempt to restore settings. The emulator may retain the last coordinates. |
| Transfer files | Use `files` to list exchange directories, upload content, push files to the device or pull them back to the Mac. |
| Run foreground tasks | Start a visible workspace task with `task_run`. Use `task_list`, `task_status`, `task_wait`, `task_steer` and `task_cancel` to list tasks, check progress, wait, add instructions or cancel. |
| Return control | Use `handoff` to return control to the user until the preview reconnects. Use `release` to finish the task and optionally export temporary HTML and JSON summaries. |

### Physical iPhones

`iphone_control` operates the iPhone being mirrored in the current workspace. Use `observe` to read visible controls and coordinates, then `tap`, `swipe`, `key` or `type` to interact. The iOS simulator supports manual interaction only.

## Test data and permissions

Live video travels through the Paseo daemon to the desktop client. Agent tool results may reach your configured model provider, including screen text, screenshots, logs and file contents. Use test accounts and enter passwords and verification codes yourself.

Text entry may use the clipboard. Uninstalling an app can delete its data. Files transferred to a device can remain there after disconnection. See [access and data](OVERVIEW.md#access-and-data) for details.
