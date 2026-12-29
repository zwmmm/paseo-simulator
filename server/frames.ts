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

export function idleRate() {
  let quiet = 0,
    slow = false,
    refinements = 0;
  return (event: number | "input" | "keyframe") => {
    // Baguette sends several large deltas after a keyframe even on a static screen.
    if (event === "keyframe") {
      refinements = slow ? 7 : 0;
      return;
    }
    if (event !== "input" && refinements > 0) {
      refinements--;
      return;
    }
    if (event === "input" || event >= 3000) {
      refinements = 0;
      quiet = 0;
      if (slow) {
        slow = false;
        return 60;
      }
    } else if (!slow) {
      quiet = event < 800 ? quiet + 1 : 0;
      if (quiet >= 90) {
        slow = true;
        return 6;
      }
    }
  };
}
