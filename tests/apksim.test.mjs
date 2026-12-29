import test from "node:test";
import assert from "node:assert/strict";
import fs, {
  chmodSync,
  mkdirSync,
  existsSync,
  statSync,
  mkdtempSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findApksim, chooseApk, validateApk, apkPackets, previews } from "../server/apksim.ts";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";

function isolatedTools(t) {
  const dir = mkdtempSync(join(tmpdir(), "apk tools "));
  const tool = join(dir, "apksim");
  const homebrew = join(dir, "brew");
  const originalPath = process.env.PATH;
  const stat = fs.statSync;
  process.env.PATH = ":.:bin:" + dir;
  t.mock.method(fs, "statSync", (path, ...args) =>
    stat(path === "/opt/homebrew/bin/apksim" ? homebrew : path, ...args)
  );
  syncBuiltinESMExports();
  t.after(() => {
    process.env.PATH = originalPath;
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, tool, homebrew };
}

test("missing apksim skips the picker and launch, rechecking detects a new executable", async (t) => {
  const { dir, tool } = isolatedTools(t);
  const apk = join(dir, "sample.apk");
  writeFileSync(apk, "PK\x03\x04");
  t.mock.method(childProcess, "spawn", () => assert.fail("unexpected launch"));
  t.mock.method(childProcess, "execFile", () => assert.fail("unexpected file chooser"));
  syncBuiltinESMExports();
  assert.equal(findApksim(), undefined);
  assert.equal(await chooseApk(), false);
  assert.equal(await previews().start("desk", apk), null);
  writeFileSync(tool, "#!/bin/sh\nexit 1", { mode: 0o600 });
  assert.equal(findApksim(), undefined);
  chmodSync(tool, 0o700);
  assert.equal(findApksim(), fs.realpathSync(tool));
  process.env.PATH = ":.:bin";
  assert.equal(findApksim(), undefined);
});

test("Homebrew is recognized even without a desktop PATH", (t) => {
  const { homebrew } = isolatedTools(t);
  process.env.PATH = "";
  writeFileSync(homebrew, "#!/bin/sh", { mode: 0o700 });
  const realpath = fs.realpathSync;
  t.mock.method(fs, "realpathSync", (path) =>
    realpath(path === "/opt/homebrew/bin/apksim" ? homebrew : path)
  );
  const access = fs.accessSync;
  t.mock.method(fs, "accessSync", (path, mode) =>
    access(path === "/opt/homebrew/bin/apksim" ? homebrew : path, mode)
  );
  syncBuiltinESMExports();
  assert.equal(findApksim(), realpath(homebrew));
});

test("spawn ENOENT is distinguished from an APK runtime failure", async (t) => {
  const { dir, tool } = isolatedTools(t);
  const apk = join(dir, "sample.apk");
  writeFileSync(apk, "PK\x03\x04");
  writeFileSync(tool, "#!/nonexistent/paseo-test-interpreter\n", { mode: 0o700 });
  const apps = previews();
  assert.equal(await apps.start("desk", apk), null);
  writeFileSync(tool, "#!/bin/sh\nexit 1\n");
  await assert.rejects(apps.start("desk", apk), /APK 是否有效/);
  await apps.close();
});

test("only absolute regular local APK archives are accepted", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "中文 路径"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "a ; $(echo).APK");
  writeFileSync(file, "invalid");
  assert.throws(() => validateApk(file));
  writeFileSync(file, "PK\x03\x04");
  validateApk(file);
  symlinkSync(file, dir + "/link.apk");
  for (const path of ["x.apk", "file://" + file, "https://host/app.apk", dir, dir + "/link.apk"])
    assert.throws(() => validateApk(path));
});

test("apksim separates Annex B configuration from the IDR and preserves deltas", () => {
  const h = Buffer.alloc(21);
  h[20] = 1;
  const config = [0, 0, 0, 1, 103, 66, 192, 41, 0, 0, 1, 104, 1];
  const key = [0, 0, 0, 1, 101, 2];
  assert.deepEqual(
    apkPackets(Buffer.concat([h, Buffer.from([...config, ...key])])).map((b) => [...b]),
    [
      [1, ...config],
      [2, ...key],
    ]
  );
  assert.throws(() => apkPackets(h));
  h[20] = 0;
  assert.deepEqual([...apkPackets(Buffer.concat([h, Buffer.from([0, 0, 1, 65])]))[0]], [3, 0, 0, 1, 65]);
});

test("a lossless APK still travels separately from the H.264 stream", () => {
  const header = Buffer.alloc(21);
  header[20] = 2;
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const packets = apkPackets(Buffer.concat([header, png]));
  assert.deepEqual(packets, [Buffer.concat([Buffer.of(8), png])]);
});

test("a restored preview cannot launch a process", () => {
  assert.throws(() => previews().get("workspace", "missing"), /结束/);
});

