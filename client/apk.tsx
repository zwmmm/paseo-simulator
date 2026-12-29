import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, type PluginClientContext } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { apkInfo, checkApksim, holdApk, startApk, stopApk } from "../shared/contracts";

export function apkLauncher(client: PluginClientContext) {
  const running = new Map<string, () => Promise<void>>();
  let disposed = false;
  return {
    async open(workspaceId: string, path: string, name: string) {
      const layout = client.workspaceLayout(workspaceId);
      const result = await client.rpc(startApk, { workspaceId, path });
      if (!result) return false;
      const { id } = result;
      const input = { workspaceId, id };
      try {
        if (disposed) throw new Error("插件已卸载");
        const { tabId } = layout.open(
          { panelId: "android-simulator", params: { previewId: id, name } },
          { placement: { type: "explorer" } }
        );
        if (running.has(id)) return true;
        const hold = client.subscribe(holdApk, input, () => {});
        const unsubscribe = layout.subscribe(() => {
          if (!layout.get().tabs.some((t) => t.id === tabId)) void release();
        });
        async function release() {
          unsubscribe();
          running.delete(id);
          hold();
          await client.rpc(stopApk, input).catch(() => {});
        }
        running.set(id, release);
        await hold.ready;
        return true;
      } catch (error) {
        const release = running.get(id);
        if (release) await release();
        else await client.rpc(stopApk, input).catch(() => {});
        throw error;
      }
    },
    async close() {
      disposed = true;
      await Promise.all([...running.values()].map((release) => release()));
    },
  };
}

export type OpenApk = ReturnType<typeof apkLauncher>["open"];

const installArgs = "install aglose/apksim/apksim";

function InstallCommand({ theme, narrow, compact }: { theme: PluginTheme; narrow: boolean; compact: boolean }) {
  const c = theme.colors;
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = copied ? "已复制" : "复制安装命令";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        width: "100%",
        maxWidth: 320,
        paddingLeft: narrow ? 10 : 14,
        backgroundColor: c.surface2,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 8,
      }}
    >
      <Text
        selectable
        style={{
          flex: 1,
          color: c.foreground,
          fontFamily: "SFMono-Regular, Menlo, Monaco, monospace",
          fontSize: narrow ? 11 : 12,
          lineHeight: 18,
        }}
      >
        <Text style={{ color: c.statusSuccess }}>brew</Text> {installArgs}
      </Text>
      <span title={label}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => copyText("brew " + installArgs).then(
            () => setCopied(true),
            () => toast.error("复制失败，请手动复制命令")
          )}
          style={{ width: narrow ? 36 : 42, height: compact ? 38 : 42, alignItems: "center", justifyContent: "center" }}
        >
          {(state) => (
            <Icon
              name={copied ? "Check" : "Copy"}
              size={copied ? 16 : 15}
              color={copied ? c.statusSuccess : "hovered" in state && state.hovered ? c.foreground : c.foregroundMuted}
            />
          )}
        </Pressable>
      </span>
    </View>
  );
}

export function ApkPrompt({
  theme,
  path,
  start,
  cancel,
}: {
  theme: PluginTheme;
  path: string | false;
  start: (path: string, name: string) => Promise<boolean>;
  cancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [narrow, setNarrow] = useState(false);
  const [compact, setCompact] = useState(false);
  const c = theme.colors;
  const check = useRpc(checkApksim);
  const info = useRpc(apkInfo);
  const [app, setApp] = useState<{ name: string; icon?: string }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    const fallback = path.split("/").pop()?.replace(/\.apk$/i, "") || "APK";
    void info({ path }).then(
      ({ name, icon }) => active && setApp({ name: name || fallback, icon }),
      () => active && setApp({ name: fallback })
    );
    return () => { active = false; };
  }, [info, path]);
  const [available, setAvailable] = useState<boolean>();
  const detect = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const found = await check({});
      setAvailable(found);
      if (found && !path) cancel?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, [check, path, cancel]);
  useEffect(() => {
    if (path) void detect();
    else setAvailable(false);
  }, [path, detect]);
  async function launch() {
    if (!path || !available) return detect();
    if (!app) return;
    setBusy(true);
    setError("");
    try {
      if (await start(path, app.name)) cancel?.();
      else setAvailable(false);
    } catch (e) {
      setError(String(e).replaceAll(path, () => app.name));
    } finally {
      setBusy(false);
    }
  }
  const disabled = busy || (!!available && !app);
  return (
    <ScrollView
      onLayout={({ nativeEvent: { layout } }) => {
        setNarrow(layout.width <= 330);
        setCompact(layout.height <= 247);
      }}
      style={{ flex: 1, backgroundColor: c.surface0 }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: narrow ? 12 : 16,
        paddingVertical: compact ? 12 : 16,
        gap: 12,
      }}
    >
      {path && app && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, maxWidth: "100%" }}>
          {app.icon ? (
            <Image source={{ uri: app.icon }} style={{ width: 40, height: 40 }} />
          ) : (
            <Icon name="Package" size={40} color={c.foregroundMuted} />
          )}
          <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontSize: 16, lineHeight: 22, fontWeight: "600" }}>
            {app.name}
          </Text>
        </View>
      )}
      {available !== undefined && (
        <Text style={{ color: c.foregroundMuted, fontSize: narrow ? 13 : 14, lineHeight: 20, textAlign: "center" }}>
          {available ? "使用 apksim 进行预览" : "请在终端运行以下命令安装 apksim。"}
        </Text>
      )}
      {available === false && <InstallCommand theme={theme} narrow={narrow} compact={compact} />}
      {!!error && (
        <Text selectable style={{ color: c.foreground }}>
          {error}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={launch}
        style={(state) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          height: 34,
          marginTop: available ? 8 : compact ? 0 : 4,
          backgroundColor: c.foreground,
          borderRadius: 7,
          paddingHorizontal: 16,
          opacity: disabled || state.pressed ? 0.8 : "hovered" in state && state.hovered ? 0.9 : 1,
        })}
      >
        <Icon name={available ? "Play" : "RefreshCw"} size={15} color={c.surface0} />
        <Text style={{ color: c.surface0, fontSize: 14, fontWeight: "600" }}>
          {available ? (busy ? "正在启动…" : "启动预览") : busy ? "正在检测…" : "重新检测"}
        </Text>
      </Pressable>
      {cancel && (
        <Pressable accessibilityRole="button" disabled={busy} onPress={cancel}>
          <Text style={{ color: c.foregroundMuted }}>取消</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}
