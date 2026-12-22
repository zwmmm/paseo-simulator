import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { QrEvent } from "../shared/contracts";
import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { isIPv4 } from "node:net";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { AdbServerClient } from "@yume-chan/adb";
import { AdbServerNodeTcpConnector } from "@yume-chan/adb-server-node-tcp";

export function findAdb(env: NodeJS.ProcessEnv = process.env) {
  const sdk = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(env.HOME || homedir(), "Library/Android/sdk")];
  const dirs = [
    ...sdk.filter((d): d is string => !!d).map((d) => join(d, "platform-tools")),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...(env.PATH ?? "").split(delimiter),
  ];
  const files = env.PASEO_ADB ? [env.PASEO_ADB] : dirs.map((d) => join(d, "adb"));
  const found = files.find((file) => {
    if (!isAbsolute(file)) return false;
    try {
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  });
  if (!found)
    throw new Error("未找到可执行的 adb。请安装 Android 平台工具，或将 PASEO_ADB 设为本机 adb 的绝对路径。");
  return found;
}

function endpoint() {
  const env = process.env;
  const socket = env.ADB_SERVER_SOCKET;
  if (socket?.startsWith("localfilesystem:")) return { path: socket.slice(16) };
  const match = socket?.match(/^tcp:(?:(127\.0\.0\.1|localhost)?:)?(\d+)$/);
  const port = Number(match?.[2] ?? env.ANDROID_ADB_SERVER_PORT ?? 5037);
  if (
    (socket && !match) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    (!socket &&
      env.ANDROID_ADB_SERVER_ADDRESS &&
      !["127.0.0.1", "localhost"].includes(env.ANDROID_ADB_SERVER_ADDRESS))
  )
    throw new Error("仅支持本机的 ADB 服务，请检查 ADB_SERVER_SOCKET");
  return { host: "127.0.0.1", port };
}

export async function localAdb() {
  const client = new AdbServerClient(new AdbServerNodeTcpConnector(endpoint()));
  try {
    await client.getVersion();
  } catch (e) {
    if (!["ECONNREFUSED", "ENOENT"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
    await promisify(execFile)(findAdb(), ["start-server"], { timeout: 12000 });
  }
  return client;
}

export async function androidProperty(
  serial: string,
  property: "ro.boot.qemu.avd_name" | "sys.boot_completed"
) {
  const adb = await (await localAdb()).createAdb({ serial });
  try {
    return (await adb.subprocess.noneProtocol.spawnWaitText(["getprop", property])).trim();
  } finally {
    await adb.close();
  }
}

export async function deviceRows() {
  const connection = await (await localAdb()).createConnection("host:devices-l");
  try {
    return await connection.readString();
  } finally {
    await connection.dispose();
  }
}

function addressHost(address: string) {
  const parts = address.match(/^([\d.]+):(\d{1,5})$/);
  if (parts && isIPv4(parts[1]) && +parts[2] > 0 && +parts[2] <= 65535) return parts[1];
}

// ADB versions may send a second OKAY before the length-prefixed pairing result.
async function pair(client: AdbServerClient, address: string, password: string) {
  const socket = await client.createConnection("host:pair:" + password + ":" + address);
  try {
    const header = Buffer.from(await socket.readExactly(4)).toString("ascii");
    const reply =
      header === "OKAY"
        ? await socket.readString()
        : /^[0-9a-f]{4}$/i.test(header)
        ? Buffer.from(await socket.readExactly(parseInt(header, 16))).toString()
        : "";
    const success = reply.trim().match(/^Successfully paired to \S+(?: \[guid=([^\]]+)\])?$/);
    if (!success) throw new Error("配对失败");
    return success[1];
  } finally {
    await socket.dispose();
  }
}

type Pairing = { address: string; code?: string };
export async function wireless(
  { address, code }: Pairing,
  api?: Pick<AdbServerClient["wireless"], "pair" | "connect">
) {
  if (!addressHost(address)) throw new Error("请输入手机显示的 IP 地址和端口");
  if (code !== undefined && !/^\d{6}$/.test(code)) throw new Error("请输入六位配对码");
  const commands = api ?? {
    pair: async (host: string, password: string) => pair(await localAdb(), host, password),
    connect: async (host: string) => (await localAdb()).wireless.connect(host),
  };
  try {
    if (code !== undefined) await commands.pair(address, code);
    else await commands.connect(address);
  } catch (e) {
    if (code === undefined && e instanceof AdbServerClient.AlreadyConnectedError) return true;
    throw new Error(
      code === undefined
        ? "连接失败，请使用无线调试主页的连接端口"
        : "配对失败，请确认配对端口和最新的六位配对码"
    );
  }
  return true;
}

type Services = Awaited<ReturnType<AdbServerClient["mDns"]["getServices"]>>;
function endpointFor(services: Services, kind: "pairing" | "connect", name?: string, host?: string) {
  const matches = services.filter(
    (s) =>
      s.service?.trim().replace(/\.$/, "") === "_adb-tls-" + kind + "._tcp" &&
      (!name || s.name.trim() === name) &&
      s.address &&
      addressHost(s.address.trim()) &&
      (!host || addressHost(s.address.trim()) === host)
  );
  return matches.length === 1 ? matches[0].address.trim() : undefined;
}

async function connectPaired(
  client: AdbServerClient,
  guid: string | undefined,
  host: string,
  signal: AbortSignal
) {
  let target: string | undefined;
  for (let i = 0; i < 10 && !signal.aborted; i++) {
    const devices = await client.getDevices(["device"]);
    if (
      devices.some(
        (d) => d.serial === target || (guid && (d.serial === guid || d.serial.startsWith(guid + ".")))
      )
    )
      return true;
    if (!target) {
      target = endpointFor(await client.mDns.getServices(), "connect", guid, host);
      if (target && !signal.aborted) await wireless({ address: target }, client.wireless);
    }
    await delay(500, undefined, { signal });
  }
  return false;
}

export async function pairWithQr({
  signal,
  push,
}: {
  signal: AbortSignal;
  push: (event: QrEvent) => Promise<void>;
}) {
  const client = await localAdb();
  if (!(await client.mDns.check().catch(() => false)))
    throw new Error("本机 ADB 无法发现局域网设备，请改用六位配对码。");
  const { default: createQr } = await import("qrcode-generator");
  const name = "paseo-" + randomBytes(8).toString("hex");
  const password = randomBytes(12).toString("hex");
  const qr = createQr(0, "M");
  qr.addData("WIFI:T:ADB;S:" + name + ";P:" + password + ";;");
  qr.make();
  const deadline = Date.now() + 90000;
  if (signal.aborted) return;
  await push({ state: "waiting", src: qr.createDataURL(4, 16) });
  try {
    while (!signal.aborted && Date.now() < deadline) {
      const address = endpointFor(await client.mDns.getServices(), "pairing", name);
      if (signal.aborted) return;
      if (Date.now() >= deadline) break;
      if (!address) {
        await delay(750, undefined, { signal });
        continue;
      }
      await push({ state: "pairing" });
      if (signal.aborted) return;
      const guid = await pair(client, address, password);
      if (signal.aborted) return;
      const online = await connectPaired(client, guid, addressHost(address)!, signal).catch(() => false);
      if (!signal.aborted) await push({ state: online ? "connected" : "paired" });
      return;
    }
    if (!signal.aborted) await push({ state: "expired" });
  } catch {
    if (!signal.aborted)
      throw new Error("扫码配对失败。请检查 Wi-Fi 和本地网络权限，重新生成二维码或改用六位配对码。");
  }
}
