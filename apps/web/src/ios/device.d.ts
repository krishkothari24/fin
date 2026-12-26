declare module "fin-device" {
  export function start(bridge:import("./contract").DeviceBridge|null): Promise<import("./contract").Workspace>;
}
