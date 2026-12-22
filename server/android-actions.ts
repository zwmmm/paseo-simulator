import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const coord = int(0, 32767),
  label = z.string().trim().min(1).max(512);
const point = z.object({ x: coord, y: coord }).strict();
const area = point.extend({ width: int(1, 32768), height: int(1, 32768) });
export const keys = {
  home: 3,
  back: 4,
  recents: 187,
  enter: 66,
  tab: 61,
  delete: 67,
  forward_delete: 112,
  escape: 111,
  dpad_up: 19,
  dpad_down: 20,
  dpad_left: 21,
  dpad_right: 22,
  page_up: 92,
  page_down: 93,
};
const steps = ["tap", "type", "swipe", "pinch", "drag", "key", "launch", "wait_for"] as const;
const step = z
  .object({
    ref: int(1, 2147483647),
    x: coord,
    y: coord,
    endX: coord,
    endY: coord,
    from: point,
    to: point,
    key: z.enum(Object.keys(keys) as [keyof typeof keys, ...(keyof typeof keys)[]]),
    long_press: z.boolean(),
    count: int(1, 3),
    text: z.string().max(16384),
    append: z.boolean(),
    submit: z.boolean(),
    direction: z.enum(["up", "down", "left", "right"]),
    duration_ms: int(80, 3000),
    durationMs: int(50, 3000),
    scale: z.number().min(0.25).max(4),
    rotation: z.number().min(-180).max(180),
    via: z.array(point.extend({ pause_ms: int(0, 5000).optional() })).max(8),
    hold_ms: int(0, 5000),
    pause_ms: int(0, 5000),
    app: label,
    language: z.string().regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/),
    region: z.string().regex(/^([A-Z]{2}|[0-9]{3})$/),
    any: z.array(label).min(1).max(10),
    gone: z.boolean(),
    area,
    timeout_ms: int(0, 45000),
    settle_ms: int(0, 3000),
    find: label,
    role: label,
    if_shown: label,
    if_not_shown: label,
    if_on: label,
    if_off: label,
    until: label,
    max_swipes: int(1, 30),
    intent: label,
  })
  .partial()
  .strict();
