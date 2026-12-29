import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { Device } from "../shared/contracts";

const sdk =
  process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), "Library/Android/sdk");
const emulator = join(sdk, "emulator/emulator");
export const cache = join(homedir(), "Library/Caches/paseo-simulator");
export const run = async (bin: string, args: string[], signal?: AbortSignal, timeout = 12000) =>
  (await promisify(execFile)(bin, args, { timeout, signal, maxBuffer: 4 * 1024 * 1024 })).stdout.trim();

type Android = {
  serial: string;
  name: string;
  physical?: boolean;
  transport?: string;
  connection?: Device["connection"];
};
export function androidConnections(output: string): Android[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const row = line.match(/^(\S+)\s+device(?:\s|$)/);
    if (!row) return [];
    const serial = row[1];
    const physical = !/^emulator-\d+$/.test(serial);
    const model = line.match(/\bmodel:(\S+)/)?.[1].replaceAll("_", " ");
    const transport = line.match(/\btransport_id:(\d+)/)?.[1];
    const connection = physical
      ? /:\d+$|_adb-tls-connect\._tcp/.test(serial)
        ? ("Wi-Fi" as const)
        : ("USB" as const)
      : undefined;
    return [{ serial, name: physical ? model || "Android" : serial, physical, transport, connection }];
  });
}
export function androidTargets(avds: string[], live: Android[]): Device[] {
  return [
    ...live.map(({ serial, ...rest }) => ({
      platform: "android" as const,
      id: serial,
      running: true,
      ...rest,
    })),
    ...avds
      .filter((name) => name && !live.some((d) => !d.physical && d.name === name))
      .map((name) => ({ platform: "android" as const, id: "avd:" + name, name, running: false })),
  ];
}

export function selectTarget(catalog: Device[], id: string) {
  const matches = catalog.filter(
    (d) => d.id === id || (d.platform === "android" && !d.physical && "avd:" + d.name === id)
  );
  if (matches.length !== 1) throw new Error("设备已变化，请刷新后重新选择");
  return matches[0];
}

type Sim = { udid: string; name: string; isAvailable: boolean; state: string };
async function iosSimulators(signal?: AbortSignal) {
  const data = await run("/usr/bin/xcrun", ["simctl", "list", "devices", "available", "--json"], signal);
  return iosTargets(JSON.parse(data));
}

export function iosTargets({ devices }: { devices: Record<string, Sim[]> }): Device[] {
  return Object.entries(devices)
    .filter(([runtime]) => runtime.includes(".iOS-"))
    .flatMap(([runtime, entries]) =>
      entries
        .filter((d) => d.isAvailable)
        .map((d) => ({
          platform: "ios",
          id: d.udid,
          name: d.name + " · iOS " + runtime.split(".iOS-")[1].replaceAll("-", "."),
          running: d.state === "Booted",
        }))
    );
}

type CoreDevice = {
  hardwareProperties?: { deviceType?: string; platform?: string; reality?: string; udid?: string };
  deviceProperties?: { name?: string; osVersionNumber?: string; developerModeStatus?: string };
  connectionProperties?: { transportType?: string; pairingState?: string; tunnelState?: string };
};

export function iphoneTargets(rows: CoreDevice[]) {
  const phones = new Map<string, Device>();
  const hints = new Set<string>();
  for (const row of rows) {
    const { hardwareProperties: hw, deviceProperties: info, connectionProperties: link } = row;
    if (hw?.deviceType !== "iPhone" || hw.platform !== "iOS" || hw.reality === "simulated") continue;
    if (link?.transportType !== "wired" && link?.transportType !== "localNetwork") continue;
    const version = info?.osVersionNumber;
    if (link.tunnelState === "unavailable") hints.add("iPhone 已离线，请解锁并重新连接数据线。");
    else if (link.pairingState !== "paired") hints.add("请解锁 iPhone，确认「信任此电脑」，再刷新设备。");
    else if (!version || !/^\d+(\.|$)/.test(version) || Number.parseInt(version, 10) < 27)
      hints.add("免装助手投屏需要 iOS 27 或更高版本。");
    else if (info?.developerModeStatus === "disabled")
      hints.add("请在 iPhone「设置 → 隐私与安全性」中开启开发者模式，重启后确认。");
    else if (hw.udid && /^[a-f0-9-]{16,64}$/i.test(hw.udid) && phones.get(hw.udid)?.connection !== "USB")
      phones.set(hw.udid, {
        platform: "ios",
        id: hw.udid,
        name: (info?.name || "iPhone") + " · iOS " + version,
        physical: true,
        running: true,
        connection: link.transportType === "wired" ? "USB" : "Wi-Fi",
      });
  }
  return { devices: [...phones.values()], iosHint: [...hints].join(" ") || undefined };
}

