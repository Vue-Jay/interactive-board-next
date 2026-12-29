import {registerPlugin, type PluginListenerHandle} from "@capacitor/core";

interface NativeSystemUi {
  setBoardMode(options: {enabled: boolean}): Promise<void>;
  openAndroidUpdate(options: {version: string; sizeBytes: number}): Promise<{state: "permission" | "installer"}>;
  openAndroidReleasePage(): Promise<void>;
  addListener(event: "androidUpdateProgress", listener: (data: {received: number; total: number}) => void): Promise<PluginListenerHandle>;
}

// The Android activity registers one native plugin for both callers.
export const LektrusSystemUi = registerPlugin<NativeSystemUi>("LektrusSystemUi");
