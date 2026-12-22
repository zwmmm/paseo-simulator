import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, open } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import type { AndroidCommand, Command } from "./android-actions.ts";
export type Shell = (...args: string[]) => Promise<string>;
const packageId = /^[a-zA-Z][\w]*(\.[a-zA-Z_][\w]*)+$/;
export type Restores = Map<string, () => Promise<unknown>>;
export async function restore(changes: Restores, names?: string[]) {
  const failed = [];
  for (const [key, undo] of [...changes].reverse()) {
    if (names && !names.includes(key.split(":")[0])) continue;
    try {
      await undo();
      changes.delete(key);
    } catch {
      failed.push(key);
    }
  }
  if (failed.length) throw new Error("无法恢复设备设置 " + failed.join(", "));
}
export async function apps(shell: Shell, run: AndroidCommand, signal: AbortSignal) {
  if (run.listApps) {
    const list = await run.listApps(signal);
    const names = [...list.matchAll(/^\s*([* -])\s+(.+?)\s+([\w]+(?:\.[\w]+)+)\s*$/gm)].map(
      ([, system, name, id]) => ({ id, name: name.trim(), system: system === "*" })
    );
    if (names.length) return names;
  }
  return (await shell("pm", "list", "packages"))
    .split(/\r?\n/)
    .map((row) => row.replace(/^package:/, ""))
    .filter((n) => packageId.test(n))
    .map((id) => ({ id, name: id }));
}
export async function resolveApp(
  value: string | undefined,
  shell: Shell,
  run: AndroidCommand,
  signal: AbortSignal
) {
  if (!value) throw new Error("请指定应用包名");
  if (packageId.test(value)) return value;
  const matches = (await apps(shell, run, signal)).filter(
    (a) => a.name.toLowerCase() === value.toLowerCase()
  );
  if (matches.length !== 1) throw new Error("请先用 apps 查找唯一包名");
  return matches[0].id;
}
function checked(result: string) {
  if (
    /(^|\n)\s*(?:error|failure|exception|unknown command|securityexception|permission denial|java\.|no activities|failed|unable to)|permission denied|not found|not allowed|does not exist/i.test(
      result
    )
  )
    throw new Error("Android 命令没有成功执行，请检查版本、应用或调试权限");
  return result;
}
export async function launch(
  c: Command,
  app: string,
  shell: Shell,
  undo: Shell,
  changes: Restores,
  link?: string
) {
  if (c.language || c.region) {
    const previous = checked(await shell("cmd", "locale", "get-app-locales", app)).match(
      /\[([a-z0-9,-]*)\]/i
    )?.[1];
    if (previous === undefined) throw new Error("应用语言需要 Android 13 及以上版本支持");
    const lang = c.language || previous.split(",")[0] || (await shell("getprop", "persist.sys.locale"));
    if (!lang || !/^[a-zA-Z0-9-]+$/.test(lang)) throw new Error("请指定应用语言");
    const set = (send: Shell, lang: string) =>
      send("cmd", "locale", "set-app-locales", app, "--locales", lang).then(checked);
    if (!changes.has("language:" + app)) changes.set("language:" + app, () => set(undo, previous));
    await set(shell, c.region ? lang.replace(/-(?:[A-Z]{2}|\d{3})$/, "") + "-" + c.region : lang);
  }
  const args = link
    ? ["-a", "android.intent.action.VIEW", "-d", link, "-p", app]
    : ["-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-p", app];
  if (!link) {
    const resolver = await shell("cmd", "package", "resolve-activity", "--brief", ...args);
    const component = resolver
      .split("\n")
      .find((line) => line.startsWith(app + "/") && /^[\w.]+\/[\w.$]+$/.test(line));
    if (!component) throw new Error("应用未安装或没有可启动的主界面");
    args.push("-n", component);
  }
  checked(await shell("am", "start", "-W", ...args));
}
export async function logs(c: Command, app: string, shell: Shell) {
  if (c.kind === "crashes") {
    const raw = checked(await shell("dumpsys", "activity", "exit-info", app));
    const records = raw
      .split(/(?=ApplicationExitInfo #)/)
      .filter((r) => /\b(CRASH|CRASH_NATIVE|ANR)\b/.test(r));
    return { app, crashes: records.slice(0, Math.min(c.limit || 3, 10)).map((r) => r.slice(0, 3200)) };
  }
  const uid = (await shell("pm", "list", "packages", "-U", app))
    .split("\n")
    .find((row) => row.startsWith("package:" + app + " uid:"))
    ?.match(/uid:(\d+)/)?.[1];
  if (!uid) throw new Error("未找到该应用的 UID");
  const selector = ["logcat", "-d", "-v", "threadtime", "--uid=" + uid];
  const shared = (await shell("pm", "list", "packages", "--uid", uid))
    .split("\n")
    .filter((row) => row.endsWith(" uid:" + uid));
  if (shared.length > 1 || Number(uid) < 10000) {
    const pid = await shell("pidof", app);
    if (!/^\d+$/.test(pid)) throw new Error("应用共用系统 UID，请先启动目标应用再查询进程日志");
    selector.push("--pid=" + pid);
  }
  if (c.since) {
    const span = c.since.match(/^(\d+)([smhd])$/);
    const time = span
      ? new Date(
          Date.now() -
            Number(span[1]) *
              ({ s: 1000, m: 60000, h: 3600000, d: 86400000 } as Record<string, number>)[span[2]]
        )
      : new Date(c.since);
    if (!Number.isFinite(time.getTime())) throw new Error("since 请使用 RFC 3339 时间或 10m 等时长");
    selector.push("-T", (time.getTime() / 1000).toFixed(3));
  } else selector.push("-t", "2000");
  const output = await shell(...selector, "*:" + (c.level?.[0] ?? "v").toUpperCase());
  if (/^(logcat:|error:|permission denied|invalid option)/im.test(output))
    throw new Error("无法读取该应用的 logcat");
  const lines = output
    .split("\n")
    .filter(
      (line) =>
        line &&
        !line.startsWith("---------") &&
        (!c.filter || line.toLowerCase().includes(c.filter.toLowerCase()))
    )
    .slice(-(c.limit || 200))
    .map((l) =>
      l
        .slice(0, 1200)
        .replace(/((?:authorization|set-cookie|cookie)\s*[:=]\s*).*/gi, "$1[已隐藏]")
        .replace(
          /((?:token|password|api[_-]?key|secret|session)[\x22\x27]?\s*[:=]\s*)[^,;& }]+/gi,
          "$1[已隐藏]"
        )
    );
  return { app, lines };
}

export async function device(
  c: Command,
  run: AndroidCommand,
  shell: Shell,
  undo: Shell,
  signal: AbortSignal,
  changes: Restores
) {
  if (c.reset) await restore(changes, c.reset.includes("all") ? undefined : c.reset);
  if (c.rotation !== undefined) {
    const old = await shell("settings", "get", "system", "accelerometer_rotation");
    const angle = await shell("settings", "get", "system", "user_rotation");
    const set = async (send: Shell, auto: string, turn: string) => {
      checked(await send("settings", "put", "system", "accelerometer_rotation", auto));
      if (auto === "0") checked(await send("settings", "put", "system", "user_rotation", turn));
    };
    if (!/^[01]$/.test(old) || !/^([0-3]|null)$/.test(angle) || typeof c.rotation !== "string")
      throw new Error("无法读取旋转设置");
    if (!changes.has("rotation"))
      changes.set("rotation", async () => {
        if (angle === "null") checked(await undo("settings", "delete", "system", "user_rotation"));
        else checked(await undo("settings", "put", "system", "user_rotation", angle));
        checked(await undo("settings", "put", "system", "accelerometer_rotation", old));
      });
    await set(
      shell,
      c.rotation === "auto" ? "1" : "0",
      String(["portrait", "landscape", "upside_down", "reverse_landscape"].indexOf(c.rotation))
    );
  }
  if (c.appearance) {
    const old = (await shell("cmd", "uimode", "night")).match(/\b(yes|no|auto)\b/)?.[1];
    if (!old) throw new Error("无法读取夜间模式");
    if (!changes.has("appearance"))
      changes.set("appearance", () => undo("cmd", "uimode", "night", old).then(checked));
    checked(await shell("cmd", "uimode", "night", c.appearance === "dark" ? "yes" : "no"));
  }
  if (c.fold) {
    const states = await shell("cmd", "device_state", "print-states");
    const find = {
      open: /\b(OPEN|FLAT|UNFOLDED)\b/i,
      closed: /\b(CLOSED|FOLDED)\b/i,
      half: /HALF[_ ]?(FOLDED|OPEN)/i,
    }[c.fold];
    const id = states
      .split("\n")
      .find((l) => find.test(l))
      ?.match(/identifier=(\d+)/)?.[1];
    if (!id) throw new Error("当前设备未公开该折叠姿态");
    if (!changes.has("fold"))
      changes.set("fold", () => undo("cmd", "device_state", "state", "reset").then(checked));
    checked(await shell("cmd", "device_state", "state", id));
  }
  if (c.location) {
    if (
      !run.cli ||
      !run.serial?.match(/^emulator-\d+$/) ||
      (await shell("getprop", "ro.kernel.qemu")) !== "1"
    )
      throw new Error("模拟定位仅支持已确认的 Android 模拟器");
    const { longitude, latitude } = c.location;
    checked(await run.cli(["emu", "geo", "fix", String(longitude), String(latitude)], signal));
  }
  const [model, version, battery, storage, rotation, appearance] = await Promise.all([
    shell("getprop", "ro.product.model"),
    shell("getprop", "ro.build.version.release"),
    shell("dumpsys", "battery"),
    shell("df", "-h", "/data"),
    shell("settings", "get", "system", "user_rotation"),
    shell("cmd", "uimode", "night"),
  ]);
  return {
    model,
    version,
    battery: battery.match(/level:\s*(\d+)/)?.[1],
    storage,
    rotation,
    appearance,
    ...(c.location || c.reset?.includes("location")
      ? { location: "模拟器保留最近一次坐标，无法清空。" }
      : {}),
  };
}

export function safeName(name: string) {
  if (
    !name ||
    name.length > 230 ||
    !name.split("/").every((p) => /^[\p{L}\p{N}_][\p{L}\p{N}_. -]*$/u.test(p))
  )
    throw new Error("只允许交换目录内的相对路径");
  return name;
}
async function localFile(root: string, name: string, create = false) {
  const parts = safeName(name).split("/");
  let path = root;
  for (let i = 0; i < parts.length; i++) {
    path = join(path, parts[i]);
    const last = i === parts.length - 1;
    const stat = await lstat(path).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (!stat) {
      if (!create) throw new Error("交换文件不存在");
      if (!last) await mkdir(path, { mode: 0o700 });
    } else if (last ? !stat.isFile() : !stat.isDirectory()) throw new Error("交换目录不允许链接或特殊文件");
  }
  return path;
}
export async function appAction(
  c: Command,
  directory: string,
  run: AndroidCommand,
  shell: Shell,
  signal: AbortSignal,
  app?: string
) {
  if (c.operation === "install") {
    if (!run.cli || !c.paths?.length || !c.paths.every((p) => p.endsWith(".apk")))
      throw new Error("请指定交换目录中的 APK 文件");
    const files = await Promise.all(c.paths.map((p) => localFile(directory, p)));
    const status = checked(
      await run.cli([files.length === 1 ? "install" : "install-multiple", "-r", ...files], signal)
    );
    if (!status.includes("Success")) throw new Error("APK 安装未成功");
  } else if (app && c.operation === "stop") checked(await shell("am", "force-stop", app));
  else if (app && c.operation === "uninstall") {
    if (!run.cli || !checked(await run.cli(["uninstall", app], signal)).includes("Success"))
      throw new Error("卸载未成功");
  } else throw new Error("请选择 install、stop 或 uninstall");
  return { status: "done", operation: c.operation, app };
}

export async function files(
  c: Command,
  root: string,
  workspace: string,
  shell: Shell,
  run: AndroidCommand,
  signal: AbortSignal
) {
  const remote =
    "/sdcard/Download/Paseo/" + createHash("sha256").update(workspace).digest("hex").slice(0, 16);
  const operation = c.operation ?? "list";
  const paths = (c.paths ?? []).map(safeName);
  if (operation === "upload") {
    if (paths.length !== 1 || !c.content) throw new Error("上传需要一个相对路径和 base64 内容");
    const data = c.content.replace(/^data:[^,]*;base64,/, "").replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(data) || data.length % 4 === 1) throw new Error("无效的 base64");
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > 10 * 1024 * 1024) throw new Error("上传最多 10 MB");
    const path = await localFile(root, paths[0], true);
    const f = await open(
      path,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_NOFOLLOW |
        (c.replace ? constants.O_TRUNC : constants.O_EXCL),
      0o600
    );
    try {
      await f.writeFile(bytes, { signal });
    } finally {
      await f.close();
    }
    return { directory: root, remote, paths, bytes: bytes.length };
  }
  const local: string[] = [];
  async function walk(prefix: string) {
    for (const item of await readdir(join(root, prefix), { withFileTypes: true })) {
      if (item.isSymbolicLink()) continue;
      const path = safeName(prefix + item.name);
      if (item.isDirectory()) await walk(path + "/");
      else if (item.isFile()) local.push(path);
    }
  }
  await walk("");
  const phone = (await shell("find", remote, "-type", "f"))
    .split("\n")
    .filter((f) => f.startsWith(remote + "/"))
    .map((f) => safeName(f.slice(remote.length + 1)));
  const selected = (items: string[]) =>
    items.filter((f) => !paths.length || paths.some((p) => f === p || f.startsWith(p + "/")));
  if (operation === "list")
    return { directory: root, remote, local: selected(local), phone: selected(phone) };
  if (!run.cli || !["push", "pull"].includes(operation)) throw new Error("请选择 list、pull、push 或 upload");
  const pathsToCopy = selected(operation === "push" ? local : phone);
  if (paths.length && !pathsToCopy.length) throw new Error("未找到待传输的文件");
  for (const name of pathsToCopy) {
    const dest = remote + "/" + name,
      base = dest.slice(0, dest.lastIndexOf("/"));
    const src = await localFile(root, name, operation === "pull");
    if (operation === "push") checked(await shell("mkdir", "-p", base));
    const real = await shell("realpath", operation === "push" ? base : dest);
    const storage = await shell("realpath", "/sdcard");
    if (!/^\/storage\/emulated\/\d+$/.test(storage)) throw new Error("未找到手机共享存储");
    const expected = (operation === "push" ? base : dest).replace(/^\/sdcard/, storage);
    if (real !== expected) throw new Error("手机交换路径不可用");
    if (operation === "push" && (await shell("readlink", dest))) throw new Error("不允许写入链接");
    await run.cli(operation === "push" ? ["push", src, dest] : ["pull", dest, src], signal);
  }
  return { directory: root, remote, operation, paths: pathsToCopy };
}
