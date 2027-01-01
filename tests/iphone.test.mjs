import test from "node:test";
import assert from "node:assert/strict";
import * as devices from "../server/devices.ts";
import * as video from "../shared/video.ts";
import * as agent from "../server/agent.ts";
import { preferredDevice } from "../client/devices.ts";

function phone(id, version = "27.0.1", transportType = "wired") {
  return {
    hardwareProperties: { deviceType: "iPhone", platform: "iOS", reality: "physical", udid: id },
    deviceProperties: { name: "Test", osVersionNumber: version, developerModeStatus: "enabled" },
    connectionProperties: { transportType, pairingState: "paired", tunnelState: "disconnected" },
  };
}
const usb = "00008110-0000000000000001",
  wifi = "00008110-0000000000000002";
test("show trusted iOS 27+ physical iPhones, prefer USB, leave the choice to the user", () => {
  const ipad = phone(usb + "A");
  ipad.hardwareProperties.deviceType = "iPad";
  const mock = phone(usb + "B");
  mock.hardwareProperties.reality = "simulated";
  const { devices: list } = devices.iphoneTargets([
    phone(usb, "27.0.1", "localNetwork"),
    phone(usb),
    phone(wifi, "28.1", "localNetwork"),
    ipad,
    mock,
    phone("", "27.1"),
    phone(usb + "C", "26.4"),
    phone(usb + "D", ""),
    phone(usb + "E", "27.0", "sameMachine"),
  ]);
  assert.deepEqual(
    list.map((d) => [d.platform, d.id, d.connection, d.physical, d.running]),
    [
      ["ios", usb, "USB", true, true],
      ["ios", wifi, "Wi-Fi", true, true],
    ]
  );
  assert.equal(list[0].name, "Test · iOS 27.0.1");
  assert.equal(preferredDevice(list), undefined);
  assert.equal(preferredDevice(list, list[1]), list[1]);
  assert.equal(preferredDevice([list[0]], list[1]), undefined);
  assert.throws(() => devices.selectTarget(list, "unknown"));
});

test("show a specific next step for untrusted, offline, unsupported or unprepared iPhones", () => {
  const pending = phone(usb),
    offline = phone(wifi),
    setup = phone(usb);
  pending.connectionProperties.pairingState = "unpaired";
  offline.connectionProperties.tunnelState = "unavailable";
  setup.deviceProperties.developerModeStatus = "disabled";
  for (const [row, why] of [
    [pending, /信任/],
    [offline, /离线/],
    [setup, /开发者模式/],
    [phone(usb, "26.1"), /iOS 27/],
  ]) {
    const result = devices.iphoneTargets([row]);
    assert.equal(result.devices.length, 0);
    assert.match(result.iosHint, why);
  }
  assert.deepEqual(devices.iphoneTargets([]).devices, []);
});

test("map the visible touch back into the iPhone's native display in every orientation", () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => video.panelPoint(0.25, 0.75, n)),
    [
      { x: 0.25, y: 0.75 },
      { x: 0.75, y: 0.75 },
      { x: 0.75, y: 0.25 },
      { x: 0.25, y: 0.25 },
    ]
  );
});

test("decode the iPhone configuration separately from AVC and reject damaged descriptions", () => {
  const codec = "hvc1.1.6.L120.90";
  const description = new Uint8Array(23);
  description[0] = 1;
  const header = Uint8Array.from([codec.length, ...Buffer.from(codec), ...description]);
  assert.deepEqual(video.iphoneConfig(header), { codec, description });
  assert.throws(() => video.iphoneConfig(header.slice(0, -1)));
  assert.throws(() => video.iphoneConfig(Uint8Array.from([4, 97, 98, 99, 100, ...description])));
});

test("iPhone previews accept valid commands from their workspace until disconnected", async () => {
  const api = agent.iphoneAgent(),
    controller = new AbortController(),
    calls = [];
  const execute = (args, workspaceId = "one") =>
    api.tool.execute(args, { agent: { workspaceId }, signal: new AbortController().signal });
  assert.equal(api.tool.name, "iphone_control");
  api.attach("session", "one", controller.signal, async (cmd) => {
    calls.push(cmd);
    return "ok";
  });
  const tap = { action: "tap", x: 3, y: 11 };
  for (const bad of [
    { action: "tap" },
    { action: "key", key: "unlock" },
    { action: "type", text: "" },
    { action: "shell" },
    { action: "swipe", x: 1, y: 2 },
  ])
    assert.equal((await execute(bad)).isError, true);
  assert.equal((await execute(tap, "other")).isError, true);
  assert.equal((await execute(tap)).text, "ok");
  controller.abort();
  assert.equal((await execute(tap)).isError, true);
  assert.deepEqual(calls, [tap]);
  await api.close();
});

test("iPhone tool refuses ambiguous targets and drops a pending observation after disconnect", async () => {
  const api = agent.iphoneAgent();
  const signal = new AbortController().signal;
  let calls = 0;
  const observe = () => api.tool.execute({ action: "observe" }, { agent: { workspaceId: "w" }, signal });
  const run = async (_, signal) => {
    calls++;
    await new Promise((done) => signal.addEventListener("abort", done, { once: true }));
    return "private screen";
  };
  for (const id of ["a", "b"]) api.attach(id, "w", signal, run);
  assert.equal((await observe()).isError, true);
  assert.equal(calls, 0);
  await api.detach("b");
  const job = observe();
  assert.equal(calls, 1);
  await api.detach("a");
  const result = await job;
  assert.equal(result.isError, true);
  assert.ok(!result.text.includes("private screen"));
  await api.close();
});

test("iPhone help is read-only and nested calls use the same strict command validation", async (t) => {
  const api = agent.iphoneAgent();
  t.after(() => api.close());
  const ctx = { agent: { workspaceId: "desk" }, signal: new AbortController().signal };
  const seen = [];
  api.attach("session", "desk", ctx.signal, async (step) => { seen.push(step); return "ok"; });
  const run = (fields) => api.tool.execute(api.tool.input.parse(fields), ctx);
  const info = await run({ action: "key", help: true });
  assert.ok(JSON.parse(info.text).fields.key.enum.includes("home"));
  assert.equal((await run({ action: "key", args: { key: "unlock" } })).isError, true);
  assert.equal((await run({ action: "key", args: { key: "home" } })).text, "ok");
  assert.deepEqual(seen, [{ action: "key", key: "home" }]);
});
