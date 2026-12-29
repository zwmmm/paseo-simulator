export function avcCodec(header: Uint8Array) {
  const offset =
    header[0] === 1
      ? 1
      : header[0] === 0 && header[1] === 0 && header[2] === 1
      ? 4
      : header[0] === 0 && header[1] === 0 && header[2] === 0 && header[3] === 1
      ? 5
      : 0;
  if (!offset || header.length < offset + 3 || (offset !== 1 && (header[offset - 1] & 31) !== 7)) {
    throw new Error("无效的 H.264 配置");
  }
  return (
    "avc1." + Array.from(header.subarray(offset, offset + 3), (v) => v.toString(16).padStart(2, "0")).join("")
  );
}

export function iphoneConfig(header: Uint8Array) {
  const length = header[0];
  const codec = String.fromCharCode(...header.subarray(1, length + 1));
  const description = header.subarray(length + 1);
  if (!/^hvc1\.[\w.]+$/.test(codec) || description.length < 23 || description[0] !== 1)
    throw new Error("无效的 iPhone HEVC 配置");
  return { codec, description };
}

export function panelPoint(x: number, y: number, turn: number) {
  switch (turn) {
    case 1:
      return { x: y, y: 1 - x };
    case 2:
      return { x: 1 - x, y: 1 - y };
    case 3:
      return { x: 1 - y, y: x };
    default:
      return { x, y };
  }
}

export function contained(w: number, h: number, videoWidth: number, videoHeight: number) {
  const scale = Math.min(w / videoWidth, h / videoHeight);
  return { width: Math.round(videoWidth * scale), height: Math.round(videoHeight * scale) };
}

export function videoInsets(width: number, height: number, shortToLong?: number) {
  if (!shortToLong) return { x: 0, y: 0 };
  const ratio = width > height ? 1 / shortToLong : shortToLong;
  const content = contained(width, height, ratio, 1);
  const x = Math.floor((width - content.width) / 2);
  const y = Math.floor((height - content.height) / 2);
  // A changed display mode can invalidate the initial ratio. Only trim encoder alignment.
  return x >= 8 || y >= 8 ? { x: 0, y: 0 } : { x, y };
}

export function frameLayout(w: number, h: number, videoWidth: number, videoHeight: number) {
  const padding = Math.max(2, Math.min(6, Math.round(Math.min((w - 32) / 414, (h - 36) / 886) * 6)));
  const screen = contained(
    Math.max(0, w - 32 - padding * 2),
    Math.max(0, h - 36 - padding * 2),
    videoWidth,
    videoHeight
  );
  return { ...screen, padding };
}

export function displaySize(w: number, h: number, scale: number, frame: { width: number; height: number }) {
  const width = Math.min(frame.width, Math.round(w * scale));
  const height = Math.min(frame.height, Math.round(h * scale));
  return { width, height, twoPass: frame.width > 2 * width && frame.height > 2 * height };
}

export function point(x: number, y: number, width: number, height: number) {
  const pixel = (v: number, size: number) => Math.min(size - 1, Math.max(0, Math.round(v * size)));
  return { x: pixel(x, width), y: pixel(y, height) };
}
