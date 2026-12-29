import { createElement, Fragment, useSyncExternalStore, type PointerEvent } from "react";
import { Platform } from "react-native";
import { avcCodec, displaySize, iphoneConfig, panelPoint, videoInsets } from "../shared/video";
import type { Action } from "../shared/contracts";

type Frame = { displayWidth: number; displayHeight: number; timestamp: number; close(): void };
type Bitmap = { width: number; height: number; close(): void };
const canvasOptions = { alpha: false, willReadFrequently: false };
type Canvas = {
  width: number;
  height: number;
  getContext(kind: "2d", options: typeof canvasOptions): {
    drawImage(frame: Frame | Bitmap | Canvas, x: number, y: number, width?: number, height?: number): void;
    save(): void;
    restore(): void;
    translate(x: number, y: number): void;
    rotate(angle: number): void;
  };
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  setPointerCapture(id: number): void;
  toBlob(ready: (blob: Blob | null) => void, type: string): void;
};
type DecoderConfig = {
  codec: string;
  optimizeForLatency: boolean;
  description?: Uint8Array;
  hardwareAcceleration?: "prefer-hardware";
};
type Decoder = {
  configure(config: DecoderConfig): void;
  decode(chunk: unknown): void;
  state: string;
  close(): void;
};
type WebCodecs = {
  Blob: new (parts: Uint8Array[], options: { type: string }) => Blob;
  createImageBitmap?: (blob: Blob) => Promise<Bitmap>;
  VideoDecoder: {
    new (callbacks: { output: (frame: Frame) => void; error: (error: Error) => void }): Decoder;
    isConfigSupported(config: DecoderConfig): Promise<{ supported: boolean }>;
  };
  EncodedVideoChunk: new (init: { type: "key" | "delta"; timestamp: number; data: Uint8Array }) => unknown;
};
type Size = { width: number; height: number };

declare const document: {
  createElement(name: "canvas"): Canvas;
  createElement(name: "a"): { href: string; download: string; click(): void };
  hidden: boolean;
  addEventListener(name: string, f: () => void): void;
  removeEventListener(name: string, f: () => void): void;
};
function listen(f: () => void) {
  if (Platform.OS !== "web") return () => {};
  document.addEventListener("visibilitychange", f);
  return () => document.removeEventListener("visibilitychange", f);
}
export function useWindowVisible() {
  return useSyncExternalStore(
    listen,
    () => Platform.OS === "web" && !document.hidden,
    () => false
  );
}

