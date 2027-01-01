import assert from "node:assert/strict";
import test from "node:test";
import { androidAgent } from "../server/agent.ts";
import { existsSync, readFileSync, symlinkSync } from "node:fs";

const screen = (label = "Continue") =>
  `<hierarchy rotation="0"><node package="demo.app" class="android.widget.ScrollView" scrollable="true" bounds="[0,0][600,1200]"><node package="demo.app" class="android.widget.Button" text="${label}" clickable="true" enabled="true" bounds="[10,30][110,130]"/><node text="PIN" password="true" bounds="[0,0][600,100]"/><node package="demo.app" class="android.widget.EditText" focused="true" resource-id="demo.app:id/search" bounds="[12,135][310,220]"/></node></hierarchy>`;
function session(t) {
  const api = androidAgent(),
    controller = new AbortController(),
    calls = [],
    events = [];
  let xml = screen();
  const run = Object.assign(
    async (args) => {
      calls.push(args);
      const command = args.join(" ");
      if (command.startsWith("uiautomator")) return Buffer.from(xml);
      if (command === "wm size") return Buffer.from("Physical size: 600x1200");
      if (command === "pm list packages -U demo.app") return Buffer.from("package:demo.app uid:10111");
      if (command.startsWith("pm list packages"))
        return Buffer.from("package:demo.app\npackage:com.android.settings");
      if (command.startsWith("logcat"))
        return Buffer.from("12-02 17:00:00.000  1234  2211 I Demo: Test started\n");
      if (command.startsWith("settings get")) return Buffer.from("1");
      if (command === "cmd uimode night") return Buffer.from("Night mode: no");
      return Buffer.from("");
    },
    {
      serial: "emulator-5580",
      deviceName: "Test AVD",
      input: {
        size: () => ({ width: 480, height: 960 }),
        touch: async (phase, id, x, y) => {
          events.push([phase, id, x, y]);
        },
        key: async (code, meta) => events.push(["key", code, meta]),
        text: async (text) => events.push(["text", text]),
      },
    }
  );
  const ctx = {
    agent: { id: "parent", workspaceId: "desk", provider: "codex" },
    signal: controller.signal,
    notifications: { send: async () => ({ status: "sent" }) },
  };
  api.attach("token", "desk", controller.signal, run);
  const exec = (action, opts = {}, other = ctx) => api.tool.execute({ action, ...opts }, other);
  const send = async (...args) => {
    const r = await exec(...args);
    assert.ok(!r.isError, r.text);
    return JSON.parse(r.text);
  };
  t.after(() => api.close());
  return { api, calls, events, ctx, exec, send, show: (label) => (xml = screen(label)) };
}
test("scope a task to its owner and read-only session, redact passwords and invalidate changed refs", async (t) => {
  const s = session(t);
  const c = await s.send("connect", { task: "test", read_only: true });
  assert.ok(!JSON.stringify(c).includes("PIN"));
  const target = c.elements.find((e) => e.label === "Continue");
  assert.equal(target.role, "button");
  assert.ok(target.ref > 0);
  assert.ok((await s.exec("tap", { ref: target.ref })).isError);
  assert.ok(
    (await s.exec("observe", {}, { ...s.ctx, agent: { id: "someone", workspaceId: "desk" } })).isError
  );
  await s.send("release");
  await s.send("connect", { task: "test" });
  const ref = (await s.send("observe")).find((e) => e.label === "Continue").ref;
  s.show("Next");
  assert.ok((await s.exec("tap", { ref })).isError);
  assert.equal(s.events.length, 0);
});
test("use scrcpy for scaled taps, clipboard text, simultaneous pinch and waypoint drag", async (t) => {
  const s = session(t);
  await s.send("tap", { x: 300, y: 600, count: 2 });
  assert.deepEqual(
    s.events.filter((e) => e[0] === "down").map((e) => e.slice(2)),
    [
      [240, 480],
      [240, 480],
    ]
  );
  await s.send("type", { text: "中文 & 100%", append: true, submit: true });
  assert.ok(s.events.some((e) => e[0] === "text" && e[1] === "中文 & 100%"));
  await s.send("pinch", { scale: 1.8, rotation: 30, duration_ms: 200 });
  assert.deepEqual(
    s.events
      .filter((e) => e[0] === "down")
      .slice(-2)
      .map((e) => e[1]),
    [1, 2]
  );
  await s.send("drag", {
    from: { x: 80, y: 200 },
    via: [{ x: 200, y: 100 }],
    to: { x: 400, y: 600 },
    duration_ms: 100,
    pause_ms: 0,
  });
  assert.ok(s.events.some((e) => e[0] === "move" && e[2] === 160 && e[3] === 80));
  assert.equal(s.events.at(-1)[0], "up");
  assert.ok(!s.calls.some((args) => args[0] === "input"));
});
test("batch decisions, bounded waits and list overlap operate on fresh hierarchy", async (t) => {
  const s = session(t);
  const r = await s.send("batch", {
    steps: [
      { tool: "phone_tap", find: "Continue" },
      { tool: "key", key: "home", if_not_shown: "Continue" },
      { tool: "wait_for", any: ["Continue", "Done"], timeout_ms: 0 },
    ],
  });
  assert.equal(r.steps[1].status, "skipped");
  assert.equal(r.steps[2].status, "settled");
  assert.equal((await s.send("wait_for", { text: "Never", timeout_ms: 0 })).status, "timeout");
  const result = await s.send("read_list", { max_screens: 2 });
  assert.equal(result.items.filter((x) => x === "Continue").length, 1);
  assert.ok((await s.exec("batch", { steps: [{ tool: "shell" }] })).isError);
});
test("a cancelled gesture always releases every finger", async (t) => {
  const s = session(t),
    ctrl = new AbortController();
  const job = s.exec("pinch", { scale: 2, duration_ms: 1000 }, { ...s.ctx, signal: ctrl.signal });
  await new Promise((resolve) => setTimeout(resolve, 55));
  ctrl.abort();
  assert.ok((await job).isError);
  assert.deepEqual(
    s.events
      .filter((e) => e[0] === "up")
      .map((e) => e[1])
      .sort(),
    [1, 2]
  );
});
test("files stay within the authorized exchange directory and reject escaping symlinks", async (t) => {
  const s = session(t);
  const result = await s.send("files", { operation: "upload", paths: ["sample.txt"], content: "YWJj" });
  assert.equal(readFileSync(result.directory + "/sample.txt", "utf8"), "abc");
  symlinkSync("/tmp", result.directory + "/link");
  for (const path of ["../passwd", "/tmp/index", "link/file", "a;id", "bad\\name"])
    assert.ok((await s.exec("files", { operation: "upload", paths: [path], content: "YQ==" })).isError, path);
  await s.api.detach("token");
  assert.equal(existsSync(result.directory), false);
});
test("device action restores changed appearance, filters logs by package and validates app ids", async (t) => {
  const s = session(t);
  await s.send("device", { appearance: "dark" });
  await s.send("logs", { app: "demo.app", filter: "Test" });
  assert.ok(s.calls.some((a) => a[0] === "logcat" && a.includes("--uid=10111")));
  assert.ok((await s.exec("app", { operation: "stop", app: "demo.app;id" })).isError);
  await s.send("release");
  assert.ok(s.calls.some((a) => a.join(" ") === "cmd uimode night no"));
});

