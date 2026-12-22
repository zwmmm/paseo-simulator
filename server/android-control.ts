import type { AgentToolContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, open, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  androidInput,
  gesture,
  hierarchy,
  inside,
  keys,
  matches,
  pause,
  target,
  type AndroidCommand,
  type Command,
  type Element,
  type Screen,
  type Rect,
} from "./android-actions.ts";
import {
  appAction,
  apps,
  device,
  files,
  launch,
  logs,
  resolveApp,
  restore,
  safeName,
  type Restores,
  type Shell,
} from "./android-tools.ts";
import { foregroundTasks, type Scope } from "./android-tasks.ts";

export const nodeSignal = AbortSignal as typeof AbortSignal & {
  any(signals: AbortSignal[]): AbortSignal;
  timeout(ms: number): AbortSignal;
};
type Cursor = {
  id: string;
  owner: string;
  expires: number;
  page: string[];
  area: Rect;
  direction: "up" | "down";
  app: string;
};
const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
function shown(s: Screen, text: string, area?: Rect) {
  return s.elements.some((e) => inside(e, area) && matches(e.label, text));
}
function applies(s: Screen, c: Command) {
  if ((c.if_shown && !shown(s, c.if_shown)) || (c.if_not_shown && shown(s, c.if_not_shown))) return false;
  for (const [label, on] of [
    [c.if_on, true],
    [c.if_off, false],
  ] as const) {
    if (!label) continue;
    const toggle = s.elements.filter((e) => e.role === "switch" && matches(e.label, label));
    if (toggle.length !== 1) throw new Error("找不到唯一的开关");
    if (toggle[0].checked !== on) return false;
  }
  return true;
}
function canRead(c: Command) {
  return (
    [
      "connect",
      "release",
      "observe",
      "screenshot",
      "apps",
      "logs",
      "wait_for",
      "handoff",
      "task_run",
    ].includes(c.action) ||
    (c.action === "device" &&
      !c.appearance &&
      !c.fold &&
      c.rotation === undefined &&
      !c.location &&
      !c.reset) ||
    (c.action === "files" && (!c.operation || c.operation === "list"))
  );
}

