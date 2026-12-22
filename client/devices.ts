import type { Device } from "../shared/contracts";

export function preferredDevice(devices: Device[], previous?: Device) {
  if (!previous) return devices.find((d) => !d.physical && d.running) ?? devices.find((d) => !d.physical);
  const exact = devices.find(
    (d) => d.id === previous.id && d.platform === previous.platform && d.name === previous.name
  );
  if (exact || previous.physical || previous.platform !== "android") return exact;
  const same = devices.filter((d) => !d.physical && d.platform === "android" && d.name === previous.name);
  return same.length === 1 ? same[0] : undefined;
}