async function liveAndroid(signal?: AbortSignal) {
  const { deviceRows, androidProperty } = await import("./adb");
  const raw = await deviceRows();
  if (signal?.aborted) throw new Error("连接已取消");
  const list = await Promise.all(
    androidConnections(raw).map(async (d) => {
      if (d.physical) return d;
      const name = await androidProperty(d.serial, "ro.boot.qemu.avd_name").catch(() => "");
      return { ...d, name: name || d.serial };
    })
  );
  return {
    list,
    unauthorized: (raw.match(/^\S+\s+unauthorized\b/gm) ?? []).length,
    offline: (raw.match(/^\S+\s+offline\b/gm) ?? []).length,
  };
}
export async function discover(platform: Device["platform"], signal?: AbortSignal) {
  if (platform === "ios") {
    const [sims, phones] = await Promise.allSettled([
      iosSimulators(signal),
      run(
        "/usr/bin/xcrun",
        ["devicectl", "list", "devices", "--timeout", "5", "--json-output", "-"],
        signal
      ).then((data) => iphoneTargets(JSON.parse(data).result.devices)),
    ]);
    if (signal?.aborted) throw new Error("连接已取消");
    if (sims.status === "rejected" && phones.status === "rejected") throw sims.reason;
    return {
      devices: [
        ...(sims.status === "fulfilled" ? sims.value : []),
        ...(phones.status === "fulfilled" ? phones.value.devices : []),
      ],
      iosHint:
        phones.status === "fulfilled" ? phones.value.iosHint : "无法查询 iPhone，请检查 Xcode 的设备列表。",
      unauthorized: 0,
      offline: 0,
    };
  }
  const [names, { list, unauthorized, offline }] = await Promise.all([
    run(emulator, ["-list-avds"], signal).catch((e) => {
      if (e.code === "ENOENT") return "";
      throw e;
    }),
    liveAndroid(signal),
  ]);
  return { devices: androidTargets(names.split(/\r?\n/), list), unauthorized, offline };
}
export async function devices(platform: Device["platform"], signal?: AbortSignal) {
  return (await discover(platform, signal)).devices;
}

export async function boot(device: Device, signal: AbortSignal) {
  if (device.running) return device.id;
  if (device.platform === "ios") {
    await run("/usr/bin/xcrun", ["simctl", "bootstatus", device.id, "-b"], signal, 180000);
    return device.id;
  }
  const { androidProperty } = await import("./adb");
  const proc = spawn(emulator, ["-avd", device.name, "-no-window", "-no-audio", "-gpu", "host"], {
    detached: true,
    stdio: "ignore",
  });
  let failure: Error | undefined;
  proc.on("error", (e) => {
    failure = e;
  });
  proc.unref();
  for (let i = 0; i < 90; i++) {
    await delay(1500, undefined, { signal });
    if (failure) throw failure;
    const matches = (await liveAndroid(signal)).list.filter((d) => !d.physical && d.name === device.name);
    if (matches.length > 1) throw new Error("发现多个同名实例，请刷新后选择");
    const serial = matches[0]?.serial;
    if (serial && (await androidProperty(serial, "sys.boot_completed")) === "1") return serial;
    if (proc.exitCode !== null && proc.exitCode !== 0) throw new Error("Android 模拟器启动失败");
  }
  throw new Error("Android 模拟器启动超时，请刷新重试");
}

export async function createDevice(platform: Device["platform"]) {
  const current =
    platform === "ios" ? await iosSimulators() : (await devices(platform)).filter((d) => !d.physical);
  if (current.length === 1) return current[0];
  if (current.length) throw new Error("发现已有设备，请刷新后选择");
  const { createAndroid, iosProfile } = await import("./create");
  let id: string;
  if (platform === "ios") {
    const runtimes = JSON.parse(
      await run("/usr/bin/xcrun", ["simctl", "list", "runtimes", "available", "--json"])
    );
    const { device, runtime } = iosProfile(runtimes.runtimes);
    id = await run("/usr/bin/xcrun", ["simctl", "create", "Paseo iPhone", device, runtime], undefined, 30000);
  } else {
    const userDir =
      process.env.ANDROID_EMULATOR_HOME || process.env.ANDROID_USER_HOME || join(homedir(), ".android");
    id = "avd:" + (await createAndroid(sdk, process.env.ANDROID_AVD_HOME || join(userDir, "avd")));
  }
  return selectTarget(await devices(platform), id);
}
