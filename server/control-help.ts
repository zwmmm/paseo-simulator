import { z } from "zod";
import { androidInput, type Command } from "./android-actions.ts";

const target = ["ref", "find", "role", "x", "y"] as const;
const gesture = [...target, "from", "to", "endX", "endY", "duration_ms", "durationMs"] as const;
const task = ["task_id", "since_step"] as const;

// This index selects documentation only. androidInput remains the sole source of validation.
export const androidFields = {
  connect: ["task", "read_only", "apps", "device"],
  release: ["outcome", "summary", "export"],
  observe: ["wait_ms", "screenshot", "save"],
  screenshot: [],
  tap: [...target, "long_press", "count", "settle_ms"],
  type: ["ref", "find", "role", "text", "append", "submit", "settle_ms"],
  swipe: [...gesture, "direction", "until", "max_swipes", "scroll_percent", "settle_ms"],
  drag: [...gesture, "via", "hold_ms", "pause_ms", "settle_ms"],
  pinch: [...target, "scale", "rotation", "duration_ms", "settle_ms"],
  key: ["key", "settle_ms"],
  launch: ["app", "language", "region", "settle_ms"],
  wait_for: ["text", "any", "gone", "area", "timeout_ms"],
  apps: ["query"],
  batch: ["steps"],
  read_list: ["ref", "scroll_area", "scroll_percent", "direction", "max_ms", "max_screens", "continuation"],
  files: ["operation", "paths", "content", "replace"],
  app: ["operation", "paths", "app"],
  logs: ["app", "kind", "since", "filter", "level", "limit"],
  device: ["appearance", "rotation", "location", "fold", "reset"],
  handoff: ["reason"],
  task_run: ["task", "apps", "read_only"],
  task_status: task,
  task_wait: [...task, "timeout_ms"],
  task_steer: ["task_id", "message"],
  task_cancel: ["task_id"],
  task_list: [],
} as const satisfies Record<Command["action"], readonly (keyof Command)[]>;

export function describeControl(schema: z.ZodObject, action: string, names: readonly string[]) {
  const shape = Object.fromEntries(names.map((key) => [key, schema.shape[key]]));
  if (schema === androidInput) {
    const { operation, steps, rotation, direction } = androidInput.shape;
    if (action === "read_list") shape.direction = direction.unwrap().extract(["up", "down"]);
    if (action === "files") shape.operation = operation.unwrap().extract(["list", "upload", "push", "pull"]);
    if (action === "app") shape.operation = operation.unwrap().extract(["install", "stop", "uninstall"]);
    if (action === "pinch") shape.rotation = rotation.unwrap().options[0];
    if (action === "device") shape.rotation = rotation.unwrap().options[1];
    if (action === "batch") {
      const step = steps.unwrap().element.pick({ tool: true, if_shown: true, if_not_shown: true, if_on: true, if_off: true });
      shape.steps = z.array(step.loose()).min(1).max(50)
        .describe("Put action fields beside tool in each step. Ask for help on that action for details.");
    }
  }
  const fields = z.toJSONSchema(z.object(shape), { io: "input" }).properties;
  return { text: JSON.stringify({ action, fields }) };
}
