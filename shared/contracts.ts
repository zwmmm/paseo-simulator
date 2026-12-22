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
  input: target.extend({ name: z.string(), workspaceId: z.string().min(1), agentDisabled: z.boolean() }),
  event: z.union([
    z.instanceof(Uint8Array),
    z.object({
      session: z.string(),
      agentAllowed: z.boolean(),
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
export const allowAgent = defineRpc({
  name: "devices.agent",
  input: z.object({ session: z.string().uuid(), allowed: z.boolean() }),
  output: z.boolean(),
});
export const control = defineRpc({
  name: "devices.control",
  input: z.object({ session: z.string().uuid(), action }),
  output: z.boolean(),
});