export function androidSession(run: AndroidCommand, workspace: string) {
  const tasks = foregroundTasks(workspace);
  const changes: Restores = new Map();
  let lease: (Scope & { owner: string }) | undefined;
  let screen: Screen | undefined, cursor: Cursor | undefined, directory: string | undefined;
  let next = 0;
  const history: string[] = [];
  const folder = async () => (directory ??= await mkdtemp(join(tmpdir(), "paseo-android-")));
  async function exchange() {
    const path = join(await folder(), "files");
    await mkdir(path, { mode: 0o700, recursive: true });
    return path;
  }
  async function save(name: string, bytes: Buffer, signal: AbortSignal) {
    if (safeName(name).includes("/")) throw new Error("文件名不能带目录");
    const path = join(await folder(), name);
    const file = await open(
      path,
      constants.O_NOFOLLOW | constants.O_CREAT | constants.O_WRONLY | constants.O_TRUNC,
      0o600
    );
    try {
      await file.writeFile(bytes, { signal });
    } finally {
      await file.close();
    }
    return path;
  }
  async function release() {
    await restore(changes);
    lease = undefined;
    cursor = undefined;
    screen = undefined;
    history.length = 0;
  }
  async function close() {
    try {
      const results = await Promise.allSettled([tasks.close(), release()]);
      for (const result of results) if (result.status === "rejected") throw result.reason;
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
  async function execute(c: Command, ctx: AgentToolContext, stop: AbortSignal) {
    const id = ctx.agent.id ?? "";
    if (c.device && c.device !== run.deviceName && c.device !== run.serial)
      throw new Error("设备和当前授权的预览不符");
    const job = tasks.jobs.get(id);
    if (
      (job || ctx.agent.metadata?.["paseo-simulator.task"]) &&
      (!job || tasks.active() !== job || job.stop.signal.aborted || ctx.agent.parentAgentId !== job.parent)
    )
      throw new Error("设备任务已结束或不属于当前预览");
    const signal = job ? nodeSignal.any([stop, job.stop.signal]) : stop;
    function check() {
      if (signal.aborted) throw new Error("设备操作已取消或超时");
    }
    check();
    if (c.action.startsWith("task_") && c.action !== "task_run") {
      if (c.action === "task_steer" && lease && lease.owner !== id && lease.owner !== c.task_id)
        throw new Error("设备正在其他会话中使用");
      const result = await tasks.manage(c, ctx, signal, lease ?? { readOnly: false });
      if (lease && lease.owner === c.task_id && !tasks.active()) await release();
      return result;
    }
    if (tasks.active() && !job)
      throw new Error("前台设备任务正在执行，请使用 task_status、task_steer 或 task_cancel");
    if (lease && lease.owner !== id && lease.owner !== job?.parent) throw new Error("设备已被其他会话连接");
    const bytes = async (...args: string[]) => {
      check();
      const result = await run(args, signal);
      check();
      return result;
    };
    const shell: Shell = async (...args) => (await bytes(...args)).toString().trim();
    const undo: Shell = async (...args) => (await run(args, nodeSignal.timeout(4000))).toString().trim();
    const lookup = (name?: string) => resolveApp(name, shell, run, signal);
    let scope: Scope = job ?? lease ?? { readOnly: false };
    function requireApp(app: string) {
      if (scope.apps && !scope.apps.includes(app)) throw new Error("当前任务未允许访问此应用");
      return app;
    }
    if (c.action === "connect" || c.action === "task_run") {
      if (c.read_only === false && scope.readOnly) throw new Error("不能解除当前任务的只读限制");
      const allowed = c.apps ? ([] as string[]) : scope.apps;
      for (const app of c.apps ?? []) allowed!.push(requireApp(await lookup(app)));
      scope = { readOnly: scope.readOnly || !!c.read_only, apps: allowed };
      if (c.action === "task_run") return tasks.manage(c, ctx, signal, scope);
    }
    if (scope.readOnly && !canRead(c)) throw new Error("只读任务不能操作设备");
    if (c.action === "release") {
      const report = { outcome: c.outcome ?? "done", summary: c.summary, steps: job?.steps ?? history };
      let file, html;
      if (c.export) {
        const json = JSON.stringify(report, null, 2);
        file = await save("report.json", Buffer.from(json), signal);
        const text = json.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        html = await save(
          "report.html",
          Buffer.from(
            '<!doctype html><meta charset="utf-8"><title>Android 任务</title><h1>Android 任务</h1><pre>' +
              text +
              "</pre>"
          ),
          signal
        );
      }
      if (!lease || lease.owner === id) await release();
      return { status: "released", outcome: report.outcome, file, html };
    }
    if (c.action === "handoff") {
      const reason = c.reason ?? "请接管当前 Android 设备";
      if (job) tasks.finish(job.id, "stopped");
      await ctx.notifications
        ?.send({ title: "Android 需要手动操作", body: reason, open: { type: "agent", agentId: id } })
        .catch(() => {});
      return { status: "handoff", reason };
    }
    async function read(mask = false) {
      const s = hierarchy(await shell("uiautomator", "dump", "/dev/tty"), screen, () => ++next);
      if (scope.apps && !scope.apps.includes(s.app)) {
        screen = undefined;
        if (mask) return { app: "blocked", elements: [] };
        requireApp(s.app);
      }
      screen = s;
      return s;
    }
    async function screenshot(checked = false) {
      if (scope.apps && !checked) await read();
      const png = await bytes("screencap", "-p");
      if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) throw new Error("设备无法截图");
      const name = c.save ?? "screen.png";
      if (!/\.png$/i.test(name)) throw new Error("请使用 PNG 文件名");
      return {
        file: await save(name, png, signal),
        width: png.readUInt32BE(16),
        height: png.readUInt32BE(20),
      };
    }
    const input = run.input;
    async function display(): Promise<Rect> {
      if (!input) throw new Error("当前预览没有 scrcpy 控制通道");
      const video = input.size();
      const dims = [...(await shell("wm", "size")).matchAll(/(\d+)x(\d+)/g)].at(-1);
      if (!dims || !video.width || !video.height) throw new Error("设备画面尚未就绪");
      let width = Number(dims[1]),
        height = Number(dims[2]);
      if (video.width > video.height !== width > height) [width, height] = [height, width];
      return { x: 0, y: 0, width, height };
    }
    async function touch(step: Command, el?: Element) {
      if (!input) throw new Error("请重新连接投屏");
      await gesture(step, input, await display(), signal, el);
    }
    const remember = (action: string) => {
      if (history.length < 500) history.push(action);
      if (job && job.steps.length < 500) job.steps.push(action);
    };
    async function wait(step: Command, start?: Screen) {
      const texts = [...(step.text ? [step.text] : []), ...(step.any ?? [])];
      if (!texts.length || texts.length > 10) throw new Error("请填写 1 到 10 个等待文本");
      const end = Date.now() + (step.timeout_ms ?? 10000);
      let current = start ?? (await read());
      while (true) {
        const found = texts.find((text) => shown(current, text, step.area));
        if (Boolean(found) !== Boolean(step.gone)) return { status: "settled", matched: true, text: found };
        if (Date.now() >= end) return { status: "timeout", matched: false };
        await pause(Math.min(200, end - Date.now()), signal);
        current = await read();
      }
    }
    async function act(step: Command, batch = false, last?: Screen) {
      const { action } = step;
      const needScreen =
        step.ref !== undefined ||
        step.find ||
        step.if_shown ||
        step.if_not_shown ||
        step.if_on ||
        step.if_off ||
        step.until ||
        (scope.apps && action !== "launch") ||
        (input && action === "type");
      let current = needScreen ? last ?? (await read()) : last;
      if (current && !applies(current, step)) return { status: "skipped" };
      if (action === "wait_for") {
        remember(action);
        return wait(step, current);
      }
      if (step.until && action !== "swipe") throw new Error("until 仅支持 swipe");
      let count = 0;
      do {
        check();
        if (step.until && current && shown(current, step.until)) break;
        if (count >= (step.max_swipes ?? 10)) return { status: "limit", count };
        const el = current ? target(current, step) : undefined;
        switch (action) {
          case "key":
            if (!step.key) throw new Error("请选择按键");
            if (input) await input.key(keys[step.key]);
            else if (await shell("input", "keyevent", String(keys[step.key]))) throw new Error("按键失败");
            break;
          case "type": {
            const text = step.text ?? "";
            if (!text && !step.submit) throw new Error("请输入文本");
            if (!input) {
              if (
                !/^[a-zA-Z0-9 _.,@+:-]+$/.test(text) ||
                (await shell("input", "text", text.replaceAll(" ", "%s")))
              )
                throw new Error("输入失败");
              break;
            }
            if (el) {
              if (el.role !== "input" && el.role !== "text") throw new Error("目标不是输入框");
              await touch({ action: "tap" }, el);
              await pause(140, signal);
              current = await read();
            }
            const field = current?.elements.find((e) => e.role === "input" && e.focused);
            if (!field || /密码|验证码|password|one.time.code|^pin$/i.test(field.label))
              throw new Error("请先聚焦普通输入框，敏感字段请由用户接管");
            if (text) {
              if (!step.append) await input.key(29, 4096);
              check();
              await input.text(text);
            }
            if (step.submit) {
              await pause(60, signal);
              await input.key(keys.enter);
            }
            break;
          }
          case "tap":
          case "drag":
          case "pinch":
          case "swipe":
            await touch(step, el);
            break;
          case "launch": {
            let app = step.app,
              link: string | undefined;
            if (app && /^[a-z][\w+.-]*:/i.test(app)) {
              link = app;
              if (
                !/^[a-z][\w+.-]*:\/\/|^(tel|sms|mailto):/i.test(link) ||
                /^(file|content|intent|javascript):/i.test(link)
              )
                throw new Error("不支持该链接");
              const resolved = await shell(
                "cmd",
                "package",
                "resolve-activity",
                "--brief",
                "-a",
                "android.intent.action.VIEW",
                "-d",
                link
              );
              app = resolved.match(/^([\w.]+)\//m)?.[1];
            }
            await launch(step, requireApp(await lookup(app)), shell, undo, changes, link);
            break;
          }
          default:
            throw new Error("无效操作");
        }
        remember(action);
        count++;
        if (step.settle_ms !== undefined || batch || step.until || lease) {
          await pause(step.settle_ms ?? 180, signal);
          try {
            current = await read();
          } catch (err) {
            check();
            if (scope.apps) throw err;
            return { status: "uncertain", count };
          }
        }
      } while (step.until);
      return {
        status:
          current && (batch || step.until || lease || step.settle_ms !== undefined) ? "settled" : "sent",
        count,
        ...(!batch && lease ? { screen: current } : {}),
      };
    }
    if (["observe", "screenshot", "files", "app", "device", "logs", "apps", "read_list"].includes(c.action))
      remember(c.action);
    switch (c.action) {
      case "connect": {
        const s = await read(true);
        if (job) Object.assign(job, scope);
        if (!lease || lease.owner === id) lease = { owner: id, ...scope };
        return { device: run.deviceName ?? run.serial, read_only: scope.readOnly, apps: scope.apps, ...s };
      }
      case "screenshot":
        return screenshot();
      case "observe": {
        const before = screen,
          deadline = Date.now() + (c.wait_ms ?? 0);
        let current = await read();
        while (
          c.wait_ms &&
          before &&
          Date.now() < deadline &&
          same(
            before.elements.map((e) => e.ref + ":" + e.checked + ":" + e.focused),
            current.elements.map((e) => e.ref + ":" + e.checked + ":" + e.focused)
          )
        ) {
          await pause(200, signal);
          current = await read();
        }
        return c.save || c.screenshot ? { ...current, screenshot: await screenshot(true) } : current.elements;
      }
      case "apps":
        return (await apps(shell, run, signal)).filter(
          (a) =>
            (!scope.apps || scope.apps.includes(a.id)) &&
            (!c.query || (a.name + " " + a.id).toLowerCase().includes(c.query.toLowerCase()))
        );
      case "device":
        return device(c, run, shell, undo, signal, changes);
      case "logs":
        return logs(c, requireApp(await lookup(c.app)), shell);
      case "files":
        return files(c, await exchange(), workspace, shell, run, signal);
      case "app": {
        if (c.operation === "install" && scope.apps) throw new Error("指定应用范围的任务不能安装新应用");
        return appAction(
          c,
          await exchange(),
          run,
          shell,
          signal,
          c.operation === "install" ? undefined : requireApp(await lookup(c.app))
        );
      }
      case "batch": {
        if (!c.steps?.length) throw new Error("请提供操作步骤");
        const steps = [];
        for (const { tool, ...args } of c.steps) {
          const result = await act(
            androidInput.parse({ action: tool.replace(/^phone_/, ""), ...args }),
            true,
            steps.length ? screen : undefined
          );
          steps.push(result);
          if (result.status !== "settled" && result.status !== "skipped") break;
        }
        return { steps, screen };
      }
      case "read_list": {
        if (!input || c.direction === "left" || c.direction === "right") throw new Error("请指定竖向列表");
        const deadline = Date.now() + (c.max_ms ?? 30000);
        const s = await read(),
          displayRect = await display();
        const resume = c.continuation ? cursor : undefined;
        if (
          c.continuation &&
          (!resume ||
            c.continuation !== resume.id ||
            resume.owner !== id ||
            resume.app !== s.app ||
            resume.expires < Date.now())
        )
          throw new Error("续读标识失效，请重新读取");
        const list = c.ref
          ? target(s, c)
          : s.elements
              .filter((e) => e.scrollable)
              .sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0];
        const area = resume?.area ?? c.scroll_area ?? list?.bounds;
        if (
          !area ||
          area.width < 100 ||
          area.height < 200 ||
          area.x + area.width > displayRect.width ||
          area.y + area.height > displayRect.height
        )
          throw new Error("请指定完整可见的列表或 scroll_area");
        const pageOf = (s: Screen) =>
          s.elements.filter((e) => !e.generated && !e.scrollable && inside(e, area)).map((e) => e.label);
        let page = pageOf(s);
        if (resume && !same(page, resume.page)) throw new Error("列表位置已变化，请重新读取");
        cursor = undefined;
        const direction = resume?.direction ?? c.direction ?? "up";
        const items = resume ? [] : [...page];
        let screens = resume ? 0 : 1,
          reason = "limit";
        while (screens < (c.max_screens ?? 10) && items.length < 500) {
          if (Date.now() >= deadline) {
            reason = "timeout";
            break;
          }
          await gesture(
            { action: "swipe", direction, scroll_percent: c.scroll_percent, pause_ms: 140 },
            input,
            displayRect,
            signal,
            { ...area, bounds: area }
          );
          remember("swipe");
          await pause(200, signal);
          const after = await read();
          if (after.app !== s.app) throw new Error("列表所在应用已切换");
          const next = pageOf(after);
          screens++;
          if (same(next, page)) {
            reason = "unchanged";
            break;
          }
          let header = 0;
          while (header < page.length && page[header] === next[header]) header++;
          const previousRows = page.slice(header),
            nextRows = next.slice(header);
          const [first, second] = direction === "up" ? [previousRows, nextRows] : [nextRows, previousRows];
          let n = Math.min(first.length, second.length);
          while (n && !same(first.slice(-n), second.slice(0, n))) n--;
          if (direction === "up") items.push(...nextRows.slice(n));
          else items.splice(resume ? 0 : header, 0, ...nextRows.slice(0, nextRows.length - n));
          page = next;
          if (!n) {
            reason = "gap";
            break;
          }
        }
        if (reason !== "unchanged")
          cursor = {
            id: randomUUID(),
            owner: id,
            app: s.app,
            expires: Date.now() + 900000,
            page,
            direction,
            area,
          };
        return { items, screens, reason, continuation: cursor?.id };
      }
      default:
        return act(c);
    }
  }
  return {
    execute,
    close,
    finish: (id: string, status: "done" | "failed" | "stopped") => {
      tasks.finish(id, status);
      if (lease?.owner === id) return release();
    },
  };
}
