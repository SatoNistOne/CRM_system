import { isIPv4 } from "node:net";

export function lanOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const address = new URL(value);
  const [first, second] = address.hostname.split(".").map(Number);
  const privateAddress = address.hostname === "127.0.0.1" || first === 10
    || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  if (address.protocol !== "http:" || !isIPv4(address.hostname) || !privateAddress
    || !address.port || address.pathname !== "/" || address.username || address.password || address.search || address.hash) {
    throw new Error("CRM_LAN_URL должен быть HTTP-адресом ноутбука в локальной сети с портом.");
  }
  return address.origin;
}
