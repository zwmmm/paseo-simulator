import test from "node:test";
import assert from "node:assert/strict";
import { avccPackets } from "../server/frames.ts";
import { avcCodec, point, contained } from "../shared/video.ts";
import { androidTargets, iosTargets } from "../server/devices.ts";

test("Baguette packets survive a split header, split frame and multiple frames in a read", async () => {
  const chunks = [
    [0, 0],
    [0, 3, 2, 10],
    [11, 0, 0, 0, 2, 3, 15],
  ].map((x) => Buffer.from(x));
  const packets = [];
  for await (const packet of avccPackets(chunks)) packets.push([...packet]);
  assert.deepEqual(packets, [
    [2, 10, 11],
    [3, 15],
  ]);
});

test("reject a truncated or oversized packet before decoding", async () => {
  for (const bytes of [
    [0, 0, 0, 4, 2],
    [1, 0, 0, 0],
    [0, 0, 0, 0],
  ]) {
    await assert.rejects(async () => {
      for await (const _ of avccPackets([Buffer.from(bytes)])) {
      }
    });
  }
});

test("resolve AVC profiles from iOS avcC and Android Annex B headers", () => {
  assert.equal(avcCodec(Uint8Array.of(1, 100, 0, 40)), "avc1.640028");
  assert.equal(avcCodec(Uint8Array.of(0, 0, 0, 1, 103, 66, 192, 41)), "avc1.42c029");
  assert.equal(avcCodec(Uint8Array.of(0, 0, 1, 103, 77, 0, 31)), "avc1.4d001f");
  assert.throws(() => avcCodec(Uint8Array.of(0, 0, 1, 104, 0)));
});

test("use only the displayed rectangle and clamp captured drags to valid pixel indices", () => {
  assert.deepEqual(contained(400, 600, 1080, 2400), { width: 270, height: 600 });
  assert.deepEqual(contained(320, 540, 1280, 720), { width: 320, height: 180 });
  assert.deepEqual(point(0.5, 0.5, 576, 1280), { x: 288, y: 640 });
  assert.deepEqual(point(1.4, -0.2, 393, 852), { x: 392, y: 0 });
});

test("preview samples at display density without enlarging the original frame", async () => {
  const { displaySize } = await import("../shared/video.ts");
  const frame = { width: 1232, height: 2672 };
  assert.deepEqual(displaySize(280, 607, 1, frame), { width: 280, height: 607, twoPass: true });
  assert.deepEqual(displaySize(280, 607, 2, frame), { width: 560, height: 1214, twoPass: true });
  assert.deepEqual(displaySize(400, 867, 1.5, frame), { width: 600, height: 1301, twoPass: true });
  assert.deepEqual(displaySize(400, 867, 2, frame), { width: 800, height: 1734, twoPass: false });
  assert.deepEqual(displaySize(720, 1562, 2, frame), { ...frame, twoPass: false });
});

test("show a running external AVD once and keep all running instances addressable", () => {
  const result = androidTargets(
    ["Pixel", "Tablet"],
    [
      { serial: "emulator-5554", name: "Pixel" },
      { serial: "emulator-5584", name: "Test36" },
      { serial: "emulator-5556", name: "Pixel" },
    ]
  );
  assert.deepEqual(
    result.map((x) => x.id),
    ["emulator-5554", "emulator-5584", "emulator-5556", "avd:Tablet"]
  );
  assert.equal(result[1].running, true);
  assert.equal(result[3].running, false);
});

test("only offer available iOS devices", () => {
  const device = { udid: "X", isAvailable: true, name: "iPhone", state: "Booted" };
  const list = iosTargets({
    devices: {
      "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [device, { ...device, isAvailable: false }],
      "com.apple.CoreSimulator.SimRuntime.watchOS-11-0": [device],
    },
  });
  assert.deepEqual(
    list.map((d) => [d.id, d.running]),
    [["X", true]]
  );
});

