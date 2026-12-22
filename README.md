# Paseo Simulator

Control an Android emulator, an iOS simulator or a connected phone from a Paseo workspace on macOS. The panels have independent device selectors and work with Paseo split views. The panel controls are in Simplified Chinese.

[Setup and permissions](OVERVIEW.md) · [中文连接指南](OVERVIEW.zh-CN.md) · [Android Agent Skill](skills/paseo-android-control/SKILL.md)

## Install from Git

Use Paseo 0.22.2 or later with plugins enabled. Git and npm must be available to the daemon. Review the source before installation. Paseo plugins run with the daemon user's permissions.

```sh
paseo plugin add git:zwmmm/paseo-simulator --ref v0.1.1
paseo plugin ls paseo-simulator
```

The installation prepares the locked JavaScript dependencies. Follow the [device setup guide](OVERVIEW.md#device-setup) for the platform you use. Supply your own Android SDK or Xcode and the corresponding mirroring tool. No ADB executable is bundled.

Open the Command Center and search for Android or iOS. Choose an existing device or create an emulator from an installed system image. Use the camera button for a screenshot and the three-dot menu to disconnect.

![Android emulator in a Paseo workspace panel](assets/android-preview.png)