function runningPreviews(t) {
  const dir = mkdtempSync(join(tmpdir(), "paseo-test-"));
  const path = join(dir, "测试 ; app.apk");
  writeFileSync(path, "PK\x03\x04");
  const { tool } = isolatedTools(t);
  const install = join(dir, "app's install");
  mkdirSync(join(install, "scripts"), { recursive: true });
  const drive = join(install, "scripts", "drive.py");
  writeFileSync(drive, "");
  writeFileSync(join(install, "apksim"), "#!/bin/sh\necho apksim 1.23.4\n", { mode: 0o700 });
  symlinkSync(join(install, "apksim"), tool);
  const children = [];
  const apps = previews();
  t.after(async () => {
    await apps.close();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  });
  t.mock.method(childProcess, "spawn", (_, args) => {
    const child = Object.assign(new EventEmitter(), {
      pid: 1,
      exitCode: null,
      signalCode: null,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      token: args[args.indexOf("--control-token-file") + 1],
      kill() {
        this.signalCode = "SIGTERM";
        this.emit("close");
      },
    });
    children.push(child);
    child.stderr.write("[apksim] control port 54321\n");
    return child;
  });
  syncBuiltinESMExports();
  const discover = (workspaceId, input = {}) => apps.tool.execute(input, { agent: { workspaceId } });
  return { apps, discover, dir, path, children, drive };
}

test("preview launches are scoped, deduplicated and cleaned up after exit or disposal", async (t) => {
  const { apps, discover, path, children } = runningPreviews(t);
  const [a, b, c] = await Promise.all(["one", "one", "two"].map((w) => apps.start(w, path)));
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, c.id);
  assert.equal(children.length, 2);
  assert.equal(statSync(children[0].token).mode & 0o777, 0o600);
  assert.throws(() => apps.get("two", a.id));
  children[0].exitCode = 1;
  children[0].emit("close");
  assert.throws(() => apps.get("one", a.id));
  assert.equal((await discover("one")).isError, true);
  assert.ok(!existsSync(children[0].token));
  assert.ok(existsSync(children[1].token));
  await apps.close();
  assert.ok(!existsSync(children[1].token));
  assert.throws(() => apps.get("two", c.id));
});

test("discovery without a video subscriber resolves the installed driver, version and private credentials", async (t) => {
  const { apps, discover, path, children, drive } = runningPreviews(t);
  const a = await apps.start("one", path);
  apps.get("one", a.id).retain();
  assert.equal((await discover("other")).isError, true);
  assert.equal((await discover("one", { read_only: true })).isError, true);
  const info = JSON.parse((await discover("one")).text);
  assert.equal(info.previewId, a.id);
  assert.equal(info.host, "127.0.0.1");
  assert.equal(info.port, 54321);
  assert.equal(info.version, "1.23.4");
  assert.equal(info.docs, "https://github.com/aglose/apksim/blob/v1.23.4/docs/internals/control-commands.md");
  assert.equal(info.drive, fs.realpathSync(drive));
  assert.ok(info.APKSIM_CONTROL_TOKEN_FILE === children[0].token);
  assert.equal(statSync(join(children[0].token, "..")).mode & 0o777, 0o700);
  assert.ok(info.example.endsWith(" 54321 'nodes'"));
  assert.ok(!JSON.stringify(info).includes(fs.readFileSync(children[0].token, "utf8")));
  fs.unlinkSync(drive);
  assert.equal((await discover("one")).isError, true);
  assert.ok(apps.get("one", a.id));
});

test("multi-preview discovery requires selection and never redirects stale or cross-workspace IDs", async (t) => {
  const { apps, discover, path, dir } = runningPreviews(t);
  const a = await apps.start("one", path);
  const c = await apps.start("two", path);
  assert.equal((await discover("one", { previewId: c.id })).isError, true);
  const other = join(dir, "second.apk");
  writeFileSync(other, "PK\x03\x04");
  const d = await apps.start("one", other);
  const choices = JSON.parse((await discover("one")).text);
  assert.deepEqual(choices.previews, [a, d]);
  assert.ok(!JSON.stringify(choices).includes("TOKEN"));
  assert.equal(JSON.parse((await discover("one", { previewId: d.id })).text).previewId, d.id);
  await apps.get("one", d.id).stop();
  assert.equal((await discover("one", { previewId: d.id })).isError, true);
});

test("APK chooser handles cancellation and terminates before the host RPC deadline", async (t) => {
  const { tool } = isolatedTools(t);
  writeFileSync(tool, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const original = childProcess.execFile;
  t.after(() => {
    childProcess.execFile = original;
    syncBuiltinESMExports();
  });
  let cancel = true;
  childProcess.execFile = (_file, _args, ...rest) => {
    const done = rest.pop();
    const options = rest[0];
    if (cancel) done(new Error("User canceled. (-128)"));
    else if (options?.timeout > 0 && options.timeout < 30000 && options.killSignal === "SIGKILL")
      done(Object.assign(new Error("timed out"), { killed: true }));
    else done(new Error("host RPC expired"));
  };
  syncBuiltinESMExports();
  assert.equal(await chooseApk(), null);
  cancel = false;
  await assert.rejects(chooseApk(), /超时/);
});