test("an AVD started after discovery is reused, ambiguous instances need a fresh choice", async () => {
  const { selectTarget } = await import("../server/devices.ts");
  const one = androidTargets(["Pixel"], [{ serial: "emulator-5554", name: "Pixel" }]);
  assert.equal(selectTarget(one, "avd:Pixel").id, "emulator-5554");
  const two = androidTargets(
    ["Pixel"],
    [
      { serial: "emulator-5554", name: "Pixel" },
      { serial: "emulator-5556", name: "Pixel" },
    ]
  );
  assert.throws(() => selectTarget(two, "avd:Pixel"));
  assert.equal(selectTarget(two, "emulator-5556").id, "emulator-5556");
  assert.throws(() => selectTarget(one, "emulator-5556"));
});

test("static video slows down once, then input or a visual change restores full speed", async () => {
  const { idleRate } = await import("../server/frames.ts");
  const rate = idleRate();
  const events = [];
  for (let i = 0; i < 120; i++) {
    const change = rate(90);
    if (change) events.push(change);
  }
  assert.deepEqual(events, [6]);
  assert.equal(rate(6800), 60);
  assert.equal(rate(8000), undefined);
  for (let i = 0; i < 100; i++) rate(95);
  assert.equal(rate("input"), 60);
});

test("native iOS idle frames and keyframe refinements stay quiet until input or motion", async () => {
  const { idleRate } = await import("../server/frames.ts");
  for (const wake of ["input", 6800]) {
    const rate = idleRate();
    const changes = Array.from({ length: 120 }, () => rate(390)).filter(Boolean);
    assert.deepEqual(changes, [6]);
    for (const packet of ["keyframe", 15088, 22118, 5382, 2464, 1108, 661, 521, 480, 457]) {
      assert.equal(rate(packet), undefined);
    }
    if (wake === "input") rate("keyframe");
    assert.equal(rate(wake), 60);
  }
});

test("choose a compatible phone from the latest installed iOS runtime", async () => {
  const { iosProfile } = await import("../server/create.ts");
  const phone = { name: "iPhone 16", productFamily: "iPhone", identifier: "phone16" };
  const older = { name: "iPhone 14", productFamily: "iPhone", identifier: "phone14" };
  const runtime = (version, phones) => ({
    identifier: "com.apple.CoreSimulator.SimRuntime.iOS-" + version,
    version,
    supportedDeviceTypes: phones,
    isAvailable: true,
  });
  const profile = iosProfile([
    runtime("18.2", [older]),
    runtime("18.10", [phone, older]),
    { ...runtime("26.2", [phone]), isAvailable: false },
  ]);
  assert.equal(profile.device, "phone16");
  assert.equal(profile.runtime, "com.apple.CoreSimulator.SimRuntime.iOS-18.10");
  assert.throws(() => iosProfile([]));
});

