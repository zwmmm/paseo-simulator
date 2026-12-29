import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { Platform } from "react-native";
import { ApkPrompt, apkLauncher } from "./client/apk";
import { SimulatorPanel } from "./client/panel";

export default function contribute(client: PluginClientContext) {
  if (Platform.OS !== "web") return;

  const removers: Array<() => void | Promise<void>> = [];
  const apk = apkLauncher(client);
  removers.push(
    client.addFilePanel({
      id: "apk-preview",
      title: "APK 预览",
      icon: "Smartphone",
      files: { extensions: ["apk"] },
      Component: ({ file, theme, workspaceId }) => (
        <ApkPrompt
          key={file.path}
          theme={theme}
          path={file.path}
          start={(path, name) => apk.open(workspaceId, path, name)}
        />
      ),
    })
  );
  for (const platform of ["ios", "android"] as const) {
    const id = platform + "-simulator";
    const title = (platform === "ios" ? "iOS" : "Android") + " 模拟器";
    const panel = {
      id,
      title,
      icon: "Smartphone",
      locations: ["explorer", "workspace"] as const,
      minWidth: 300,
    };
    removers.push(
      platform === "android"
        ? client.addWorkspacePanel({
            ...panel,
            params: z.object({ previewId: z.string().uuid().optional(), name: z.string().optional() }),
            identity: ({ previewId }) => previewId ?? id,
            Component: (props) => (
              <SimulatorPanel
                {...props}
                platform={platform}
                openApk={apk.open}
                previewId={props.params.previewId}
                apkName={props.params.name}
              />
            ),
          })
        : client.addWorkspacePanel({
            ...panel,
            Component: (props) => <SimulatorPanel {...props} platform={platform} openApk={apk.open} />,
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
    await apk.close();
    for (const remove of removers) await remove();
  };
}
