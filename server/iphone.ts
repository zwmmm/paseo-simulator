import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { cache } from "./devices";
import { avccPackets } from "./frames";
import type { Stream } from "./stream";

const bridge = join(cache, "iphone-09a3a9c6");

export const streamIphone: Stream = async (udid, { connection, signal, ready, push }) => {
  if (signal.aborted) return;
  if (!connection) throw new Error("请刷新后重新选择 iPhone");
  const child = spawn(bridge, [udid, connection], { stdio: ["pipe", "pipe", "pipe", "pipe"] });
  const video = child.stdio[3]!;
  let message = "";
  child.stderr.on("data", (bytes) => {
    message = (message + bytes.toString()).slice(-500);
  });
  child.on("error", () => {
    message = "无法启动 iPhone 连接程序，请按插件说明在 Mac 上构建。";
  });
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const closed = new Promise<void>((done) => child.once("close", () => done()));
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    child.stdin.end();
    child.kill();
    const force = setTimeout(() => child.kill("SIGKILL"), 2000);
    force.unref();
    void closed.then(() => clearTimeout(force));
  }
  child.stdin.on("error", stop);
  signal.addEventListener("abort", stop, { once: true });

  // One reply per request. Manual touches and the workspace tool share the same session.
  let last = Promise.resolve();
  function send(command: object, cancel = signal) {
    const job = last.then(async () => {
      if (stopping || signal.aborted || cancel.aborted) throw new Error("操作已取消");
      if (cancel !== signal) cancel.addEventListener("abort", stop, { once: true });
      try {
        child.stdin.write(JSON.stringify(command) + "\n");
        const reply = await replies.next();
        if (reply.done || cancel.aborted) throw new Error("iPhone 控制已断开");
        const { ok, text } = JSON.parse(reply.value);
        if (!ok) throw new Error(text || "iPhone 操作失败");
        return String(text || "操作已发送，可用 observe 检查结果。");
      } finally {
        if (cancel !== signal) cancel.removeEventListener("abort", stop);
      }
    });
    last = job.then(
      () => {},
      () => {}
    );
    return job;
  }
  try {
    if (!(video instanceof Readable)) throw new Error("无法打开 iPhone 视频通道");
    let connected = false;
    for await (const packet of avccPackets(video)) {
      if (signal.aborted) break;
      if (!connected) {
        if (packet[0] !== 5) throw new Error("未收到 iPhone 视频配置");
        await ready(
          async (action) => {
            if (action.type !== "home" && action.type !== "touch") throw new Error("iPhone 不支持此按键");
            await send(action);
          },
          undefined,
          send
        );
        connected = true;
      }
      await push(packet);
    }
    if (!signal.aborted) {
      await closed;
      throw new Error(message.trim().split("\n").at(-1) || "iPhone 已断开");
    }
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await closed;
  }
};