const batchStep = step.extend({ tool: z.enum([...steps, ...steps.map((a) => "phone_" + a)]) });
export const androidInput = step.extend({
  action: z.enum([
    "connect",
    "release",
    "observe",
    "screenshot",
    ...steps,
    "apps",
    "batch",
    "read_list",
    "files",
    "app",
    "logs",
    "device",
    "handoff",
    "task_run",
    "task_status",
    "task_wait",
    "task_steer",
    "task_cancel",
    "task_list",
  ]),
  rotation: z
    .union([
      z.number().min(-180).max(180),
      z.enum(["portrait", "landscape", "upside_down", "reverse_landscape", "auto"]),
    ])
    .optional(),
  ...z
    .object({
      device: label,
      task: z.string().trim().min(1).max(8000),
      apps: z.array(label).min(1).max(100),
      read_only: z.boolean(),
      outcome: z.enum(["done", "failed", "partial", "cancelled"]),
      summary: z.string().max(4000),
      export: z.boolean(),
      screenshot: z.boolean(),
      save: label,
      wait_ms: int(0, 30000),
      query: label,
      steps: z.array(batchStep).min(1).max(50),
      scroll_area: area,
      scroll_percent: int(30, 80),
      max_ms: int(1000, 45000),
      max_screens: int(1, 30),
      continuation: label,
      operation: z.enum(["list", "upload", "push", "pull", "install", "stop", "uninstall"]),
      paths: z.array(label).max(100),
      content: z.string().max(14 * 1024 * 1024),
      replace: z.boolean(),
      kind: z.enum(["logs", "crashes"]),
      since: label,
      filter: label,
      level: z.enum(["verbose", "debug", "info", "warn", "error", "fatal"]),
      limit: int(0, 500),
      since_step: int(0, 100000),
      appearance: z.enum(["light", "dark"]),
      location: z
        .object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })
        .strict(),
      fold: z.enum(["open", "half", "closed"]),
      reset: z.array(z.enum(["appearance", "rotation", "location", "fold", "language", "all"])).min(1),
      reason: label,
      task_id: label,
      message: z.string().trim().min(1).max(4000),
    })
    .partial().shape,
});
export type Command = z.infer<typeof androidInput>;
export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
export type AndroidInput = {
  size: () => { width: number; height: number };
  touch: (phase: "down" | "move" | "up", id: number, x: number, y: number) => Promise<void>;
  key: (code: number, meta?: number) => Promise<void>;
  text: (text: string) => Promise<void>;
};
export type AndroidCommand = ((args: string[], signal: AbortSignal) => Promise<Buffer>) & {
  serial?: string;
  deviceName?: string;
  input?: AndroidInput;
  cli?: (args: string[], signal: AbortSignal) => Promise<string>;
  listApps?: (signal: AbortSignal) => Promise<string>;
  handoff?: () => Promise<void>;
  cleanup?: () => Promise<void>;
};
export type Element = Point & {
  ref: number;
  label: string;
  role: string;
  bounds: Rect;
  clickable: boolean;
  checked?: boolean;
  focused?: boolean;
  scrollable?: boolean;
  generated?: boolean;
};
export type Screen = { app: string; elements: Element[] };
export function hierarchy(xml: string, previous?: Screen, next = () => 0): Screen {
  if (!xml.includes("<hierarchy")) throw new Error("界面未稳定，暂时无法读取控件");
  const app = xml.match(/\bpackage="([^"]+)"/)?.[1] ?? "";
  const entries: Element[] = [];
  const reused = new Set<number>();
  for (const [node] of xml.matchAll(/<node\s[^>]*>/g)) {
    const a = Object.fromEntries(Array.from(node.matchAll(/([\w-]+)="([^"]*)"/g), (m) => [m[1], m[2]]));
    if (a.password === "true" || a.enabled === "false" || a["visible-to-user"] === "false") continue;
    const rect = a.bounds?.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
    if (!rect) continue;
    const [, l, t, r, b] = rect.map(Number);
    if (r <= l || b <= t) continue;
    const type = a.class?.split(".").pop() ?? "";
    const clickable = a.clickable === "true",
      scrollable = a.scrollable === "true";
    const role = /EditText/.test(type)
      ? "input"
      : /Switch|ToggleButton/.test(type)
      ? "switch"
      : /CheckBox|RadioButton/.test(type)
      ? "checkbox"
      : scrollable
      ? "list"
      : /Button/.test(type)
      ? "button"
      : /Image/.test(type)
      ? "image"
      : a.text
      ? "text"
      : "other";
    const raw =
      a.text ||
      a["content-desc"] ||
      a["resource-id"]?.split("/").pop() ||
      (clickable || scrollable || role === "input" ? type : "");
    if (!raw) continue;
    const name = raw
      .replaceAll("&quot;", '"')
      .replaceAll("&apos;", "'")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&")
      .slice(0, 512);
    const x = Math.floor((l + r) / 2),
      y = Math.floor((t + b) / 2);
    const old =
      previous?.app === app
        ? previous.elements.find(
            (e) =>
              e.label === name &&
              e.role === role &&
              e.x === x &&
              e.y === y &&
              e.bounds.width === r - l &&
              e.bounds.height === b - t &&
              !reused.has(e.ref)
          )
        : undefined;
    if (old) reused.add(old.ref);
    entries.push({
      ref: old?.ref ?? next(),
      label: name,
      x,
      y,
      bounds: { x: l, y: t, width: r - l, height: b - t },
      clickable,
      role,
      ...(!a.text && !a["content-desc"] ? { generated: true } : {}),
      ...(["switch", "checkbox"].includes(role) ? { checked: a.checked === "true" } : {}),
      ...(a.focused === "true" ? { focused: true } : {}),
      ...(scrollable ? { scrollable: true } : {}),
    });
    if (entries.length >= 200) break;
  }
  return { app, elements: entries };
}
export function matches(label: string, query: string) {
  const q = query.toLowerCase().trim();
  if (!q) return false;
  const text = label.toLowerCase();
  if (!/^[a-z0-9 ]+$/.test(q)) return text.includes(q);
  return new RegExp("\\b" + q + "\\b").test(text);
}
export function inside(p: Point, a?: Rect) {
  return !a || (p.x >= a.x && p.y >= a.y && p.x < a.x + a.width && p.y < a.y + a.height);
}
export function target(s: Screen, cmd: Command) {
  if (cmd.ref === undefined && !cmd.find) return;
  const list = s.elements.filter((e) =>
    cmd.ref !== undefined
      ? e.ref === cmd.ref
      : matches(e.label, cmd.find!) && (!cmd.role || e.role === cmd.role)
  );
  if (list.length !== 1)
    throw new Error(list.length ? "匹配到多个控件，请用 ref" : "控件已变化或未找到，请重新 observe");
  return list[0];
}
export const pause = (ms: number, signal: AbortSignal) => delay(ms, undefined, { signal });
export async function gesture(
  c: Command,
  input: AndroidInput,
  display: Rect,
  signal: AbortSignal,
  element?: Pick<Element, "x" | "y" | "bounds">
) {
  const { width, height } = input.size();
  const region = element?.bounds ?? display;
  const center = { x: Math.floor(region.x + region.width / 2), y: Math.floor(region.y + region.height / 2) };
  const start =
    element ?? c.from ?? (c.x !== undefined && c.y !== undefined ? { x: c.x, y: c.y } : undefined);
  const end = c.to ?? (c.endX !== undefined && c.endY !== undefined ? { x: c.endX, y: c.endY } : undefined);
  const duration = c.duration_ms ?? c.durationMs;
  const held = new Map<number, Point>();
  function validate(p: Point | undefined): Point {
    if (!p || !inside(p, display)) throw new Error("请使用设备画面内的有效坐标");
    return p;
  }
  async function finger(id: number, p: Point) {
    if (signal.aborted) throw new Error("操作已取消");
    validate(p);
    const pos = {
      x: Math.min(width - 1, Math.round((p.x * width) / display.width)),
      y: Math.min(height - 1, Math.round((p.y * height) / display.height)),
    };
    const phase = held.has(id) ? "move" : "down";
    held.set(id, pos);
    await input.touch(phase, id, pos.x, pos.y);
  }
  async function lift() {
    const all = [...held];
    held.clear();
    await Promise.all(all.map(([id, p]) => input.touch("up", id, p.x, p.y)));
  }
  async function move(ms: number, apply: (fraction: number) => Promise<void>) {
    const begin = Date.now();
    for (let elapsed = 0; elapsed < ms; ) {
      await pause(Math.min(16, ms - elapsed), signal);
      elapsed = Math.min(ms, Date.now() - begin);
      await apply(elapsed / ms);
    }
  }
  try {
    if (c.action === "tap") {
      if (c.long_press && c.count && c.count !== 1) throw new Error("长按不能连点");
      for (let i = 0; i < (c.count ?? 1); i++) {
        if (i) await pause(70, signal);
        await finger(1, validate(start));
        await pause(c.long_press ? 650 : 35, signal);
        await lift();
      }
      return;
    }
    if (c.action === "pinch") {
      const origin = start ?? center,
        scale = c.scale ?? 1,
        angle = c.rotation ?? 0;
      if (typeof angle !== "number" || (!angle && scale === 1)) throw new Error("请设置缩放比例或转动角度");
      const radius =
        (Math.min(
          origin.x - region.x,
          origin.y - region.y,
          region.x + region.width - origin.x,
          region.y + region.height - origin.y
        ) *
          0.85) /
        Math.max(1, scale);
      if (radius < 3) throw new Error("触点离边缘太近");
      const two = async (f: number) => {
        const a = ((angle * Math.PI) / 180) * f,
          r = radius * (1 + (scale - 1) * f);
        for (const sign of [-1, 1])
          await finger(sign < 0 ? 1 : 2, {
            x: origin.x + sign * r * Math.cos(a),
            y: origin.y + sign * r * Math.sin(a),
          });
      };
      await two(0);
      await move(duration ?? 500, two);
      return;
    }
    const drag = c.action === "drag";
    let from = start,
      to = end;
    if (!drag && c.direction) {
      const span = (c.scroll_percent ?? 60) / 200;
      const dx =
        c.direction === "left" ? -region.width * span : c.direction === "right" ? region.width * span : 0;
      const dy =
        c.direction === "up" ? -region.height * span : c.direction === "down" ? region.height * span : 0;
      from = { x: center.x - dx, y: center.y - dy };
      to = { x: center.x + dx, y: center.y + dy };
    }
    let p = validate(from);
    const via = drag ? c.via ?? [] : [];
    const path = [...via, { ...validate(to), pause_ms: c.pause_ms ?? (drag ? 300 : 0) }];
    path.forEach(validate);
    await finger(1, p);
    if (drag && c.hold_ms) await pause(c.hold_ms, signal);
    for (const q of path) {
      await move(duration ?? (drag ? 500 : 300), (f) =>
        finger(1, { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f })
      );
      if (q.pause_ms) await pause(q.pause_ms, signal);
      p = q;
    }
  } finally {
    await lift();
  }
}
