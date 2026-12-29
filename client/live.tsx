import { useEffect, useLayoutEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useSubscription } from "@getpaseo/plugin/client";
import { watchDevice, type Action, type Device } from "../shared/contracts";
import { frameLayout } from "../shared/video";
import { player } from "./web";

function smoothCorners(w: number, h: number, radius: number) {
  // Keep the circular corner's diagonal inset. Collinear controls ease into each straight edge.
  const r = Math.min(radius, w / 3, h / 3);
  const a = r * (1 - Math.SQRT1_2);
  const end = 1.5 * r;
  const path = [
    `M 0 ${end} C 0 ${r} 0 ${2 * a} ${a} ${a} S ${r} 0 ${end} 0`,
    `H ${w - end} C ${w - r} 0 ${w - 2 * a} 0 ${w - a} ${a} S ${w} ${r} ${w} ${end}`,
    `V ${h - end} C ${w} ${h - r} ${w} ${h - 2 * a} ${w - a} ${h - a} S ${w - r} ${h} ${w - end} ${h}`,
    `H ${end} C ${r} ${h} ${2 * a} ${h} ${a} ${h - a} S 0 ${h - r} 0 ${h - end} Z`,
  ].join(" ");
  return { clipPath: `path("${path}")` };
}

export type Connection = { session: string; capture: () => Promise<string> };
type Props = {
  theme: PluginTheme;
  device: Device;
  apk?: boolean;
  workspaceId: string;
  connected: (connection: Connection) => void;
  fail: (error: string) => void;
  send: (action: Action) => void;
  ready: (value: boolean) => void;
};
export function Live({ theme, apk, device, workspaceId, connected, fail, send, ready }: Props) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [image, setImage] = useState({ width: 0, height: 0 });
  const [video] = useState(() => player(setImage, fail));
  const { scale } = useWindowDimensions();
  const status = useSubscription(
    watchDevice,
    { apk, platform: device.platform, id: device.id, name: device.name, workspaceId },
    (event) => {
      if (event instanceof Uint8Array) video.receive(event);
      else {
        if (event.screenRatio) video.setScreenRatio(event.screenRatio);
        connected({ ...event, capture: video.capture });
      }
    }
  );
  useEffect(() => () => video.close(), [video]);
  useEffect(() => {
    if (status.status === "error") fail(status.error.message);
    if (status.status === "closed") fail("设备已断开");
  }, [status, fail]);
  useEffect(() => {
    if (image.width) {
      ready(true);
      return;
    }
    const iphone = device.platform === "ios" && device.physical;
    const timer = setTimeout(
      () => fail("未收到画面，请刷新设备后重试"),
      iphone ? 60000 : device.running ? 25000 : 180000
    );
    return () => clearTimeout(timer);
  }, [image.width, device, fail, ready]);
  const { padding, width, height } = frameLayout(box.width, box.height, image.width || 1, image.height || 1);
  useLayoutEffect(() => {
    if (image.width && width && height) video.fit(width, height, scale);
  }, [image, video, width, height, scale]);
  const radius = Math.round(Math.min(width, height) * 0.112);
  const corners = (inset: number) =>
    device.platform === "android"
      ? smoothCorners(width + 2 * inset, height + 2 * inset, radius + inset)
      : { borderRadius: radius + inset };
  return (
    <View
      onLayout={(e) => setBox(e.nativeEvent.layout)}
      style={{
        flex: 1,
        alignSelf: "stretch",
        alignItems: "center",
        justifyContent: "center",
        opacity: image.width ? 1 : 0,
      }}
    >
      <View style={{ padding, ...corners(padding), overflow: "hidden" }}>
        <View
          pointerEvents="none"
          style={{ position: "absolute", inset: 0, opacity: 0.17, backgroundColor: theme.colors.foreground }}
        />
        <View style={{ width, height, ...corners(0), overflow: "hidden" }}>
          {video.view({ width, height }, send, theme.colors)}
        </View>
      </View>
    </View>
  );
}
