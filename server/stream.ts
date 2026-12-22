import type { AndroidCommand, IphoneCommand } from "./agent";
import type { Action } from "../shared/contracts";

export type Control = (action: Action) => Promise<void>;
export type Stream = (
  id: string,
  context: {
    transport?: string;
    connection?: "USB" | "Wi-Fi";
    signal: AbortSignal;
    push: (packet: Uint8Array) => Promise<void>;
    ready: (input: Control, command?: AndroidCommand, iphone?: IphoneCommand) => Promise<void>;
  }
) => Promise<void>;