export function player(resize: (size: Size) => void, fail: (message: string) => void) {
  let canvas: Canvas | null = null;
  let display: Canvas | null = null;
  let sample: Canvas | undefined;
  let decoder: Decoder | undefined;
  let pending: ((packet: Uint8Array) => void) | undefined;
  let latest = 0,
    lastStill = 0;
  let annex: Uint8Array | undefined;
  let screenRatio: number | undefined;
  let turn = 0,
    panelWidth = 0,
    panelHeight = 0;
  let pointer: number | undefined;
  let lastMove = 0;
  let dot: { style: { transform: string; opacity: string } } | null = null;
  const dotRef = (node: typeof dot) => {
    dot = node;
  };
  const hide = () => {
    if (dot) dot.style.opacity = "0";
  };
  const close = () => {
    latest++;
    pending = undefined;
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = undefined;
  };
  function present() {
    if (!canvas || !display) return;
    if (sample) sample.getContext("2d", canvasOptions).drawImage(canvas, 0, 0, sample.width, sample.height);
    display.getContext("2d", canvasOptions).drawImage(sample ?? canvas, 0, 0, display.width, display.height);
  }
  function fit(w: number, h: number, scale: number) {
    if (!canvas || !display) return;
    const { width, height, twoPass } = displaySize(w, h, scale, canvas);
    display.width = width;
    display.height = height;
    // A single large reduction skips thin strokes. Average a 2x image into the display pixels.
    if (twoPass) {
      sample ??= document.createElement("canvas");
      sample.width = 2 * width;
      sample.height = 2 * height;
    } else sample = undefined;
    present();
  }
  const output = (frame: Frame) => {
    try {
      if (!canvas || frame.timestamp < lastStill) return;
      const { x, y } = videoInsets(frame.displayWidth, frame.displayHeight, screenRatio);
      const w = Math.min(panelWidth || frame.displayWidth, frame.displayWidth) - 2 * x;
      const h = Math.min(panelHeight || frame.displayHeight, frame.displayHeight) - 2 * y;
      const width = turn % 2 ? h : w,
        height = turn % 2 ? w : h;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        resize({ width, height });
      }
      const ctx = canvas.getContext("2d", canvasOptions);
      if (turn) {
        ctx.save();
        ctx.translate(turn < 3 ? width : 0, turn > 1 ? height : 0);
        ctx.rotate((turn * Math.PI) / 2);
      }
      ctx.drawImage(frame, -x, -y);
      if (turn) ctx.restore();
      present();
    } finally {
      frame.close();
    }
  };
  function receive(packet: Uint8Array) {
    if (Platform.OS !== "web") return;
    const { VideoDecoder, EncodedVideoChunk, createImageBitmap, Blob } = globalThis as unknown as WebCodecs;
    if (!VideoDecoder || !EncodedVideoChunk) {
      fail("当前环境不支持 WebCodecs，请使用 Paseo 桌面版");
      return;
    }
    const tag = packet[0];
    let data = packet.subarray(1);
    try {
      if (tag === 1 || tag === 5) {
        close();
        turn = panelWidth = panelHeight = 0;
        annex = tag === 1 && data[0] === 0 ? data : undefined;
        decoder = new VideoDecoder({
          output,
          error: (e) =>
            fail(tag === 5 ? "无法解码 iPhone 的 HEVC 画面，请检查桌面端硬件解码支持。" : e.message),
        });
        const config: DecoderConfig = {
          ...(tag === 5
            ? iphoneConfig(data)
            : { codec: avcCodec(data), ...(annex ? {} : { description: data }) }),
          optimizeForLatency: true,
        };
        const hardware: DecoderConfig = { ...config, hardwareAcceleration: "prefer-hardware" };
        const current = decoder;
        const queue: Uint8Array[] = [];
        const start = (supported: boolean) => {
          if (decoder !== current || !pending) return;
          pending = undefined;
          try {
            current.configure(supported ? hardware : config);
            for (const packet of queue) receive(packet);
          } catch (e) {
            fail(String(e));
          }
        };
        // Keep the first keyframe, but don't let a slow capability check stall the stream.
        pending = (packet) => {
          queue.push(packet);
          if (queue.length >= 6) start(false);
        };
        void VideoDecoder.isConfigSupported(hardware).then(
          ({ supported }) => start(supported),
          () => start(false)
        );
        return;
      }
      if (pending) {
        pending(packet);
        return;
      }
      if (!decoder || decoder.state !== "configured") return;
      const timestamp = Math.max(latest + 1, Math.round(performance.now() * 1000));
      latest = timestamp;
      // The APK still and video decode independently. A late result must not replace newer pixels.
      if (tag === 8) {
        if (!createImageBitmap) return;
        void createImageBitmap(new Blob([data], { type: "image/png" })).then(
          (bitmap) => {
            try {
              if (latest !== timestamp || !canvas) return;
              if (bitmap.width !== canvas.width || bitmap.height !== canvas.height) return;
              canvas.getContext("2d", canvasOptions).drawImage(bitmap, 0, 0);
              present();
              lastStill = timestamp;
            } finally {
              bitmap.close();
            }
          },
          () => {} // Keep the last video frame if the optional still cannot be decoded.
        );
        return;
      }
      if (tag === 6 || tag === 7) {
        if (data.length < 6 || data[0] > 3) throw new Error("iPhone 视频帧格式异常");
        turn = data[0];
        panelWidth = (data[1] << 8) | data[2];
        panelHeight = (data[3] << 8) | data[4];
        data = data.subarray(5);
      }
      if (tag === 2 && annex) {
        const joined = new Uint8Array(annex.length + data.length);
        joined.set(annex);
        joined.set(data, annex.length);
        data = joined;
      }
      decoder.decode(
        new EncodedVideoChunk({
          type: tag === 2 || tag === 6 ? "key" : "delta",
          timestamp,
          data,
        })
      );
    } catch (e) {
      fail(String(e));
    }
  }
  const ref = (node: Canvas | null) => {
    display = node;
    // Keep original pixels for screenshots and redraws when the panel changes size.
    canvas = node ? document.createElement("canvas") : null;
    if (!node) sample = undefined;
  };
  async function capture() {
    if (Platform.OS !== "web" || !canvas) throw new Error("未连接模拟器");
    const image = await new Promise<Blob | null>((done) => canvas!.toBlob(done, "image/png"));
    if (!image) throw new Error("无法截取当前画面");
    const url = URL.createObjectURL(image);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = "Paseo-" + Date.now() + ".png";
      link.click();
      return url;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    }
  }
  function view(size: Size, send: (a: Action) => void, colors: { foreground: string; surface0: string }) {
    if (Platform.OS !== "web") return null;
    const touch = (phase: "down" | "move" | "up") => (e: PointerEvent) => {
      if (!display || !e.isPrimary || !size.width) return;
      if (phase === "down") {
        if (e.button !== 0 || pointer !== undefined) return;
        pointer = e.pointerId;
        display.setPointerCapture(pointer);
      }
      if (pointer !== undefined && e.pointerId !== pointer) return;
      const r = display.getBoundingClientRect();
      if (dot) {
        dot.style.transform =
          "translate(" +
          (e.clientX - r.left - 12) +
          "px," +
          (e.clientY - r.top - 12) +
          "px) scale(" +
          (phase === "up" || pointer === undefined ? 1 : 1.2) +
          ")";
        dot.style.opacity = phase === "up" ? "0" : pointer === undefined ? "0.62" : "0.9";
      }
      if (pointer === undefined) return;
      if (phase === "up") pointer = undefined;
      if (phase === "move") {
        if (e.timeStamp - lastMove < 16) return;
        lastMove = e.timeStamp;
      }
      const ratio = (n: number, total: number) => Math.max(0, Math.min(1, n / total));
      send({
        type: "touch",
        phase,
        ...panelPoint(ratio(e.clientX - r.left, r.width), ratio(e.clientY - r.top, r.height), turn),
      });
    };
    return createElement(
      Fragment,
      null,
      createElement("canvas", {
        ref,
        "aria-label": "模拟器实时画面",
        style: { ...size, touchAction: "none", userSelect: "none", cursor: "none" },
        onPointerDown: touch("down"),
        onPointerMove: touch("move"),
        onPointerUp: touch("up"),
        onPointerLeave: hide,
        onLostPointerCapture: touch("up"),
        onPointerCancel: touch("up"),
      }),
      createElement(
        "span",
        {
          "aria-hidden": true,
          ref: dotRef,
          style: {
            position: "absolute",
            pointerEvents: "none",
            left: 0,
            top: 0,
            width: 24,
            height: 24,
            borderRadius: 12,
            opacity: 0,
            border: "1.5px solid " + colors.foreground,
            boxSizing: "border-box",
            boxShadow: "0 0 0 1px " + colors.surface0,
            background: colors.surface0 + "55",
            display: "grid",
            placeItems: "center",
            transition: "opacity 120ms",
          },
        },
        createElement("span", {
          style: { width: 7, height: 7, borderRadius: 4, background: colors.foreground },
        })
      )
    );
  }
  function setScreenRatio(ratio: number) {
    screenRatio = ratio;
  }
  return { close, receive, view, capture, fit, setScreenRatio };
}
