# Paseo Simulator

**English** · [简体中文](OVERVIEW.zh-CN.md)

Paseo Simulator displays an Android emulator, an iOS simulator or a connected phone inside a workspace panel. Open the Command Center and search for Android or iOS. The two panels can sit side by side using Paseo's split view. The controls are in Simplified Chinese.

[![Reproduce an order timeout and verify the fix](assets/en/simulator.png)](assets/en/simulator.mp4)

[Watch the 42-second demo](assets/en/simulator.mp4)

In this illustrated example, the agent taps Retry in an Android test app. The logs show a ten-second timeout. After the fix, the same steps load the order.

| [![The request times out again after a retry](assets/en/gallery/01-retry.jpg)](assets/en/gallery/01-retry.jpg) | [![Open the panel with the plus button in the right sidebar](assets/en/gallery/02-open.jpg)](assets/en/gallery/02-open.jpg) | [![Android and iOS virtual and physical devices](assets/en/gallery/03-devices.jpg)](assets/en/gallery/03-devices.jpg) |
|:---:|:---:|:---:|
| [![Swipe and tap on a live video stream](assets/en/gallery/04-stream.jpg)](assets/en/gallery/04-stream.jpg) | [![How the skill guides the agent through device tools](assets/en/gallery/05-tools.jpg)](assets/en/gallery/05-tools.jpg) | [![The agent finds Retry, taps it and waits for the result](assets/en/gallery/06-control.jpg)](assets/en/gallery/06-control.jpg) |
| [![Filter app logs for timeouts](assets/en/gallery/07-logs.jpg)](assets/en/gallery/07-logs.jpg) | [![Repeat the test after the fix](assets/en/gallery/08-retest.jpg)](assets/en/gallery/08-retest.jpg) | [![Paseo Simulator](assets/en/gallery/09-simulator.jpg)](assets/en/gallery/09-simulator.jpg) |

Select a device and connect to it or start it and connect. If you have an installed system image but no virtual device, create one and start it. The device is saved for reuse. Opening a panel lists devices without starting a stream. Click, drag or hold to interact. The camera button saves a PNG on the desktop client. Hiding the tab releases the stream and leaves the virtual device running.

## Device setup

Use the desktop app with a macOS daemon running Paseo 0.21.0 or later. The client needs H.264 decoding through WebCodecs. Git installation uses npm to prepare locked JavaScript dependencies. Set up only the devices you need on the daemon Mac. Paths below are relative to that user's home directory.

- **Android** requires your own [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools). Set `PASEO_ADB` to the absolute path of adb if it is outside the SDK directories, Homebrew and PATH. The plugin starts the local ADB server if needed. Download `scrcpy-server-v3.3.3` from the [scrcpy release](https://github.com/Genymobile/scrcpy/releases/tag/v3.3.3) to `~/Library/Caches/paseo-simulator/`. The plugin checks the file digest and sends the server to the selected device for mirroring. Virtual devices also need Android Emulator and a compatible system image.
- **Android phones** need developer options and USB debugging. Connect a data cable, unlock the phone and accept the trusted Mac's debugging key. For wireless debugging on Android 11 or later, use the same local network. Choose the physical phone option in the device menu, select wireless pairing and scan the QR code in the phone's Wireless debugging settings, or enter the pairing address and six-digit code. If discovery fails, use the connection port from the main Wireless debugging page. Pairing can persist after the preview ends.
- **iOS Simulator** requires Apple silicon, Xcode and an iOS runtime. Extract the macOS arm64 [Baguette 0.6.0 release](https://github.com/tddworks/baguette/releases/tag/v0.6.0) into `~/Library/Caches/paseo-simulator/baguette-0.6.0/` with the Baguette executable and companion files together.
- **iPhone** targets iOS 27 or later. This path is experimental. It needs Xcode 27 or later, a compatible developer disk image and HEVC hardware decoding. Pair the unlocked phone with Xcode over USB, enable Developer Mode and confirm the restart. Run `sh server/iphone/build.sh` from the plugin directory with Go 1.27.3 or later. This manual step downloads and verifies a pinned [Pinky source archive](https://github.com/DIYgod/pinky/tree/09a3a9c625d2149cd3019be66772d20cbfbe1019), fetches Go dependencies and builds the Mac bridge in `~/Library/Caches/paseo-simulator/`. No companion app is required on the phone.

## Access and data

Live video travels from the device through the daemon to the Paseo client. The three-dot menu controls agent access for the current preview. Verified Android emulators enable control by default. Physical phones require an explicit grant each time. A grant applies to compatible foreground agents in the workspace. Stop access or disconnect the preview to revoke it.

The Android tool can inspect controls, send gestures and text, read app logs, transfer files, install or remove apps and start visible tasks in the workspace. The iPhone tool supports inspection, taps, swipes, keys and text entry on a connected phone. It does not operate iOS Simulator. Text input may change the clipboard. App removal can delete app data. Files copied to a phone can remain there after disconnecting.

Agent prompts and tool results, including screen content, logs and any screenshots returned to an agent, may be sent to the configured model provider. Use trusted workspaces and test accounts. Enter passwords and verification codes yourself.