test("create one AVD from an installed phone image and never overwrite its data", async () => {
  const { mkdtemp, mkdir, readFile, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { createAndroid } = await import("../server/create.ts");
  const root = await mkdtemp(tmpdir() + "/sim-profile-");
  try {
    const avd = root + "/avd";
    await assert.rejects(createAndroid(root, avd));
    for (const [api, tag] of [
      [35, "default"],
      [36, "google_apis"],
      [37, "android-tv"],
    ]) {
      const folder =
        root +
        "/system-images/android-" +
        api +
        "/" +
        tag +
        "/" +
        (process.arch === "arm64" ? "arm64-v8a" : "x86_64");
      await mkdir(folder, { recursive: true });
      await writeFile(folder + "/system.img", "test");
    }
    const name = await createAndroid(root, avd);
    const path = avd + "/" + name + ".avd/config.ini";
    assert.match(await readFile(path, "utf8"), /android-36\/google_apis\//);
    await writeFile(path, "existing device");
    await assert.rejects(createAndroid(root, avd));
    assert.equal(await readFile(path, "utf8"), "existing device");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("a device query is limited to the requested tab", async () => {
  const { listDevices } = await import("../shared/contracts.ts");
  assert.deepEqual(listDevices.input.parse({ platform: "ios" }), { platform: "ios" });
  assert.equal(listDevices.input.safeParse({}).success, false);
});

test("allow the supported emulator keys only", async () => {
  const { control } = await import("../shared/contracts.ts");
  const payload = (type) => ({ session: "e3ef2eb3-c9ec-45fb-af68-e1d11dfd2b5a", action: { type } });
  for (const key of ["back", "home", "power", "volume-up", "volume-down", "mute", "app-switcher"]) {
    assert.equal(control.input.safeParse(payload(key)).success, true, key);
  }
  assert.equal(control.input.safeParse(payload("reboot")).success, false);
});

test("remember the selected device as it boots and avoid ambiguous names", async () => {
  const { preferredDevice } = await import("../client/devices.ts");
  const pixel = { platform: "android", id: "avd:Pixel", name: "Pixel", running: false };
  const other = { platform: "android", id: "emulator-5554", name: "Other", running: true };
  const booted = { ...pixel, id: "emulator-5556", running: true };
  assert.equal(preferredDevice([pixel, other]), other);
  assert.equal(preferredDevice([pixel, other], pixel), pixel);
  assert.equal(preferredDevice([other, booted], pixel), booted);
  assert.equal(preferredDevice([booted, { ...booted, id: "emulator-5558" }], pixel), undefined);
  assert.equal(preferredDevice([], pixel), undefined);
});

test("exclude centered scrcpy padding in both orientations without trimming native frames", async () => {
  const { videoInsets } = await import("../shared/video.ts");
  const ratio = 1280 / 2856;
  assert.deepEqual(videoInsets(432, 960, ratio), { x: 1, y: 0 });
  assert.deepEqual(videoInsets(960, 432, ratio), { x: 0, y: 1 });
  assert.deepEqual(videoInsets(432, 960, 1080 / 2400), { x: 0, y: 0 });
  assert.deepEqual(videoInsets(432, 960, 1080 / 2380), { x: 0, y: 4 });
  assert.deepEqual(videoInsets(720, 960, ratio), { x: 0, y: 0 });
  assert.deepEqual(videoInsets(394, 852), { x: 0, y: 0 });
});

test("fit the complete image and one thin solid frame inside narrow and wide panes", async () => {
  const { frameLayout } = await import("../shared/video.ts");
  for (const [w, h, vw, vh] of [
    [300, 760, 432, 960],
    [660, 740, 394, 852],
    [330, 640, 960, 432],
  ]) {
    const { width, height, padding } = frameLayout(w, h, vw, vh);
    assert.ok(width + 2 * padding <= w && height + 2 * padding <= h);
    assert.ok(width >= Math.min(w - 50, ((h - 54) * vw) / vh));
    assert.ok(Math.abs(width - (height * vw) / vh) < 2);
    assert.ok(padding >= 2 && padding <= 6);
  }
});

test("show only authorized phones and never preselect a physical device", async () => {
  const { androidConnections } = await import("../server/devices.ts");
  const { preferredDevice } = await import("../client/devices.ts");
  const list = androidConnections(
    "List of devices attached\nABC device product:generic model:Pixel_8 device:shiba transport_id:1\nDEF unauthorized transport_id:2\n10.1.2.3:5223 offline\nemulator-5554 device model:Test transport_id:5\n"
  );
  const targets = androidTargets(["Pixel"], list);
  const phone = targets.find((d) => d.id === "ABC");
  assert.equal(phone.physical, true);
  assert.equal(phone.name, "Pixel 8");
  assert.equal(targets.length, 3);
  assert.equal(preferredDevice([phone]), undefined);
  assert.equal(preferredDevice(targets).id, "emulator-5554");
  assert.equal(preferredDevice([phone], phone), phone);
  assert.equal(preferredDevice([{ ...phone, id: "NEW" }], phone), undefined);
});

test("Android phones accept agent commands in their preview workspace until the preview ends", async () => {
  const { androidAgent } = await import("../server/agent.ts");
  const a = androidAgent();
  const calls = [];
  const execute = (workspaceId, action = "key") =>
    a.tool.execute({ action, key: "home" }, { agent: { workspaceId }, signal: new AbortController().signal });
  const preview = new AbortController();
  a.attach("phone", "desk", preview.signal, async (command) => {
    calls.push(command);
    return Buffer.alloc(0);
  });
  assert.equal((await execute("other")).isError, true);
  assert.ok(!(await execute("desk")).isError);
  preview.abort();
  assert.equal((await execute("desk")).isError, true);
  assert.deepEqual(calls, [["input", "keyevent", "3"]]);
  await a.detach("phone");
});

test("the agent receives tappable labels in device coordinates, without password values", async () => {
  const { elements } = await import("../server/agent.ts");
  const result = elements(
    '<hierarchy><node text="Wi-Fi &amp; data" enabled="true" bounds="[20,80][200,160]" clickable="true"/><node text="secret" password="true" bounds="[0,0][80,90]"/></hierarchy>'
  );
  assert.deepEqual(result, [{ label: "Wi-Fi & data", x: 110, y: 120, clickable: true }]);
});

test("agent tool rejects shell text and a second active target in the same workspace", async () => {
  const { androidAgent } = await import("../server/agent.ts");
  const a = androidAgent(),
    signal = new AbortController().signal;
  const ctx = { agent: { workspaceId: "one" }, signal };
  const calls = [];
  const run = async (command) => {
    calls.push(command);
    return Buffer.alloc(0);
  };
  a.attach("one", "one", signal, run);
  assert.equal((await a.tool.execute({ action: "type", text: "test; echo hi" }, ctx)).isError, true);
  a.attach("two", "one", signal, run);
  assert.equal((await a.tool.execute({ action: "tap", x: 60, y: 120 }, ctx)).isError, true);
  assert.equal(calls.length, 0);
  await a.detach("one");
  await a.detach("two");
});

test("adb selection uses locally installed tools and respects explicit paths", async () => {
  const { findAdb } = await import("../server/adb.ts");
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(tmpdir() + "/user-adb-");
  try {
    await mkdir(root + "/platform-tools");
    await writeFile(root + "/adb", "", { mode: 0o700 });
    await writeFile(root + "/platform-tools/adb", "", { mode: 0o700 });
    const env = { ANDROID_HOME: root, PATH: root };
    assert.equal(findAdb(env), root + "/platform-tools/adb");
    assert.equal(findAdb({ ...env, PASEO_ADB: root + "/adb" }), root + "/adb");
    assert.throws(() => findAdb({ PASEO_ADB: root + "/missing" }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("wireless connections use distinct pairing and connection commands without leaking the code on failure", async () => {
  const { wireless } = await import("../server/adb.ts");
  const calls = [];
  const api = {
    pair: async (host, pin) => calls.push(["pair", host, pin]),
    connect: async (host) => calls.push(["connect", host]),
  };
  const address = "192.168.10.8:34567",
    code = "013376";
  await wireless({ address, code }, api);
  await wireless({ address: "192.168.10.8:45678" }, api);
  assert.deepEqual(calls, [
    ["pair", address, code],
    ["connect", "192.168.10.8:45678"],
  ]);
  for (const bad of ["192.0.2.1:0", "abc", "192.168.10.8:3567;help", "192.168.10.8:70000"])
    await assert.rejects(wireless({ address: bad }, api));
  await assert.rejects(wireless({ address, code: "123" }, api));
  await assert.rejects(
    wireless(
      { address, code },
      {
        ...api,
        pair: async () => {
          throw Error(code);
        },
      }
    ),
    (e) => !e.message.includes(code)
  );
  assert.equal(calls.length, 2);
});

test("reuse an existing local ADB server, list USB and wireless devices, and pair without an adb executable", async () => {
  const { createServer } = await import("node:net");
  const { once } = await import("node:events");
  const { deviceRows, wireless } = await import("../server/adb.ts");
  const { androidConnections } = await import("../server/devices.ts");
  const previous = [process.env.ADB_SERVER_SOCKET, process.env.PASEO_ADB];
  const requests = [];
  const service = createServer((socket) => {
    let buf = "";
    socket.on("data", (chunk) => {
      buf += chunk;
      if (buf.length < 4 || buf.length < 4 + parseInt(buf.slice(0, 4), 16)) return;
      const cmd = buf.slice(4);
      requests.push(cmd);
      const response =
        cmd === "host:version"
          ? "0029"
          : cmd === "host:devices-l"
          ? "ABCD device usb:2-1 model:Test_Phone transport_id:4\nadb-XYZ._adb-tls-connect._tcp device model:Test_Wifi transport_id:5\n"
          : cmd.startsWith("host:pair:")
          ? "Successfully paired to 192.168.0.2:33111"
          : "connected to 192.168.0.2:44555";
      socket.end("OKAY" + response.length.toString(16).padStart(4, "0") + response);
    });
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  try {
    process.env.ADB_SERVER_SOCKET = "tcp:127.0.0.1:" + service.address().port;
    process.env.PASEO_ADB = "/nonexistent/test-adb";
    const list = androidConnections(await deviceRows());
    assert.deepEqual(
      list.map((d) => [d.physical, d.connection, d.transport]),
      [
        [true, "USB", "4"],
        [true, "Wi-Fi", "5"],
      ]
    );
    await wireless({ address: "192.168.0.2:33111", code: "000123" });
    await wireless({ address: "192.168.0.2:44555" });
    assert.deepEqual(
      requests.filter((c) => c !== "host:version"),
      ["host:devices-l", "host:pair:000123:192.168.0.2:33111", "host:connect:192.168.0.2:44555"]
    );
  } finally {
    service.close();
    for (const [idx, key] of ["ADB_SERVER_SOCKET", "PASEO_ADB"].entries()) {
      if (previous[idx] === undefined) delete process.env[key];
      else process.env[key] = previous[idx];
    }
  }
});

test("handoff removes temporary screenshots while the preview stays open", async () => {
  const { androidAgent } = await import("../server/agent.ts");
  const { existsSync } = await import("node:fs");
  const a = androidAgent(),
    signal = new AbortController().signal;
  const png = Buffer.alloc(32);
  png.writeUInt32BE(0x89504e47);
  a.attach("s", "w", signal, async () => png);
  const ctx = { agent: { workspaceId: "w" }, signal };
  try {
    const { file } = JSON.parse((await a.tool.execute({ action: "screenshot" }, ctx)).text);
    assert.equal(existsSync(file), true);
    assert.ok(!(await a.tool.execute({ action: "handoff" }, ctx)).isError);
    assert.equal(existsSync(file), false);
  } finally {
    await a.detach("s");
  }
});

test("start a missing local ADB service with the configured executable and no other command", async () => {
  const { localAdb } = await import("../server/adb.ts");
  const { mkdtemp, readFile, writeFile, rm } = await import("node:fs/promises");
  const root = await mkdtemp("/tmp/paseo-adb-");
  const previous = [process.env.ADB_SERVER_SOCKET, process.env.PASEO_ADB];
  try {
    process.env.ADB_SERVER_SOCKET = "localfilesystem:" + root + "/unstarted.sock";
    process.env.PASEO_ADB = root + "/my adb";
    await writeFile(process.env.PASEO_ADB, '#!/bin/sh\nprintf "%s\\n" "$@" > "' + root + '/args"\n', {
      mode: 0o700,
    });
    await localAdb();
    assert.equal(await readFile(root + "/args", "utf8"), "start-server\n");
  } finally {
    for (const [idx, key] of ["ADB_SERVER_SOCKET", "PASEO_ADB"].entries()) {
      if (previous[idx] === undefined) delete process.env[key];
      else process.env[key] = previous[idx];
    }
    await rm(root, { recursive: true, force: true });
  }
});
