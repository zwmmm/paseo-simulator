import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { androidAgent, iphoneAgent } from "./server/agent";
import {
  apkInfo,
  checkApksim,
  pickApk,
  startApk,
  stopApk,
  holdApk,
  wifi,
  qrPair,
  control,
  create,
  listDevices,
  watchDevice,
  type Device,
} from "./shared/contracts";
import { createDevice, discover, devices, boot, selectTarget } from "./server/devices";
import { previews, chooseApk, findApksim } from "./server/apksim";
import { readApkInfo } from "./server/apk-info";
import type { Control } from "./server/stream";

export default function contribute(server: PluginServerContext) {
  const apps = previews();
  const android = androidAgent();
  const iphone = iphoneAgent();
  server.addHook("agent.open.before", async ({ request }) => {
    if (
      !request.workspaceId ||
      request.purpose !== "interactive" ||
      request.background ||
      !request.capabilities.tools
    )
      return;
    const tools = [android.tool, iphone.tool, apps.tool].filter(
      (tool) => !request.capabilities.disabledTools.includes(tool.name)
    );
    if (tools.length) return { ...request, tools: [...request.tools, ...tools] };
  });
  server.addHook("agent.turn.after", async ({ agent, outcome }) => {
    await android.finish(
      agent.id,
      outcome.kind === "completed" ? "done" : outcome.kind === "failed" ? "failed" : "stopped"
    );
  });
  server.handle(checkApksim, () => !!findApksim());
  server.handle(apkInfo, ({ path }) => readApkInfo(path));
  server.handle(pickApk, () => chooseApk());
  server.handle(startApk, ({ workspaceId, path }) => apps.start(workspaceId, path));
  server.handle(holdApk, ({ workspaceId, id }) => apps.get(workspaceId, id).retain());
  server.handle(stopApk, async ({ workspaceId, id }) => {
    await apps.get(workspaceId, id).stop();
    return true;
  });
  const active = new Set<string>();
  const inputs = new Map<string, Control>();
  const creating = new Map<string, Promise<Device>>();
  server.handle(create, ({ platform }) => {
    let task = creating.get(platform);
    if (!task) {
      task = createDevice(platform).finally(() => creating.delete(platform));
      creating.set(platform, task);
    }
    return task;
  });
  server.handle(listDevices, ({ platform }) => discover(platform));
  server.handle(wifi, async (input) => (await import("./server/adb")).wireless(input));
  server.handle(qrPair, async (_, ctx) => (await import("./server/adb")).pairWithQr(ctx));
  server.handle(control, async ({ session, action }) => {
    const handle = inputs.get(session);
    if (!handle) throw new Error("预览已结束");
    await handle(action);
    return true;
  });
  server.handle(watchDevice, async ({ platform, id, name, workspaceId, apk }, { push, signal }) => {
    const session = randomUUID();
    function bind(handler: Control) {
      let last = Promise.resolve();
      inputs.set(session, (action) => {
        const result = last.then(() => {
          if (signal.aborted) throw new Error("连接已取消");
          return handler(action);
        });
        last = result.catch(() => {});
        return result;
      });
    }
    if (apk) {
      const app = apps.get(workspaceId, id);
      try {
        await app.stream(id, {
          signal,
          push,
          ready: async (handler) => {
            bind(handler);
            await push({ session });
          },
        });
      } finally {
        inputs.delete(session);
      }
      return;
    }
    const device = selectTarget(await devices(platform, signal), id);
    if (device.name !== name) throw new Error("设备已变化，请刷新列表");
    const key = platform + ":" + id;
    if (active.has(key)) throw new Error("设备正在另一个面板中预览");
    active.add(key);
    let liveKey = key;
    try {
      const live = device.physical ? device.id : await boot(device, signal);
      const actual = platform + ":" + live;
      if (actual !== key && active.has(actual)) throw new Error("设备正在另一个面板中预览");
      active.add(actual);
      liveKey = actual;
      const stream =
        platform === "android"
          ? (await import("./server/android")).streamAndroid
          : device.physical
          ? (await import("./server/iphone")).streamIphone
          : (await import("./server/ios")).streamIos;
      await stream(live, {
        signal,
        push,
        transport: device.transport,
        connection: device.connection,
        ready: async (handler, command, iphoneCommand) => {
          bind(handler);
          let screenRatio: number | undefined;
          if (iphoneCommand && platform === "ios" && device.physical) {
            iphone.attach(session, workspaceId, signal, iphoneCommand);
          } else if (command) {
            const size = await command(["wm", "size"], signal).catch(() => "");
            const dims = [...size.toString().matchAll(/(\d+)x(\d+)/g)].at(-1);
            if (dims) {
              const w = Number(dims[1]);
              const h = Number(dims[2]);
              if (w && h) screenRatio = Math.min(w, h) / Math.max(w, h);
            }
            command.deviceName = device.name;
            command.cleanup = () => android.detach(session);
            android.attach(session, workspaceId, signal, command);
          }
          await push({ session, screenRatio });
        },
      });
    } finally {
      inputs.delete(session);
      active.delete(key);
      active.delete(liveKey);
      await Promise.all([android.detach(session), iphone.detach(session)]);
    }
  });
  return async () => {
    inputs.clear();
    await Promise.all([apps.close(), android.close(), iphone.close()]);
  };
}
