import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { GifReader } from "omggif";
import jsQR from "jsqr";
import { pairWithQr } from "../server/adb.ts";

function scan(src) {
  const img = new GifReader(Buffer.from(src.split(",")[1], "base64"));
  const rgba = new Uint8ClampedArray(img.width * img.height * 4);
  img.decodeAndBlitFrameRGBA(0, rgba);
  const decoded = jsQR(rgba, img.width, img.height);
  assert.ok(decoded);
  const fields = decoded.data.match(/^WIFI:T:ADB;S:([A-Za-z0-9-]+);P:([A-Za-z0-9]+);;$/);
  assert.ok(fields);
  return { name: fields[1], password: fields[2] };
}

async function adbServer(t, respond) {
  const server = createServer((socket) => {
    let buf = "";
    socket.on("data", (data) => {
      buf += data;
      if (buf.length < 4 || buf.length < 4 + parseInt(buf.slice(0, 4), 16)) return;
      const cmd = buf.slice(4);
      const reply =
        cmd === "host:version" ? "0029" : cmd === "host:mdns:check" ? "mdns daemon version" : respond(cmd);
      const status = cmd.startsWith("host:pair:") ? "OKAYOKAY" : "OKAY";
      socket.end(status + reply.length.toString(16).padStart(4, "0") + reply);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const old = process.env.ADB_SERVER_SOCKET;
  process.env.ADB_SERVER_SOCKET = "tcp:127.0.0.1:" + server.address().port;
  t.after(() => {
    server.close();
    if (old === undefined) delete process.env.ADB_SERVER_SOCKET;
    else process.env.ADB_SERVER_SOCKET = old;
  });
}

test(
  "a scanned QR pairs only its own service and connects to the returned phone GUID",
  { timeout: 6000 },
  async (t) => {
    let qr,
      paired = false,
      online = false;
    const events = [];
    await adbServer(t, (cmd) => {
      if (cmd === "host:mdns:services")
        return [
          "other\t_adb-tls-pairing._tcp\t192.0.2.9:35001",
          qr.name + "\t_adb-tls-pairing._tcp.\t192.0.2.7:35001",
          "adb-unrelated\t_adb-tls-connect._tcp\t192.0.2.7:39001",
          "adb-test\t_adb-tls-connect._tcp.\t192.0.2.7:39002",
        ].join("\n");
      if (cmd.startsWith("host:pair:")) {
        assert.equal(cmd, "host:pair:" + qr.password + ":192.0.2.7:35001");
        paired = true;
        return "Successfully paired to 192.0.2.7:35001 [guid=adb-test]";
      }
      if (cmd === "host:devices-l") return online ? "192.0.2.7:39002 device model:Test transport_id:4\n" : "";
      assert.equal(cmd, "host:connect:192.0.2.7:39002");
      assert.ok(paired);
      online = true;
      return "connected to 192.0.2.7:39002";
    });
    await pairWithQr({
      signal: new AbortController().signal,
      push: async (event) => {
        events.push(event.state);
        if (event.state === "waiting") qr = scan(event.src);
      },
    });
    assert.ok(online);
    assert.deepEqual(events, ["waiting", "pairing", "connected"]);
  }
);

test("closing a QR stops discovery and reopening issues a different code", async (t) => {
  const seen = [];
  await adbServer(t, (cmd) => assert.fail("unexpected request " + cmd.split(":")[1]));
  for (let i = 0; i < 2; i++) {
    const cancel = new AbortController();
    await pairWithQr({
      signal: cancel.signal,
      push: async (event) => {
        seen.push(scan(event.src));
        cancel.abort();
      },
    });
  }
  assert.notEqual(seen[0].name, seen[1].name);
  assert.notEqual(seen[0].password, seen[1].password);
});

test("an expired QR stops without pairing", async (t) => {
  const events = [];
  await adbServer(t, () => assert.fail("expired code still searching"));
  const now = Date.now();
  await pairWithQr({
    signal: new AbortController().signal,
    push: async (event) => {
      events.push(event.state);
      if (event.state === "waiting") t.mock.method(Date, "now", () => now + 121000);
    },
  });
  assert.deepEqual(events, ["waiting", "expired"]);
});
