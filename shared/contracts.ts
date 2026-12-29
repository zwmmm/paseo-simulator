import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const platform = z.enum(["android", "ios"]);
const target = z.object({ platform, id: z.string().min(1).max(240) });
export const device = target.extend({
  name: z.string(),
  running: z.boolean(),
  physical: z.boolean().optional(),
  connection: z.enum(["USB", "Wi-Fi"]).optional(),
  transport: z.string().optional(),
});
export type Device = z.infer<typeof device>;
export const listDevices = defineRpc({
  name: "devices.list",
  input: z.object({ platform }),
  output: z.object({
    devices: z.array(device),
    unauthorized: z.number(),
    offline: z.number(),
    iosHint: z.string().optional(),
  }),
});
export const wifi = defineRpc({
  name: "devices.wifi",
  input: z.object({ address: z.string().max(64), code: z.string().max(6).optional() }),
  output: z.boolean(),
});
const qrEvent = z.union([
  z.object({ state: z.literal("waiting"), src: z.string() }),
  z.object({ state: z.enum(["pairing", "connected", "paired", "expired"]) }),
]);
export type QrEvent = z.infer<typeof qrEvent>;
export const qrPair = defineSubscription({ name: "devices.qr", input: z.object({}), event: qrEvent });
export const create = defineRpc({ name: "devices.create", input: z.object({ platform }), output: device });
export const watchDevice = defineSubscription({
  name: "devices.watch",
  input: target.extend({ apk: z.boolean().optional(), name: z.string(), workspaceId: z.string().min(1) }),
  event: z.union([
    z.instanceof(Uint8Array),
    z.object({
      session: z.string(),
      screenRatio: z.number().positive().max(1).optional(),
    }),
  ]),
});
const action = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("touch"),
    phase: z.enum(["down", "move", "up"]),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  }),
  z.object({ type: z.enum(["home", "back", "power", "volume-up", "volume-down", "mute", "app-switcher"]) }),
]);
export type Action = z.infer<typeof action>;
export const control = defineRpc({
  name: "devices.control",
  input: z.object({ session: z.string().uuid(), action }),
  output: z.boolean(),
});

const workspaceId = z.string().min(1);
const preview = z.object({ workspaceId, id: z.string().uuid() });
export const checkApksim = defineRpc({
  name: "apk.available",
  input: z.object({}),
  output: z.boolean(),
});
export const apkInfo = defineRpc({
  name: "apk.info",
  input: z.object({ path: z.string().min(1).max(4096) }),
  output: z.object({ name: z.string(), icon: z.string().optional() }),
});
export const pickApk = defineRpc({
  name: "apk.pick",
  input: z.object({}),
  output: z.union([z.string(), z.literal(false)]).nullable(),
});
export const startApk = defineRpc({
  name: "apk.start",
  input: z.object({ workspaceId, path: z.string().min(1).max(4096) }),
  output: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
});
export const stopApk = defineRpc({ name: "apk.stop", input: preview, output: z.boolean() });
export const holdApk = defineSubscription({ name: "apk.hold", input: preview, event: z.boolean() });