test("only manage foreground child tasks belonging to this workspace, caller and preview", async (t) => {
  const s = session(t),
    sent = [],
    created = [];
  const child = {
    id: "child",
    workspaceId: "desk",
    send: async (...args) => sent.push(args),
    refresh: async () => ({
      agent: {
        id: "child",
        status: "running",
        workspaceId: "desk",
        labels: { "paseo.parent-agent-id": "parent" },
      },
    }),
    waitForFinish: async () => ({ status: "idle", lastMessage: "done" }),
  };
  s.ctx.paseo = {
    agents: {
      ref: (id) =>
        id === "parent"
          ? { refresh: async () => ({ agent: { provider: "codex", model: "test", workspaceId: "desk" } }) }
          : child,
    },
    workspaces: {
      ref: (id) => ({
        agents: {
          create: async (o) => {
            created.push([id, o]);
            return child;
          },
        },
      }),
    },
  };
  const job = await s.send("task_run", { task: "read settings", read_only: true });
  assert.equal(job.task_id, "child");
  assert.equal(created[0][0], "desk");
  assert.equal(created[0][1].background, false);
  assert.equal(created[0][1].parent, "parent");
  assert.equal(created[0][1].config.provider, "codex/test");
  assert.ok((await s.exec("task_cancel", { task_id: "other" })).isError);
  assert.ok(
    (await s.exec("task_status", { task_id: "child" }, { ...s.ctx, agent: { ...s.ctx.agent, id: "random" } }))
      .isError
  );
  await s.send("task_steer", { task_id: "child", message: "read one item" });
  assert.equal(sent[0][0], "read one item");
  assert.equal((await s.send("task_wait", { task_id: "child", timeout_ms: 1000 })).status, "done");
  assert.equal((await s.send("task_list")).tasks[0].task_id, "child");
});
test("handoff stops agent access for the rest of the preview", async (t) => {
  const s = session(t);
  await s.send("handoff", { reason: "take over" });
  assert.ok((await s.exec("observe")).isError);
});
test("read-only restrictions cover batch and scoped operations, and cannot be dropped on reconnect", async (t) => {
  const s = session(t);
  await s.send("connect", { read_only: true, apps: ["demo.app"] });
  for (const [action, opts] of [
    ["connect", { read_only: false }],
    ["batch", { steps: [{ tool: "tap", x: 3, y: 4 }] }],
    ["device", { rotation: "landscape" }],
    ["logs", { app: "com.android.settings" }],
    ["app", { operation: "stop", app: "demo.app" }],
  ]) {
    assert.ok((await s.exec(action, opts)).isError, action);
  }
  assert.equal(s.events.length, 0);
});
test("a child reads the preview during task_wait without getting outside its scope", async (t) => {
  const s = session(t),
    ctx = { ...s.ctx, agent: { id: "worker", workspaceId: "desk", parentAgentId: "parent" } };
  let finish;
  const child = {
    id: "worker",
    workspaceId: "desk",
    refresh: async () => ({
      agent: {
        id: "worker",
        status: "running",
        workspaceId: "desk",
        labels: { "paseo.parent-agent-id": "parent" },
      },
    }),
    waitForFinish: () => new Promise((r) => (finish = r)),
  };
  s.ctx.paseo = {
    agents: {
      ref: (id) =>
        id === "parent"
          ? { refresh: async () => ({ agent: { provider: "codex", model: "test", workspaceId: "desk" } }) }
          : child,
    },
    workspaces: { ref: () => ({ agents: { create: async () => child } }) },
  };
  await s.send("task_run", { task: "inspect", read_only: true });
  const job = s.send("task_wait", { task_id: "worker" });
  await new Promise((r) => setImmediate(r));
  assert.ok((await s.send("observe", {}, ctx)).length);
  assert.ok((await s.exec("tap", { x: 1, y: 1 }, ctx)).isError);
  assert.ok((await s.exec("task_run", { task: "recurse" }, ctx)).isError);
  finish({ status: "idle", lastMessage: "done" });
  assert.equal((await job).status, "done");
});
test("logcat restricts shared UIDs to the app PID and keeps error messages as log content", async () => {
  const { logs } = await import("../server/android-tools.ts");
  let args;
  const shell = async (...a) => {
    if (a[0] === "pm") return "package:demo.app uid:1000\npackage:other.app uid:1000";
    if (a[0] === "pidof") return "1253";
    args = a;
    return "12-22 17:05:47.809 1253 4208 E Demo: listener does not exist\n12-22 17:05:48.000 1253 4208 E Demo: Authorization: Bearer PRIVATE";
  };
  const r = await logs({ action: "logs", level: "error", since: "10m" }, "demo.app", shell);
  assert.ok(args.includes("--pid=1253"));
  assert.ok(args.includes("*:E"));
  assert.equal(r.lines.length, 2);
  assert.ok(!r.lines.join("").includes("PRIVATE"));
});
test("export a text-only task summary without recording input or executable markup", async (t) => {
  const s = session(t);
  await s.send("connect", { task: "demo" });
  await s.send("type", { text: "private input" });
  const r = await s.send("release", { export: true, summary: "<script>unsafe</script>" });
  assert.ok(!readFileSync(r.file, "utf8").includes("private input"));
  const html = readFileSync(r.html, "utf8");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
});
test("ref identity distinguishes different bounds and does not duplicate identical nodes", async () => {
  const { hierarchy } = await import("../server/android-actions.ts");
  const node = '<node class="android.widget.Button" text="Go" bounds="[10,10][50,50]"/>';
  let n = 0;
  const s = hierarchy("<hierarchy>" + node + node + "</hierarchy>", undefined, () => ++n);
  const t = hierarchy("<hierarchy>" + node + node + "</hierarchy>", s, () => ++n);
  assert.equal(new Set(t.elements.map((x) => x.ref)).size, 2);
  const v = hierarchy(
    "<hierarchy>" + node.replace("[10,10][50,50]", "[0,0][60,60]") + "</hierarchy>",
    s,
    () => ++n
  );
  assert.ok(!s.elements.some((x) => x.ref === v.elements[0].ref));
});
test("launch resolves the exported launcher component of an ordinary APK", async () => {
  const { launch } = await import("../server/android-tools.ts");
  const calls = [];
  const shell = async (...a) => {
    calls.push(a);
    return a[0] === "cmd" ? "priority=0 isDefault=false\ndemo.test/.Main" : "Status: ok";
  };
  await launch({ action: "launch" }, "demo.test", shell, shell, new Map());
  const args = calls.at(-1);
  assert.ok(args.includes("-n"));
  assert.equal(args[args.indexOf("-n") + 1], "demo.test/.Main");
});
test("private reports are kept separate from files sent to Android", async (t) => {
  const s = session(t);
  const r = await s.send("release", { export: true, summary: "test" });
  const dir = await s.send("files", { operation: "list" });
  assert.ok(existsSync(r.file));
  assert.deepEqual(dir.local, []);
});
test("a list cursor can resume only on the same screen, once, without layout IDs", async (t) => {
  const s = session(t);
  const { items, continuation } = await s.send("read_list", { max_screens: 1 });
  assert.deepEqual(items, ["Continue"]);
  const page = await s.send("read_list", { continuation, max_screens: 1 });
  assert.equal(page.reason, "unchanged");
  assert.ok((await s.exec("read_list", { continuation })).isError);
});
test("simulator task metadata cannot be used in a new preview without a matching live child", async (t) => {
  const s = session(t);
  const caller = {
    ...s.ctx,
    agent: {
      id: "expired",
      workspaceId: "desk",
      parentAgentId: "someone",
      metadata: { "paseo-simulator.task": true },
    },
  };
  assert.ok((await s.exec("key", { key: "home" }, caller)).isError);
  assert.equal(s.events.length, 0);
});
test("cancel interrupts only the verified foreground task through the local Paseo CLI", async (t) => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { randomUUID } = await import("node:crypto");
  const root = mkdtempSync(tmpdir() + "/paseo-task-test-"),
    old = process.env.HOME;
  t.after(() => {
    process.env.HOME = old;
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(root + "/.local/bin", { recursive: true });
  writeFileSync(root + "/.local/bin/paseo", '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/calls"\n', {
    mode: 0o700,
  });
  process.env.HOME = root;
  const s = session(t),
    task_id = randomUUID();
  let workspaceId = "other";
  const child = {
    id: task_id,
    workspaceId: "desk",
    refresh: async () => ({
      agent: { id: task_id, workspaceId, labels: { "paseo.parent-agent-id": "parent" } },
    }),
  };
  s.ctx.paseo = {
    agents: {
      ref: (id) =>
        id === "parent"
          ? { refresh: async () => ({ agent: { provider: "codex", model: "test", workspaceId: "desk" } }) }
          : child,
    },
    workspaces: { ref: () => ({ agents: { create: async () => child } }) },
  };
  await s.send("task_run", { task: "test" });
  assert.ok((await s.exec("task_cancel", { task_id })).isError);
  assert.ok(!existsSync(root + "/calls"));
  workspaceId = "desk";
  assert.equal((await s.send("task_cancel", { task_id })).status, "stopped");
  assert.deepEqual(
    readFileSync(root + "/calls", "utf8")
      .trim()
      .split("\n")
      .slice(-4),
    ["agent", "stop", task_id, "--json"]
  );
});
test("read_list keeps repeated rows, skips a collapsing title and joins overlapping pages", async (t) => {
  const api = androidAgent(),
    ctrl = new AbortController();
  let page = 0;
  const run = Object.assign(
    async (args) => {
      if (args[0] === "wm") return Buffer.from("Physical size: 600x1200");
      const labels = page ? ["Title", "B", "B", "C", "D"] : ["Title", "A", "B", "B", "C"];
      const rows = labels.map((label, index) => {
        const y = index * 200 + (page ? 70 : 100);
        return '<node text="' + label + '" bounds="[0,' + y + "][600," + (y + 90) + ']"/>';
      });
      return Buffer.from(
        '<hierarchy><node package="demo.app" class="android.widget.ScrollView" scrollable="true" bounds="[0,0][600,1200]">' +
          rows.join("") +
          "</node></hierarchy>"
      );
    },
    {
      input: {
        size: () => ({ width: 600, height: 1200 }),
        touch: async (phase) => {
          if (phase === "up") page++;
        },
      },
    }
  );
  api.attach("view", "desk", ctrl.signal, run);
  t.after(() => api.close());
  const result = await api.tool.execute(
    { action: "read_list", max_screens: 2 },
    { agent: { id: "test", workspaceId: "desk" }, signal: ctrl.signal }
  );
  assert.deepEqual(JSON.parse(result.text).items, ["Title", "A", "B", "B", "C", "D"]);
});
test("the plugin skill covers each Android action and its examples match the MCP input", async () => {
  const { androidInput } = await import("../server/android-actions.ts");
  const { z } = await import("zod");
  const doc = readFileSync(new URL("../skills/paseo-android-control/SKILL.md", import.meta.url), "utf8");
  const schema = z.toJSONSchema(androidInput);
  assert.equal(schema.type, "object");
  for (const action of schema.properties.action.enum) assert.ok(doc.includes(action), action);
  for (const line of doc.split("\n").filter((line) => line.startsWith("{")))
    androidInput.parse(JSON.parse(line));
});

test("discover a single action before connecting and enforce device restrictions for nested args", async (t) => {
  const { tool } = androidAgent();
  const { z } = await import("zod");
  const schema = z.toJSONSchema(tool.input, { io: "input" });
  assert.ok(JSON.stringify(schema).length < 1000, "do not publish the full device schema");
  const { ctx, exec, calls, events } = session(t);
  const info = await tool.execute(tool.input.parse({ action: "logs", help: true }), ctx);
  const { fields } = JSON.parse(info.text);
  assert.equal(fields.app.type, "string");
  assert.ok(fields.level.enum.includes("warn"));
  assert.equal(fields.steps, undefined);
  assert.equal((await exec("launch", { args: { action: "connect" } })).isError, true);
  assert.equal((await exec("tap", { args: { x: -1, y: 3 } })).isError, true);
  assert.equal((await exec("connect", { args: { task: "read" }, read_only: true })).isError, true);
  assert.equal(calls.length, 0);
  const connect = await exec("connect", { args: { task: "read", read_only: true } });
  assert.equal(JSON.parse(connect.text).read_only, true);
  assert.equal((await exec("tap", { args: { x: 22, y: 33 } })).isError, true);
  assert.equal((await exec("tap", { x: 22, y: 33 })).isError, true);
  assert.deepEqual(events, []);
});

test("each action advertises only relevant operations and batch help is bounded", async (t) => {
  const { send, calls } = session(t);
  const help = (action) => send(action, { help: true });
  assert.equal((await help("connect")).fields.device.type, "string");
  assert.deepEqual((await help("read_list")).fields.direction.enum, ["up", "down"]);
  assert.deepEqual((await help("files")).fields.operation.enum, ["list", "upload", "push", "pull"]);
  assert.deepEqual((await help("app")).fields.operation.enum, ["install", "stop", "uninstall"]);
  const batch = await help("batch");
  assert.ok(JSON.stringify(batch).length < 900);
  assert.ok(batch.fields.steps.items.properties.tool.enum.includes("tap"));
  assert.equal(batch.fields.steps.maxItems, 50);
  assert.equal(calls.length, 0);
});
