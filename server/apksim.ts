import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  statSync,
  closeSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { point } from "../shared/video.ts";
import { avccPackets } from "./frames.ts";
import type { Stream } from "./stream";

export function findApksim() {
  for (const dir of ["/opt/homebrew/bin", ...(process.env.PATH ?? "").split(delimiter)]) {
    if (!isAbsolute(dir)) continue;
    const binary = join(dir, "apksim");
    try {
      if (!statSync(binary).isFile()) continue;
      accessSync(binary, constants.X_OK);
      return realpathSync(binary);
    } catch {
      continue;
    }
  }
}

export async function chooseApk() {
  if (!findApksim()) return false;
  try {
    const { stdout } = await promisify(execFile)(
      "/usr/bin/osascript",
      ["-e", 'POSIX path of (choose file with prompt "选择可信的 APK" of type {"apk"})'],
      { timeout: 25000, killSignal: "SIGKILL" }
    );
    return stdout.replace(/\n$/, "");
  } catch (error) {
    if (String(error).includes("-128")) return null;
    if (error instanceof Error && "killed" in error && error.killed)
      throw new Error("选择 APK 超时，请重新打开");
    throw new Error("无法在 Mac 上选择 APK");
  }
}

export function validateApk(path: string) {
  if (!isAbsolute(path) || extname(path).toLowerCase() !== ".apk" || !lstatSync(path).isFile())
    throw new Error("请选择本地 APK 普通文件");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const magic = Buffer.alloc(4);
    readSync(fd, magic);
    if (magic.readUInt32BE() !== 0x504b0304) throw new Error("无效的 APK 文件");
  } finally {
    closeSync(fd);
  }
}

export function apkPackets(frame: Buffer) {
  if (frame.length <= 21) throw new Error("APK 视频帧不完整");
  const data = frame.subarray(21);
  const packet = (tag: number, bytes: Buffer) => Buffer.concat([Buffer.from([tag]), bytes]);
  if (frame[20] === 2) return [packet(8, data)];
  if (!frame[20]) return [packet(3, data)];
  const prefix = Buffer.from([0, 0, 1]);
  let start = -1;
  for (let i = data.indexOf(prefix); i >= 0; i = data.indexOf(prefix, i + 3)) {
    const offset = i && data[i - 1] === 0 ? i - 1 : i;
    const type = data[i + 3] & 31;
    if (type === 7) start = offset;
    if (type === 5 && start >= 0)
      return [packet(1, data.subarray(start, offset)), packet(2, data.subarray(offset))];
  }
  throw new Error("无效的 APK 关键帧");
}

// Keep bytes following the stream acknowledgement in the socket's read buffer.
async function command(socket: Socket, line: string, expected = "ok") {
  if (socket.destroyed || /[\r\n]/.test(line)) throw new Error("apksim 控制连接不可用");
  socket.setTimeout(5000);
  socket.write(line + "\n");
  let reply = "";
  for await (const bytes of socket.iterator({ destroyOnReturn: false })) {
    const end = bytes.indexOf(10);
    const chunk = end < 0 ? bytes : bytes.subarray(0, end);
    reply += chunk.toString();
    if (reply.length > expected.length + 1) break;
    if (end < 0) continue;
    if (end + 1 < bytes.length) socket.unshift(bytes.subarray(end + 1));
    socket.setTimeout(0);
    if (reply.trimEnd() === expected) return;
    break;
  }
  throw new Error("apksim 控制命令失败");
}

