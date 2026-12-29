import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ScrcpyControlMessageType, ScrcpySetClipboardControlMessage } from "@yume-chan/scrcpy";
import { escapeArg } from "@yume-chan/adb";
import type { AndroidCommand, AndroidInput } from "./android-actions";
import { findAdb, localAdb } from "./adb";
import { AdbScrcpyClient, AdbScrcpyOptions3_3_3 } from "@yume-chan/adb-scrcpy";
import { ReadableStream, type AbortSignal as AdbAbortSignal } from "@yume-chan/stream-extra";
import { point } from "../shared/video";
import { cache, run } from "./devices";
import type { Stream } from "./stream";

export const streamAndroid: Stream = async (serial, { signal, push, ready, transport, connection }) => {
  const bytes = await readFile(join(cache, "scrcpy-server-v3.3.3"));
  if (
    createHash("sha256").update(bytes).digest("hex") !==
    "7e70323ba7f259649dd4acce97ac4fefbae8102b2c6d91e2e7be613fd5354be0"
  )
    throw new Error("scrcpy-server 3.3.3 校验失败");
  const adb = await (await localAdb()).createAdb(transport ? { transportId: BigInt(transport) } : { serial });
  if (adb.serial !== serial) {
    await adb.close();
    throw new Error("连接已发生变化，请重新选择设备");
  }
  const scid = randomBytes(4).toString("hex").slice(0, 7);
  const path = "/data/local/tmp/paseo-simulator-" + scid + ".jar";
  let client: AdbScrcpyClient<AdbScrcpyOptions3_3_3<true>> | undefined;
  let closing: Promise<void> | undefined;
  const stop = () => {
    closing ??= client?.close().catch(() => {});
  };
  let command: AndroidCommand | undefined;
  try {
    if (signal.aborted) throw new Error("连接已取消");
    const pushJar = (destination: string) =>
      AdbScrcpyClient.pushServer(
        adb,
        new ReadableStream({
          start(c) {
            c.enqueue(bytes);
            c.close();
          },
        }),
        destination
      );
    await pushJar(path);
    client = await AdbScrcpyClient.start(
      adb,
      path,
      new AdbScrcpyOptions3_3_3({
        video: true,
        audio: false,
        control: true,
        videoCodec: "h264",
        maxSize: 0,
        maxFps: 60,
        videoBitRate: connection === "Wi-Fi" ? 4_000_000 : 8_000_000,
        powerOn: false,
        clipboardAutosync: false,
        tunnelForward: true,
        scid,
      })
    );
    if (signal.aborted) throw new Error("连接已取消");
    signal.addEventListener("abort", stop, { once: true });
    const output = client.output.getReader();
    void (async () => {
      while (!(await output.read()).done) {}
    })().catch(stop);
    const video = await client.videoStream;
    const ctrl = client.controller!;
    type Key = Parameters<typeof ctrl.injectKeyCode>[0];
    const input: AndroidInput = {
      size: () => ({ width: video.width, height: video.height }),
      async key(keyCode, metaState = 0) {
        for (const action of [0, 1] as const)
          await ctrl.injectKeyCode({
            action,
            keyCode: keyCode as Key["keyCode"],
            repeat: 0,
            metaState: metaState as Key["metaState"],
          });
      },
      text: (content) =>
        /^[a-zA-Z0-9 .,]{1,150}$/.test(content)
          ? ctrl.injectText(content)
          : ctrl.write(
              ScrcpySetClipboardControlMessage.serialize({
                type: ScrcpyControlMessageType.SetClipboard,
                sequence: 0n,
                paste: true,
                content,
              })
            ),
      async touch(phase, id, x, y) {
        const action = ({ down: 0, move: 2, up: 1 } as const)[phase];
        await ctrl.injectTouch({
          action,
          pointerId: BigInt(id),
          pointerX: x,
          pointerY: y,
          videoWidth: video.width,
          videoHeight: video.height,
          pressure: action === 1 ? 0 : 1,
          actionButton: 0,
          buttons: 0,
        });
      },
    };
    const transportId = "transportId" in adb.transport ? String(adb.transport.transportId) : transport;
    const shell: AndroidCommand = async (args, abort) => {
      const proc = await adb.subprocess.noneProtocol.spawn(
        args.map(escapeArg),
        abort as AbortSignal & AdbAbortSignal
      );
      void proc.exited.catch(() => {});
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of proc.output) {
        size += chunk.length;
        if (size > 24 * 1024 * 1024) throw new Error("Android 响应过大");
        chunks.push(chunk);
      }
      await proc.exited;
      return Buffer.concat(chunks, size);
    };
    command = shell;
    command.serial = serial;
    command.input = input;
    command.cli = (args, abort) => {
      const target = transportId && args[0] !== "emu" ? ["-t", transportId] : ["-s", serial];
      return run(findAdb(), [...target, ...args], abort, 60000);
    };
    command.listApps = async (abort) => {
      const jar = path + ".apps";
      await pushJar(jar);
      try {
        return (
          await shell(
            [
              "env",
              "CLASSPATH=" + jar,
              "app_process",
              "/",
              "com.genymobile.scrcpy.Server",
              "3.3.3",
              "list_apps=true",
            ],
            abort
          )
        ).toString();
      } finally {
        await shell(
          ["rm", "-f", jar],
          (AbortSignal as typeof AbortSignal & { timeout(ms: number): AbortSignal }).timeout(2500)
        ).catch(() => {});
      }
    };
    await ready(async (event) => {
      if (event.type === "touch") {
        const { x, y } = point(event.x, event.y, video.width, video.height);
        return input.touch(event.phase, 0, x, y);
      }
      return input.key(
        (
          {
            home: 3,
            back: 4,
            "volume-up": 24,
            "volume-down": 25,
            power: 26,
            "app-switcher": 187,
            mute: 164,
          } as const
        )[event.type]
      );
    }, command);
    const reader = video.stream.getReader();
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      const tag = value.type === "configuration" ? 1 : value.keyframe ? 2 : 3;
      const packet = new Uint8Array(1 + value.data.byteLength);
      packet[0] = tag;
      packet.set(value.data, 1);
      await push(packet);
    }
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await closing;
    try {
      await command?.cleanup?.();
    } finally {
      await adb.close();
    }
  }
};
