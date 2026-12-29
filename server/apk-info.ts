import { execFile } from "node:child_process";
import { accessSync, constants, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { validateApk } from "./apksim.ts";

const exec = promisify(execFile);
const limits = { timeout: 2500, maxBuffer: 512 * 1024 };

function findAapt() {
  const env = process.env;
  const roots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(env.HOME || homedir(), "Library/Android/sdk")];
  const dirs: string[] = [];
  for (const sdk of new Set(roots)) {
    if (!sdk || !isAbsolute(sdk)) continue;
    const root = join(sdk, "build-tools");
    try {
      const versions = readdirSync(root).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
      dirs.push(...versions.map((version) => join(root, version)));
    } catch {
      continue;
    }
  }
  for (const dir of [...dirs, ...(env.PATH || "").split(delimiter).filter(isAbsolute)]) {
    for (const tool of ["aapt2", "aapt"]) {
      const file = join(dir, tool);
      try {
        accessSync(file, constants.X_OK);
        return file;
      } catch {
        continue;
      }
    }
  }
}

export async function readApkInfo(path: string) {
  let name = basename(path).replace(/\.apk$/i, "") || "APK";
  try {
    validateApk(path);
    const tool = findAapt();
    const badges = tool
      ? await exec(tool, ["dump", "badging", path], limits).then(({ stdout }) => stdout, () => "")
      : "";
    const label =
      /^application-label-zh-CN:'(.+)'$/m.exec(badges) ??
      /^application-label-zh:'(.+)'$/m.exec(badges) ??
      /^application-label:'(.+)'$/m.exec(badges);
    name = label?.[1].trim().replaceAll("\\'", "'") || name;

    const icons = [...badges.matchAll(/^application-icon-(\d+):'(res\/(?:[\w-]+\/)?[\w.-]+\.(?:png|webp))'$/gm)];
    let file = icons.sort((a, b) => Number(b[1]) - Number(a[1]))[0]?.[2];
    // Adaptive icons may only advertise XML. Look for a packaged legacy launcher image.
    if (!file) {
      const { stdout } = await exec("/usr/bin/unzip", ["-Z1", path, "res/*/ic_launcher*"], limits);
      const densities = ["ldpi", "mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"];
      const density = (p: string) => densities.indexOf(/-(\w+dpi)\b/.exec(p)?.[1] ?? "");
      file = stdout
        .split("\n")
        .filter((p) => /^res\/(?:mipmap|drawable)[\w-]*\/ic_launcher(?:_round)?\.(?:png|webp)$/.test(p))
        .sort((a, b) => density(b) - density(a))[0];
    }
    if (file) {
      const { stdout } = await exec("/usr/bin/unzip", ["-p", path, file], { ...limits, encoding: "buffer" });
      const png = stdout.toString("hex", 0, 8) === "89504e470d0a1a0a";
      const webp = stdout.toString("ascii", 0, 4) === "RIFF" && stdout.toString("ascii", 8, 12) === "WEBP";
      if (png || webp)
        return { name, icon: `data:image/${png ? "png" : "webp"};base64,${stdout.toString("base64")}` };
    }
  } catch {
    // Missing build tools or unreadable metadata must not block preview.
  }
  return { name };
}
