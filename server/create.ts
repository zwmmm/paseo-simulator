import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile, unlink, rmdir } from "node:fs/promises";
import { join } from "node:path";

type Runtime = {
  isAvailable: boolean;
  identifier: string;
  version: string;
  supportedDeviceTypes: { name: string; productFamily: string; identifier: string }[];
};
export function iosProfile(runtimes: Runtime[]) {
  const latest = runtimes
    .filter((r) => r.isAvailable && r.identifier.includes(".iOS-"))
    .sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }));
  for (const runtime of latest) {
    const phones = runtime.supportedDeviceTypes.filter((d) => d.productFamily === "iPhone");
    const model = phones.find((d) => /^iPhone \d+$/.test(d.name)) ?? phones[0];
    if (model) return { device: model.identifier, runtime: runtime.identifier };
  }
  throw new Error("请先在 Xcode 安装兼容的 iOS 模拟器运行时");
}

export async function createAndroid(sdk: string, root: string) {
  const abi = process.arch === "arm64" ? "arm64-v8a" : "x86_64";
  const images = join(sdk, "system-images");
  const versions = (await readdir(images).catch(() => [] as string[]))
    .filter((s) => /^android-\d+$/.test(s))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)));
  const image = versions
    .flatMap((api) => ["google_apis", "default", "google_apis_playstore"].map((tag) => ({ api, tag })))
    .find(({ api, tag }) => existsSync(join(images, api, tag, abi, "system.img")));
  if (!image) throw new Error("请先在 Android SDK 安装 " + abi + " 手机系统镜像");
  const { api, tag } = image;
  const name = "Paseo_Phone";
  const dir = join(root, name + ".avd");
  const index = join(root, name + ".ini");
  const config = join(dir, "config.ini");
  const settings = [
    "avd.ini.encoding=UTF-8",
    "AvdId=" + name,
    "avd.ini.displayname=" + name,
    "image.sysdir.1=system-images/" + api + "/" + tag + "/" + abi + "/",
    "tag.id=" + tag,
    "abi.type=" + abi,
    "hw.cpu.arch=" + (abi === "arm64-v8a" ? "arm64" : abi),
    "PlayStore.enabled=" + (tag === "google_apis_playstore"),
    "hw.cpu.ncore=2",
    "hw.ramSize=2048",
    "hw.lcd.width=720",
    "hw.lcd.height=1600",
    "hw.lcd.density=320",
    "hw.gpu.enabled=yes",
    "hw.gpu.mode=auto",
    "hw.keyboard=yes",
    "hw.mainKeys=no",
    "hw.sdCard=no",
    "hw.camera.back=none",
    "hw.camera.front=none",
    "disk.dataPartition.size=6G",
    "",
  ].join("\n");
  await mkdir(root, { recursive: true });
  if (existsSync(dir) || existsSync(index))
    throw new Error("Paseo_Phone 已存在，请刷新或在 Android Studio 检查设备");
  await mkdir(dir);
  try {
    await writeFile(config, settings, { flag: "wx" });
    await writeFile(index, "avd.ini.encoding=UTF-8\npath=" + dir + "\ntarget=" + api + "\n", { flag: "wx" });
  } catch (e) {
    await unlink(config).catch(() => {});
    await rmdir(dir).catch(() => {});
    throw e;
  }
  return name;
}
