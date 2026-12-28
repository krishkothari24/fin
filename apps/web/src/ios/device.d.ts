declare module "fin-device" {
  export function start(
    bridge: import("./contract").DeviceBridge | null,
    classify?: import("@fin/shared").OnDeviceClassifier,
  ): Promise<import("./contract").Workspace>;
}
