import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { point } from "../shared/video";
import { cache, run } from "./devices";
import { avccPackets, idleRate } from "./frames";
import type { Stream } from "./stream";

const bin = join(cache, "baguette-0.6.0", "Baguette");

function openInput(args: string[]) {
  const child = spawn(bin, ["input", ...args]);
  child.stderr.resume();
  child.on("error", () => child.kill());
  child.stdin.on("error", () => child.kill());
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    async send(message: object) {
      child.stdin.write(JSON.stringify(message) + "\n");
      const reply = await replies.next();
      if (reply.done) throw new Error("iOS 输入已断开");
      const ack = JSON.parse(reply.value);
      if (!ack.ok) throw new Error(ack.error || "iOS 输入失败");
    },
    close() {
      child.stdin.end();
    },
  };
}

export const streamIos: Stream = async (udid, { signal, push, ready }) => {
  const args = ["--udid", udid];
  if (signal.aborted) return;
  const video = spawn(bin, [
    "stream",
    ...args,
    "--format",
    "avcc",
    "--scale",
    "1",
    "--fps",
    "60",
    "--bitrate",
    "8000000",
  ]);
  const rate = idleRate();
  function tune(event: number | "input" | "keyframe") {
    const fps = rate(event);
    if (fps) video.stdin.write(JSON.stringify({ cmd: "set_fps", fps }) + "\n");
  }
  let input: ReturnType<typeof openInput> | undefined;
  let screen: { width: number; height: number } | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(idle);
    input?.close();
    input = undefined;
  };
  const stop = () => {
    release();
    video.kill();
  };
  let message = "";
  video.stderr.on("data", (chunk) => {
    message = (message + chunk.toString()).slice(-600);
  });
  video.on("error", (e) => {
    message = e.message;
    stop();
  });
  video.stdin.on("error", stop);
  signal.addEventListener("abort", stop, { once: true });
  try {
    await ready(async (action) => {
      if (action.type === "back") throw new Error("iOS 不提供返回键");
      clearTimeout(idle);
      tune("input");
      const channel = (input ??= openInput(args));
      if (action.type === "touch") {
        if (!screen) {
          const { screen: info } = JSON.parse(await run(bin, ["chrome", "layout", ...args], signal));
          if (!(info.width > 0 && info.height > 0)) throw new Error("无法读取模拟器尺寸");
          screen = { width: info.width, height: info.height };
        }
        await channel.send({
          type: "touch1-" + action.phase,
          ...point(action.x, action.y, screen.width, screen.height),
          ...screen,
        });
      } else {
        const button = action.type === "mute" ? "action" : action.type;
        await channel.send({ type: "button", button, duration: action.type === "mute" ? 0.8 : 0 });
      }
      if (!signal.aborted && (action.type !== "touch" || action.phase === "up"))
        idle = setTimeout(release, 3500);
    });
    for await (const packet of avccPackets(video.stdout)) {
      if (signal.aborted) break;
      if (packet[0] === 2) tune("keyframe");
      if (packet[0] === 3) tune(packet.length);
      if (packet[0] !== 4) await push(packet);
    }
    if (!signal.aborted) throw new Error(message || "iOS 画面已断开");
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
};
