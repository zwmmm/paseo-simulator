export async function* avccPackets(source: AsyncIterable<Buffer> | Iterable<Buffer>, maxBytes = 8 * 1024 * 1024) {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of source) {
    rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    while (rest.length >= 4) {
      const size = rest.readUInt32BE(0);
      if (size < 2 || size > maxBytes) throw new Error("视频帧长度异常");
      if (rest.length < 4 + size) break;
      yield rest.subarray(4, 4 + size);
      rest = rest.subarray(4 + size);
    }
  }
  if (rest.length) throw new Error("视频流提前中断");
}

// Only sample delta sizes. An IDR after retuning does not indicate motion.
export function idleRate() {
  let quiet = 0,
    slow = false;
  return (event: number | "input") => {
    if (event === "input" || event >= 450) {
      quiet = 0;
      if (slow) {
        slow = false;
        return 30;
      }
    } else if (!slow) {
      quiet = event < 220 ? quiet + 1 : 0;
      if (quiet >= 45) {
        slow = true;
        return 6;
      }
    }
  };
}
