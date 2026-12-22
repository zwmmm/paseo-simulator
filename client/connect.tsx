import { useState } from "react";
import { ActivityIndicator, Image, Pressable, Text, TextInput, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { qrPair, wifi, type QrEvent } from "../shared/contracts";

const modes = ["USB", "无线配对", "无线连接"] as const;
const steps = {
  USB: [
    "手机需运行 Android 5.0 或更高版本。打开「开发者选项 → USB 调试」。",
    "用支持数据传输的 USB 线连接 Mac。解锁手机，确认是这台电脑后点「允许」。",
    "点「刷新设备」，在「真机」下选中手机，再点「开始投屏」。",
  ],
  无线配对: [
    "手机需运行 Android 11 或更高版本，并与 Mac 连接同一 Wi-Fi。",
    "打开「开发者选项 → 无线调试」，点「使用配对码配对设备」。",
    "保持弹窗打开，填写弹窗里的 IP 地址、配对端口和六位配对码。点「配对」进入无线连接。",
  ],
  无线连接: [
    "Android 11 及以上手机与 Mac 连接同一 Wi-Fi，保持「无线调试」开启。首次使用先选「无线配对」，已配对可点「刷新设备」。",
    "若未找到手机，填入「无线调试」主页的 IP 地址和连接端口，点「连接」。不要用配对弹窗里的端口。",
    "在「真机」下选中手机，点「开始投屏」。",
  ],
};

type QrProps = { theme: PluginTheme; connected: () => void; paired: () => void; retry: () => void };
function QrPairing({ theme, connected, paired, retry }: QrProps) {
  const c = theme.colors,
    fontSize = theme.fontSize?.sm ?? 12;
  const help = { fontSize, lineHeight: fontSize + 7, color: c.foregroundMuted };
  const [event, setEvent] = useState<QrEvent>();
  const status = useSubscription(qrPair, {}, (next) => {
    if (next.state === "connected") connected();
    else if (next.state === "paired") paired();
    else setEvent(next);
  });
  const failure =
    event?.state === "expired"
      ? "二维码已过期。"
      : status.status === "error"
      ? status.error.message
      : status.status === "closed"
      ? "扫码已结束。"
      : "";
  if (failure)
    return (
      <>
        <Text style={help}>{failure}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={retry}
          style={{ backgroundColor: c.foreground, padding: 8, borderRadius: 8 }}
        >
          <Text style={{ fontSize, color: c.surface0, textAlign: "center" }}>重新生成二维码</Text>
        </Pressable>
      </>
    );
  if (event?.state !== "waiting")
    return (
      <View style={{ alignItems: "center", gap: 6, paddingVertical: 10 }}>
        <ActivityIndicator size="small" color={c.foregroundMuted} />
        <Text style={help}>{event?.state === "pairing" ? "已扫码，正在配对并连接…" : "正在生成二维码…"}</Text>
      </View>
    );
  return (
    <>
      <Text style={help}>
        让 Android 11 及以上手机与 Mac 连接同一 Wi-Fi。打开「开发者选项 →
        无线调试」，点「使用二维码配对设备」扫描下方二维码。
      </Text>
      <Image
        source={{ uri: event.src }}
        accessible
        accessibilityLabel="Android 无线调试配对二维码"
        resizeMode="contain"
        style={{ alignSelf: "center", width: 180, height: 180, borderRadius: 8 }}
      />
      <Text style={{ ...help, textAlign: "center" }}>等待扫码 · 90 秒内有效</Text>
      <Text style={help}>仅供自己的手机扫描。配对后在「真机」下选择手机，点「开始投屏」。</Text>
    </>
  );
}

type ConnectProps = { theme: PluginTheme; refresh: () => void };

export function ConnectIphone({ theme, refresh }: ConnectProps) {
  const c = theme.colors;
  const fontSize = theme.fontSize?.sm ?? 12;
  const help = { fontSize, color: c.foregroundMuted, lineHeight: fontSize + 7 };
  return (
    <View style={{ padding: 5, gap: 8 }}>
      <Text style={help}>连接 iPhone · iOS 27 及以上</Text>
      <Text selectable style={help}>
        在运行 Paseo 的 Mac 上安装并打开一次 Xcode 27 或更新版本，完成开发者组件安装。手机无需安装助手。
      </Text>
      <View style={{ height: 1, backgroundColor: c.border }} />
      {[
        "用 USB 数据线连接 iPhone，解锁后确认「信任此电脑」。在 Xcode → Open Developer Tool → Device Hub 选中它，按提示点「Pair」。",
        "在「设置 → 隐私与安全性」开启「开发者模式」，重启后解锁并确认开启。",
        "点「刷新设备」，在「真机」下选中 iPhone，再点「开始投屏」。已信任并能被 Mac 无线发现的设备也会出现在列表中。",
      ].map((step, index) => (
        <Text key={step} selectable style={help}>
          <Text style={{ color: c.foreground, fontWeight: "600" }}>{index + 1}　</Text>
          {step}
        </Text>
      ))}
      <Pressable
        accessibilityRole="button"
        onPress={refresh}
        style={{ borderRadius: 8, padding: 8, backgroundColor: c.foreground }}
      >
        <Text style={{ color: c.surface0, fontSize, textAlign: "center" }}>刷新设备</Text>
      </Pressable>
    </View>
  );
}

export function Connect({ theme, refresh }: ConnectProps) {
  const c = theme.colors,
    fontSize = theme.fontSize?.sm ?? 12;
  const connect = useRpc(wifi);
  const [mode, setMode] = useState<(typeof modes)[number]>("USB");
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [useCode, setUseCode] = useState(false);
  const [paired, setPaired] = useState(false);
  const [attempt, retry] = useState(0);
  const pairing = mode === "无线配对";
  const scan = pairing && !useCode;
  function switchMode(next: typeof mode, justPaired = false) {
    setPaired(justPaired);
    setMode(next);
    setUseCode(false);
    setCode("");
    setAddress("");
    setError("");
  }
  async function submit() {
    if (mode === "USB") {
      refresh();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await connect({ address: address.trim(), ...(pairing ? { code } : {}) });
      if (pairing) switchMode("无线连接", true);
      else refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setCode("");
      setBusy(false);
    }
  }
  const help = { fontSize, lineHeight: fontSize + 7, color: c.foregroundMuted };
  const field = {
    fontSize,
    padding: 8,
    backgroundColor: c.surface1,
    color: c.foreground,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 7,
  };
  return (
    <View style={{ padding: 5, gap: 8 }}>
      <Text style={{ color: c.foregroundMuted, fontSize }}>连接真机</Text>
      <View
        style={{ flexDirection: "row", gap: 3, padding: 3, borderRadius: 9, backgroundColor: c.surface1 }}
      >
        {modes.map((label) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: label === mode }}
            disabled={busy}
            key={label}
            onPress={() => switchMode(label)}
            style={{
              flex: 1,
              paddingVertical: 6,
              borderRadius: 7,
              backgroundColor: label === mode ? c.surface2 : undefined,
            }}
          >
            <Text style={{ color: c.foreground, textAlign: "center", fontSize }}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <Text selectable style={help}>
        <Text style={{ color: c.foreground, fontWeight: "600" }}>电脑　</Text>
        在运行 Paseo 服务的 Mac 上安装 Android SDK Platform-Tools（含 adb），按插件说明放好投屏文件
        scrcpy-server 3.3.3。
      </Text>
      <Text selectable style={help}>
        <Text style={{ color: c.foreground, fontWeight: "600" }}>手机　</Text>
        在「设置 → 关于手机」连点「版本号」7 次，再回到设置搜索「开发者选项」。
      </Text>
      <View style={{ height: 1, backgroundColor: c.border }} />
      {scan ? (
        <QrPairing
          key={attempt}
          theme={theme}
          connected={refresh}
          paired={() => switchMode("无线连接", true)}
          retry={() => retry((i) => i + 1)}
        />
      ) : (
        <>
          {steps[mode].map((step, i) => (
            <Text key={i} selectable style={help}>
              <Text style={{ color: c.foreground, fontWeight: "600" }}>{i + 1}. </Text>
              {paired && i === 0 ? "配对成功。保持手机的「无线调试」开启，先点「刷新设备」。" : step}
            </Text>
          ))}
          {mode !== "USB" && (
            <TextInput
              accessibilityLabel={pairing ? "IP 地址和配对端口" : "IP 地址和连接端口"}
              maxLength={64}
              autoCorrect={false}
              autoCapitalize="none"
              style={field}
              value={address}
              onChangeText={setAddress}
              placeholder={pairing ? "配对地址，如 192.168.1.8:37123" : "连接地址，如 192.168.1.8:42151"}
              placeholderTextColor={c.foregroundMuted}
            />
          )}
          {pairing && (
            <TextInput
              accessibilityLabel="配对码"
              secureTextEntry
              autoComplete="off"
              keyboardType="number-pad"
              maxLength={6}
              style={field}
              value={code}
              onChangeText={setCode}
              placeholder="六位配对码"
              placeholderTextColor={c.foregroundMuted}
            />
          )}
          {!!error && <Text style={{ fontSize, color: c.statusDanger }}>{error}</Text>}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={submit}
            style={{ borderRadius: 8, padding: 8, backgroundColor: c.foreground }}
          >
            <Text style={{ color: c.surface0, fontSize, textAlign: "center" }}>
              {busy ? "正在处理…" : mode === "USB" ? "刷新设备" : pairing ? "配对" : "连接"}
            </Text>
          </Pressable>
        </>
      )}
      {pairing && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => {
            setCode("");
            setAddress("");
            setError("");
            setUseCode(!useCode);
          }}
          style={{ backgroundColor: c.surface1, padding: 8, borderRadius: 8 }}
        >
          <Text style={{ color: c.foreground, fontSize, textAlign: "center" }}>
            {scan ? "改用六位配对码" : "改用二维码配对"}
          </Text>
        </Pressable>
      )}
      {mode === "无线连接" && (
        <Pressable disabled={busy} onPress={refresh} accessibilityRole="button">
          <Text style={{ color: c.foreground, fontSize, textAlign: "center", padding: 4 }}>刷新设备</Text>
        </Pressable>
      )}
    </View>
  );
}
