import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { readApkInfo } from "../server/apk-info.ts";

const png = readFileSync(new URL("../assets/icon.png", import.meta.url));

function fixture(t, entries, badging) {
  const dir = mkdtempSync(join(tmpdir(), "apk-info-"));
  const apk = join(dir, "测试 应用.APK");
  const previous = process.env;
  process.env = { ...previous, HOME: dir, ANDROID_HOME: dir, ANDROID_SDK_ROOT: dir, PATH: dir };
  t.after(() => {
    process.env = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  for (const [file, data] of Object.entries(entries)) {
    mkdirSync(join(dir, dirname(file)), { recursive: true });
    writeFileSync(join(dir, file), data);
  }
  execFileSync("/usr/bin/zip", ["-q", apk, ...Object.keys(entries)], { cwd: dir });
  if (badging) {
    const tools = join(dir, "build-tools", "35.0.0");
    mkdirSync(tools, { recursive: true });
    writeFileSync(join(tools, "aapt2"), "#!/bin/sh\n/bin/cat <<'EOF'\n" + badging + "\nEOF\n", { mode: 0o700 });
  }
  return apk;
}

test("APK info selects a localized name and the highest density raster under an adaptive icon", async (t) => {
  const path = fixture(t, { "res/o-.png": png }, [
    "application-label:'Demo'",
    "application-label-zh-CN:'示例'",
    "application-icon-160:'res/9w.png'",
    "application-icon-640:'res/o-.png'",
    "application-icon-65535:'res/mipmap-anydpi-v26/ic_launcher.xml'",
  ].join("\n"));
  assert.deepEqual(await readApkInfo(path), { name: "示例", icon: "data:image/png;base64," + png.toString("base64") });
});

test("without build tools APK info uses the filename and packaged launcher image", async (t) => {
  const path = fixture(t, {
    "res/mipmap-mdpi-v4/ic_launcher.png": "placeholder",
    "res/mipmap-hdpi-v4/ic_launcher.png": png,
  });
  assert.deepEqual(await readApkInfo(path), { name: "测试 应用", icon: "data:image/png;base64," + png.toString("base64") });
});

test("APK info never expands icon wildcards or returns local paths on read errors", async (t) => {
  const path = fixture(t, { "res/private.png": png }, "application-label:'Demo'\napplication-icon-480:'res/*.png'");
  assert.deepEqual(await readApkInfo(path), { name: "Demo" });
  assert.deepEqual(await readApkInfo(path + ".missing.apk"), { name: "测试 应用.APK.missing" });
});