function launch(binary: string, path: string, workspaceId: string, remove: () => void) {
  const dir = mkdtempSync(join(tmpdir(), "paseo-apk-"));
  const file = join(dir, "token");
  const token = randomBytes(32).toString("hex");
  function spawnApp() {
    try {
      writeFileSync(file, token, { mode: 0o600 });
      return spawn(
        binary,
        [
          "--no-defaults",
          "--no-sandbox",
          "--headless",
          "--device",
          "411x891@3",
          "--control",
          "auto",
          "--control-token-file",
          file,
          path,
        ],
        { env: { ...process.env, APKSIM_STANDBY: "0" } }
      );
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }
  const child = spawnApp();
  const id = randomUUID();
  const lifetime = new AbortController();
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => {
      rmSync(dir, { recursive: true, force: true });
      resolve();
    })
  );
  // Reap launches that never reached the tab. Video subscriptions do not own the process.
  const expiry = setTimeout(stop, 60000);
  function stop() {
    if (lifetime.signal.aborted) return closed;
    clearTimeout(expiry);
    remove();
    lifetime.abort();
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill();
      const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
      void closed.then(() => clearTimeout(timer));
    }
    return closed;
  }
  function retain() {
    clearTimeout(expiry);
    return closed;
  }
  const port = new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("apksim 启动超时"));
      void stop();
    }, 20000);
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(error.code === "ENOENT" || error.code === "EACCES" ? error : new Error("无法启动 apksim"));
      void stop();
    });
    child.once("close", () => {
      clearTimeout(timer);
      reject(new Error("apksim 已退出，请检查 APK 是否有效且兼容"));
      void stop();
    });
    for (const input of [child.stdout, child.stderr]) {
      createInterface({ input }).on("line", (line) => {
        const match = /^\[apksim\] control port (\d+)\s*$/.exec(line);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
    }
  });
  const version = port
    .then(() => promisify(execFile)(binary, ["--version"], { timeout: 3000 }))
    .then(({ stdout }) => /^apksim (\d+\.\d+\.\d+)$/.exec(stdout.trim())?.[1])
    .catch(() => undefined);
  const stream: Stream = async (_, { signal, push, ready }) => {
    const address = await port;
    if (signal.aborted || lifetime.signal.aborted) return;
    const openSocket = () => {
      const socket = connect(address, "127.0.0.1");
      socket.on("timeout", () => socket.destroy());
      socket.on("error", () => socket.destroy());
      return socket;
    };
    const video = openSocket();
    const input = openSocket();
    function close() {
      video.destroy();
      input.destroy();
    }
    signal.addEventListener("abort", close);
    lifetime.signal.addEventListener("abort", close);
    input.on("close", () => video.destroy());
    try {
      await Promise.all([video, input].map((s) => command(s, "auth " + token)));
      await command(video, "stream 80 h264 8000 still bars", "ok stream h264");
      video.setTimeout(25000);
      let width = 0,
        height = 0;
      // A high-detail 3x PNG can approach the 13 MB raw pixel size.
      for await (const frame of avccPackets(video, 16 * 1024 * 1024)) {
        if (signal.aborted || lifetime.signal.aborted) return;
        const packets = apkPackets(frame);
        const first = !width;
        width = frame.readUInt32BE(0);
        height = frame.readUInt32BE(4);
        if (first) {
          video.setTimeout(0);
          await ready(async (action) => {
            let line = "back";
            if (action.type === "touch") {
              const { x, y } = point(action.x, action.y, width, height);
              line = `touch ${action.phase} ${x} ${y}`;
            } else if (action.type !== "back") throw new Error("APK 不支持此操作");
            await command(input, line);
          });
        }
        for (const packet of packets) await push(packet);
      }
      if (!signal.aborted) throw new Error("apksim 已断开");
    } catch (error) {
      if (!signal.aborted && !lifetime.signal.aborted) throw error;
    } finally {
      signal.removeEventListener("abort", close);
      lifetime.signal.removeEventListener("abort", close);
      close();
    }
  };
  async function connection() {
    const [address, installed] = await Promise.all([port, version]);
    if (lifetime.signal.aborted) throw new Error("APK 预览已结束");
    if (!installed) throw new Error("无法获取 apksim 版本");
    const drive = join(dirname(binary), "scripts", "drive.py");
    if (!statSync(drive, { throwIfNoEntry: false })?.isFile())
      throw new Error("当前 apksim 安装中未找到 scripts/drive.py");
    const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
    return {
      previewId: id,
      name: basename(path),
      host: "127.0.0.1",
      port: address,
      version: installed,
      docs: `https://github.com/aglose/apksim/blob/v${installed}/docs/internals/control-commands.md`,
      drive,
      APKSIM_CONTROL_TOKEN_FILE: file,
      example: `APKSIM_CONTROL_TOKEN_FILE=${quote(file)} python3 ${quote(drive)} ${address} 'nodes'`,
    };
  }
  return { id, workspaceId, path, port, stream, stop, retain, connection };
}

export function previews() {
  const apps = new Map<string, ReturnType<typeof launch>>();
  const input = z.object({ previewId: z.string().uuid().optional() }).strict();
  const tool = defineAgentTool({
    name: "apksim_connection",
    description:
      "Get full-control connection details for a running APK preview in this workspace, even when hidden. " +
      "If multiple previews exist, select the intended previewId. Use the returned versioned docs and drive.py " +
      "on the same Mac as the same user. Never print token contents, launch again or fall back to android_control. " +
      "No read-only mode. Access ends when the preview stops or exits.",
    input,
    async execute(raw, { agent }) {
      const parsed = input.safeParse(raw);
      if (!parsed.success) return { isError: true, text: "仅支持可选的 previewId，APK 不提供只读连接" };
      const { previewId } = parsed.data;
      const matches = [...apps.values()].filter(
        (a) => a.workspaceId === agent.workspaceId && (!previewId || a.id === previewId)
      );
      if (!matches.length) return { isError: true, text: "当前工作区没有匹配的 APK 预览" };
      if (matches.length > 1) {
        const previews = matches.map(({ id, path }) => ({ id, name: basename(path) }));
        return { text: JSON.stringify({ previews }) };
      }
      try {
        return { text: JSON.stringify(await matches[0].connection()) };
      } catch (error) {
        return { isError: true, text: error instanceof Error ? error.message : "APK 连接不可用" };
      }
    },
  });
  return {
    tool,
    async start(workspaceId: string, path: string) {
      validateApk(path);
      let app = [...apps.values()].find((a) => a.workspaceId === workspaceId && a.path === path);
      if (!app) {
        const binary = findApksim();
        if (!binary) return null;
        const created = launch(binary, path, workspaceId, () => apps.delete(created.id));
        apps.set(created.id, created);
        app = created;
      }
      try {
        await app.port;
      } catch (error) {
        if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "EACCES"))
          return null;
        throw error;
      }
      return { id: app.id, name: basename(path) };
    },
    get(workspaceId: string, id: string) {
      const app = apps.get(id);
      if (!app || app.workspaceId !== workspaceId) throw new Error("APK 预览已结束，请重新选择文件");
      return app;
    },
    close: () => Promise.all([...apps.values()].map((a) => a.stop())),
  };
}
