import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { SimulatorPanel } from "./client/panel";

export default function contribute(client: PluginClientContext) {
  if (Platform.OS !== "web") return;

  const removers: Array<() => void | Promise<void>> = [];
  for (const platform of ["ios", "android"] as const) {
    const id = platform + "-simulator";
    const title = (platform === "ios" ? "iOS" : "Android") + " 模拟器";
    removers.push(
      client.addWorkspacePanel({
        id,
        title,
        icon: "Smartphone",
        locations: ["explorer", "workspace"],
        minWidth: 300,
        Component: (props) => <SimulatorPanel {...props} platform={platform} />,
      })
    );
    removers.push(
      client.addCommandCenterItem({
        id: "open-" + id,
        title: "打开 " + title,
        icon: "Smartphone",
        keywords: [platform, "Simulator"],
        context: "workspace",
        onSelect({ workspaceLayout }) {
          workspaceLayout.open({ panelId: id }, { placement: { type: "explorer" } });
        },
      })
    );
  }
  return async () => {
    for (const remove of removers) await remove();
  };
}
