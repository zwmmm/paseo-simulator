import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, type PluginClientContext } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { checkApksim, holdApk, startApk, stopApk } from "../shared/contracts";

export function apkLauncher(client: PluginClientContext) {
  const running = new Map<string, () => Promise<void>>();
  let disposed = false;
  return {
    async open(workspaceId: string, path: string) {
      const layout = client.workspaceLayout(workspaceId);
      const result = await client.rpc(startApk, { workspaceId, path });
      if (!result) return false;
      const { id, name } = result;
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

export function ApkPrompt({
  theme,
  path,
  start,
  cancel,
}: {
  theme: PluginTheme;
  path: string | false;
  start: (path: string) => Promise<boolean>;
  cancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const c = theme.colors;
  const check = useRpc(checkApksim);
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
    setBusy(true);
    setError("");
    try {
      if (await start(path)) cancel?.();
      else setAvailable(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        alignItems: "center",
        padding: 20,
        gap: 12,
        backgroundColor: c.surface0,
      }}
    >
      {available === false ? (
        <>
          <Text style={{ color: c.foreground, fontWeight: "600" }}>未检测到 apksim，无法预览 APK</Text>
          <Text style={{ color: c.foregroundMuted }}>
            请在运行 Paseo 服务的 Apple 芯片 Mac 上打开终端，手动执行以下 Homebrew 命令，然后重新检测。
          </Text>
          <Text selectable style={{ color: c.foreground, fontFamily: "monospace" }}>
            brew install aglose/apksim/apksim
          </Text>
        </>
      ) : available && path ? (
        <>
          <Text selectable style={{ color: c.foreground, fontWeight: "600" }}>
            {path}
          </Text>
          <Text style={{ color: c.foregroundMuted }}>
            仅运行可信 APK。apksim 将关闭沙箱，本地代码可访问你的文件。隐藏面板后，本工作区的本机 Agent 仍可操作应用。停止预览才会结束访问。
          </Text>
        </>
      ) : null}
      {!!error && (
        <Text selectable style={{ color: c.foreground }}>
          {error}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={launch}
        style={{ backgroundColor: c.foreground, borderRadius: 7, paddingVertical: 7, paddingHorizontal: 12 }}
      >
        <Text style={{ color: c.surface0, fontWeight: "600" }}>
          {available ? (busy ? "正在启动…" : "启动预览") : busy ? "正在检测…" : "重新检测"}
        </Text>
      </Pressable>
      {cancel && (
        <Pressable disabled={busy} onPress={cancel}>
          <Text style={{ color: c.foregroundMuted }}>取消</Text>
        </Pressable>
      )}
    </View>
  );
}
