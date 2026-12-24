import { lookup as systemLookup, type LookupAddress } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent, fetch as undiciFetch, type RequestInit as UndiciInit } from "undici";
import { AppError } from "../errors";

/** Addresses that are not on the public internet: this machine, its network, cloud metadata, and ways to write them in IPv6. */
const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
/** The only IPv6 space in public use. Inside it, 2002::/16 and 2001::/32 can wrap a private IPv4 address. */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet("2000::", 3, "ipv6");
const TUNNELS = new BlockList();
TUNNELS.addSubnet("2002::", 16, "ipv6");
TUNNELS.addSubnet("2001::", 32, "ipv6");
TUNNELS.addSubnet("2001:db8::", 32, "ipv6");

export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !PRIVATE.check(address, "ipv4");
  return kind === 6 && PUBLIC_V6.check(address, "ipv6") && !TUNNELS.check(address, "ipv6");
}

const refuse = (message: string) => new AppError(400, "BAD_ADDRESS", message);

export function checkedUrl(raw: string): URL {
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || url.protocol !== "https:") throw refuse("Enter an address that starts with https://.");
  if (url.username || url.password) throw refuse("Leave the user name and password out of the address.");
  if (url.port) throw refuse("Only the standard https port is allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) ? !isPublicAddress(host) : !host.includes(".")) throw refuse("This address is not on the public internet.");
  return url;
}

type Resolver = (host: string, options: { all: true }, done: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;
/**
 * A fetch for addresses that users type in. The check happens on the address the socket connects to, not on the name
 * beforehand: a name could point somewhere public when it is checked and to 127.0.0.1 a moment later.
 */
export function safeFetch({ resolve = systemLookup as Resolver, maxBytes = 1_000_000, timeoutMs = 25_000 }: { resolve?: Resolver; maxBytes?: number; timeoutMs?: number } = {}) {
  const dispatcher = new Agent({
    connect: {
      timeout: 8_000,
      lookup: (host, options, done) => resolve(host, { all: true }, (error, found) => {
        if (error) return done(error, "", 0);
        const safe = found.filter((a) => isPublicAddress(a.address));
        // One private address among public ones is an attack or a mistake. Neither deserves a connection.
        if (safe.length === 0 || safe.length < found.length) return done(Object.assign(new Error("not a public address"), { code: "EPRIVATE" }), "", 0);
        if (options.all) return (done as unknown as (error: null, addresses: LookupAddress[]) => void)(null, safe);
        done(null, safe[0]!.address, safe[0]!.family);
      }),
    },
  });
  return async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = checkedUrl(String(input));
    const deadline = AbortSignal.timeout(timeoutMs);
    const response = await undiciFetch(url, {
      ...(init as UndiciInit), headers: Object.fromEntries(new Headers(init.headers)), dispatcher,
      // A redirect could lead back inside.
      redirect: "error", signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
    });
    let bytes = 0;
    // The same class at run time. Only the type declarations of undici and the DOM differ.
    const body = (response.body as ReadableStream<Uint8Array> | null)?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) controller.error(new Error("The server sent too much data"));
        else controller.enqueue(chunk);
      },
    }));
    return new Response([204, 205, 304].includes(response.status) ? null : (body as BodyInit | undefined) ?? null, { status: response.status, statusText: response.statusText, headers: Object.fromEntries(response.headers) });
  };
}
