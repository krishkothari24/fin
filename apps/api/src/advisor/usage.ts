export function dollars(nanos: number) {
  return (nanos / 1e9).toFixed(9).replace(/0{1,7}$/, "");
}
export function usageMonth() {
  return new Date().toISOString().slice(0, 7);
}
