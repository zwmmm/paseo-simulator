import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import {
  type PluginWorkspacePanelProps,
  useRpc,
  useTabState,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import {
  pickApk,
  control,
  create,
  device,
  listDevices,
  type Action,
  type Device,
} from "../shared/contracts";
import { ApkPrompt, type OpenApk } from "./apk";
import { Live, type Connection } from "./live";
import { Connect, ConnectIphone } from "./connect";
import { preferredDevice } from "./devices";
import { useWindowVisible } from "./web";

type Props = PluginWorkspacePanelProps & { platform: Device["platform"]; openApk: OpenApk; previewId?: string; apkName?: string };
type Key = Exclude<Action["type"], "touch">;
const storedDevice = device.nullable();

export function SimulatorPanel({ theme, layout, host, tab, workspaceId, platform, openApk, previewId, apkName }: Props) {
  const c = theme.colors,
    android = platform === "android",
    base = theme.fontSize?.base ?? 14,
    small = theme.fontSize?.sm ?? 12;
  const title = android ? "Android" : "iOS";
  const ConnectionGuide = android ? Connect : ConnectIphone;
  const [width, setWidth] = useState(0);
  const focused = useWorkspaceLayout(workspaceId, (s) =>
    s.panes.some((p) => p.activeTabId === tab.id && (p.kind !== "explorer" || s.explorer.visible))
  );
  // Retained workspaces keep their active tab while display:none collapses its layout.
  const visible = useWindowVisible() && focused && (!previewId || width > 0);
  const list = useRpc(listDevices),
    make = useRpc(create),
    input = useRpc(control);
  const toast = useToast();
  const [saved, remember] = useTabState(tab, storedDevice, null);
  const layoutApi = useWorkspaceLayout(workspaceId);
  const pick = useRpc(pickApk);
  const [path, setPath] = useState<string | false | null>(null);
  const cancelApk = useCallback(() => setPath(null), []);
  const [active, start] = useState<Device | undefined>(() => previewId
    ? { id: previewId, name: apkName || "APK", running: true, platform }
    : undefined);
  useEffect(() => {
    if (previewId) tab.setTitle(apkName || "APK");
  }, [previewId, apkName, tab.setTitle]);
  const [link, connect] = useState<Connection>();
  const [ready, show] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [popup, setPopup] = useState<"devices" | "more" | "connect">();
  const [shot, setShot] = useState("");
  const catalog = useQuery({
    queryKey: ["paseo-simulator", host.id, platform],
    queryFn: () => list({ platform }),
    enabled: visible && !active && !previewId,
    retry: false,
    staleTime: 3000,
  });
  const devices = catalog.data?.devices ?? [];
  const hint = !android
    ? catalog.data?.iosHint
    : catalog.data?.unauthorized
    ? "手机尚未授权。请解锁手机，确认允许这台电脑调试，再刷新设备。"
    : catalog.data?.offline
    ? "设备已离线。请重新插拔数据线或检查无线调试的连接地址，再刷新设备。"
    : "";
  const sims = devices.filter((d) => !d.physical).sort((a, b) => Number(b.running) - Number(a.running));
  const phones = devices.filter((d) => d.physical);
  const selected = active ?? preferredDevice(devices, saved ?? undefined);
  const [name, os] = selected?.name.split(" · ") ?? ["选择一个设备"];
  const empty = !selected && !sims.length && !phones.length;
  const reset = useCallback(() => {
    show(false);
    connect(undefined);
    setPopup(undefined);
    setShot("");
  }, []);
  const stop = useCallback(
    (message = "") => {
      reset();
      start(undefined);
      setError(message);
    },
    [reset]
  );
  useEffect(() => {
    if (!visible) reset();
  }, [visible, reset]);
  useEffect(() => {
    if (!shot) return;
    const id = setTimeout(() => setShot(""), 4500);
    return () => clearTimeout(id);
  }, [shot]);
  function begin(d: Device) {
    reset();
    remember(d);
    setError("");
    start(d);
  }
  async function createNew() {
    if (creating) return;
    setCreating(true);
    setError("");
    try {
      begin(await make({ platform }));
    } catch (e) {
      setError(String(e));
      void catalog.refetch();
    } finally {
      setCreating(false);
    }
  }
  const send = (action: Action) => {
    if (link) void input({ session: link.session, action }).catch((e) => toast.error(String(e)));
  };
  function refresh() {
    setPopup(undefined);
    setError("");
    void catalog.refetch();
  }
  function choose(d: Device) {
    setPopup(undefined);
    if (active && (d.id === active.id || (!d.physical && active.id === "avd:" + d.name))) return;
    stop();
    remember(d);
  }
  function button(
    label: string,
    icon: string,
    fn: () => unknown,
    mode: "icon" | "row" | "main" = "icon",
    detail?: string,
    checked = false
  ) {
    const main = mode === "main",
      row = mode === "row";
    const closePreview = mode === "icon" && fn === disconnect;
    const color = main ? c.surface0 : row ? c.foreground : c.foregroundMuted;
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => {
          setPopup(undefined);
          Promise.resolve(fn()).catch((e) => toast.error(String(e)));
        }}
        style={(state) => ({
          flexDirection: "row",
          alignItems: "center",
          justifyContent: row ? "flex-start" : "center",
          gap: 8,
          minHeight: row ? 34 : 30,
          width: mode === "icon" ? 29 : undefined,
          paddingHorizontal: mode === "icon" ? 0 : 10,
          borderRadius: 7,
          backgroundColor: main
            ? c.foreground
            : state.pressed || ("hovered" in state && state.hovered)
            ? c.surface2
            : undefined,
          opacity: main && state.pressed ? 0.8 : 1,
        })}
      >
        <Icon name={icon} size={closePreview ? 20 : 16} color={color} />
        {mode !== "icon" && (
          <View style={row ? { flex: 1 } : undefined}>
            <Text style={{ color, fontSize: base, fontWeight: main ? "600" : "500" }} numberOfLines={1}>
              {label}
            </Text>
            {detail && (
              <Text style={{ color: c.foregroundMuted, fontSize: small }} numberOfLines={1}>
                {detail}
              </Text>
            )}
          </View>
        )}
        {checked && <Icon name="Check" size={15} color={c.statusSuccess} />}
      </Pressable>
    );
  }
  const key = (label: string, icon: string, type: Key, row = false) =>
    button(label, icon, () => send({ type }), row ? "row" : "icon");
  const separator = <View style={{ height: 1, backgroundColor: c.border, margin: 4 }} />;
  const muted = { fontSize: small, color: c.foregroundMuted };
  const section = (label: string, items: Device[]) =>
    items.length > 0 && (
      <View>
        <Text style={{ ...muted, marginHorizontal: 10, marginVertical: 5 }}>{label}</Text>
        {items.map((d) => {
          const chosen = selected?.id === d.id || (!d.physical && selected?.id === "avd:" + d.name);
          return (
            <View key={d.id}>
              {button(
                d.name,
                "Smartphone",
                () => choose(d),
                "row",
                (d.physical
                  ? d.connection + (android ? " · 已授权 · …" : " · 已信任 · …") + d.id.slice(-5)
                  : android && d.running
                  ? d.id + " · "
                  : "") +
                  (d.physical
                    ? active && chosen
                      ? " · 投屏中"
                      : ""
                    : active && chosen
                    ? "预览中"
                    : d.running
                    ? "已启动"
                    : "已关机"),
                chosen
              )}
            </View>
          );
        })}
      </View>
    );
  const loading = !!active && !ready;
  const busy = loading || creating;
  const nameDetail = selected?.physical
    ? "真机 · " + selected.connection
    : os ?? (selected?.running && android ? selected.id : null);
  const fault =
    error ||
    (catalog.isError && !active
      ? android
        ? "无法连接本机 ADB。请在运行 Paseo 服务的 Mac 上安装 Android SDK Platform-Tools，在终端运行 adb version 检查安装。自定义路径请检查 PASEO_ADB。"
        : "请检查 Xcode 和运行时。"
      : "");
  const waiting = catalog.isPending && !active && !previewId;
  function disconnect() {
    if (previewId) layoutApi.close(tab.id);
    else stop();
  }
  if (path !== null) return (
    <ApkPrompt theme={theme} path={path} start={(file, name) => openApk(workspaceId, file, name)} cancel={cancelApk} />
  );
  const spinner = <ActivityIndicator size="small" color={c.foregroundMuted} />;
  return (
    <View
      onLayout={({ nativeEvent: { layout } }) => setWidth(layout.height > 0 ? layout.width : 0)}
      style={{ flex: 1, backgroundColor: c.surface0 }}
    >
      <View
        style={{
          height: 42,
          paddingHorizontal: layout.compact ? 7 : 9,
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="切换设备"
          disabled={busy || !!previewId}
          onPress={() => {
            if (popup !== "devices") void catalog.refetch();
            setPopup(popup === "devices" ? undefined : "devices");
          }}
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 8,
            height: 29,
            marginRight: 5,
            borderRadius: 8,
            backgroundColor: c.surface1,
            borderWidth: 1,
            borderColor: c.border,
          }}
        >
          <Text
            style={{ color: c.foreground, fontSize: base, fontWeight: "600", flexShrink: 1 }}
            numberOfLines={1}
          >
            {previewId ? apkName || "APK" : name}
          </Text>
          {!previewId && width > 405 && nameDetail && (
            <Text style={muted} numberOfLines={1}>
              {nameDetail}
            </Text>
          )}
          <View style={{ flex: 1 }} />
          {!previewId && <Icon name="ChevronDown" size={14} color={c.foregroundMuted} />}
        </Pressable>
        {android && !active && !previewId && !busy && button("打开 APK", "FolderOpen", async () => setPath(await pick({})), "main")}
        {ready && link ? (
          <>
            {android && key("返回", "ArrowLeft", "back")}
            {!previewId && key("主屏幕", "House", "home")}
            {button("截图", "Camera", async () => setShot(await link.capture()))}
            {!previewId && button("更多", "Ellipsis", () => setPopup(popup === "more" ? undefined : "more"))}
          </>
        ) : busy ? (
          <>
            {spinner}
            <Text style={muted}>{creating ? "正在创建…" : active?.physical ? "正在连接…" : "正在启动…"}</Text>
          </>
        ) : (
          !previewId && button("刷新设备", "RefreshCw", refresh)
        )}
        {previewId && <span title="停止预览">{button("停止预览", "X", disconnect)}</span>}
      </View>
      <View
        style={{
          flex: 1,
          minHeight: 0,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: c.surface1,
        }}
      >
        {active && visible && (
          <Live
            key={active.id}
            apk={!!previewId}
            device={active}
            theme={theme}
            workspaceId={workspaceId}
            connected={connect}
            fail={stop}
            send={send}
            ready={show}
          />
        )}
        {!ready && (
          <View
            style={{
              position: "absolute",
              width: "88%",
              aspectRatio: 0.466,
              maxHeight: "94%",
              maxWidth: 320,
              backgroundColor: c.surface0,
              borderRadius: 38,
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              paddingHorizontal: 15,
            }}
          >
            <Text
              style={{
                fontSize: theme.fontSize?.lg ?? 16,
                color: c.foreground,
                fontWeight: "600",
                textAlign: "center",
              }}
            >
              {creating
                ? "正在创建设备"
                : waiting
                ? "正在查找设备"
                : fault
                ? "暂时无法预览"
                : empty
                ? "还没有 " + title + " 模拟器"
                : name}
            </Text>
            {loading ? (
              <>
                <View style={{ gap: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    {link ? <Icon name="Check" color={c.statusSuccess} size={16} /> : spinner}
                    <Text style={{ color: link ? c.foregroundMuted : c.foreground, fontSize: base }}>
                      {link ? "预览已就绪" : "正在准备预览"}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    {link ? spinner : <Icon name="Dot" color={c.foregroundMuted} size={16} />}
                    <Text style={{ color: link ? c.foreground : c.foregroundMuted, fontSize: base }}>
                      正在连接查看器
                    </Text>
                  </View>
                </View>
                {button("取消", "X", disconnect, "main")}
              </>
            ) : waiting || creating ? (
              spinner
            ) : fault ? (
              <>
                <Text selectable style={{ ...muted, textAlign: "center" }}>
                  {fault}
                </Text>
                {previewId ? button("停止预览", "X", disconnect, "main") : button("刷新设备", "RefreshCw", refresh, "main")}
                {!android && button("连接真机", "Smartphone", () => setPopup("connect"), "main")}
              </>
            ) : selected ? (
              <>
                <Text style={{ ...muted, textAlign: "center" }}>
                  {selected.physical
                    ? "投屏期间，本工作区的 Agent 可查看并操作手机。"
                    : selected.running
                    ? "设备已启动"
                    : "设备已关机"}
                </Text>
                {button(
                  selected.physical ? "开始投屏" : selected.running ? "连接" : "启动并连接",
                  "Play",
                  () => begin(selected),
                  "main"
                )}
              </>
            ) : (
              <>
                <Text style={{ ...muted, textAlign: "center" }}>
                  {hint ||
                    (empty ? "使用本机已有的系统镜像。创建一次，以后直接复用。" : "请选择要预览的设备")}
                </Text>
                {!empty && button("选择设备", "Smartphone", () => setPopup("devices"), "main")}
                {!sims.length && button("创建并启动", "Plus", createNew, "main")}
                {empty && button("连接真机", "Smartphone", () => setPopup("connect"), "main")}
              </>
            )}
          </View>
        )}
        {!!shot && (
          <View
            style={{
              position: "absolute",
              right: 12,
              bottom: 12,
              padding: 8,
              gap: 8,
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: c.surface0,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: c.border,
            }}
          >
            <Image source={{ uri: shot }} resizeMode="contain" style={{ width: 42, height: 80 }} />
            <Text style={{ fontSize: base, color: c.foreground }}>已截取屏幕</Text>
            {button("关闭截图预览", "X", () => setShot(""))}
          </View>
        )}
      </View>
      {popup && (
        <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}>
          <Pressable accessibilityLabel="关闭菜单" onPress={() => setPopup(undefined)} style={{ flex: 1 }} />
          <ScrollView
            style={{
              position: "absolute",
              top: 40,
              maxHeight: "83%",
              width: Math.max(0, Math.min(width - 16, popup === "more" ? 252 : 334)),
              ...(popup === "devices" ? { left: 8 } : { right: 8 }),
              borderRadius: 10,
              borderWidth: 1,
              borderColor: c.border,
              backgroundColor: c.surface0,
            }}
            contentContainerStyle={{ padding: 5 }}
          >
            {popup === "connect" ? (
              <ConnectionGuide
                theme={theme}
                refresh={() => {
                  setPopup("devices");
                  void catalog.refetch();
                }}
              />
            ) : popup === "devices" ? (
              <>
                {section("模拟器", sims)}
                {section("真机", phones)}
                {!!hint && <Text style={{ ...muted, padding: 8 }}>{hint}</Text>}
                {separator}
                {button("连接真机", "Smartphone", () => setPopup("connect"), "row")}
                {button(
                  "刷新设备列表",
                  "RefreshCw",
                  () => {
                    void catalog.refetch();
                  },
                  "row"
                )}
              </>
            ) : (
              <>
                {(android || !active?.physical) && (
                  <>
                    {key(android ? "最近任务" : "App 切换器", "GalleryHorizontalEnd", "app-switcher", true)}
                    {key("锁屏 / 唤醒", "LockKeyhole", "power", true)}
                    {separator}
                    {key("增大音量", "Volume2", "volume-up", true)}
                    {key("减小音量", "Volume1", "volume-down", true)}
                    {!android && key("切换静音", "BellOff", "mute", true)}
                    {separator}
                  </>
                )}
                {button("断开预览", "CircleStop", () => stop(), "row")}
              </>
            )}
          </ScrollView>
        </View>
      )}
    </View>
  );
}
