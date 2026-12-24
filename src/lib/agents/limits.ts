import type { User } from "../auth";
import { clientIp, rateLimit } from "../rate-limit";

const [HOUR, DAY] = [3_600, 86_400];

/** Model turns cost money, and a free key has a limit per day. The demo is open to everyone, so its visitors are counted by address, and all together. */
export async function limitRuns(user: Pick<User, "id" | "isDemo">, headers: Headers) {
  if (user.isDemo) {
    await rateLimit("run:demo", clientIp(headers), 15, HOUR, "You have started many runs in the demo. Take a break of an hour, or look at the finished ones.");
    await rateLimit("run:demo:all", "all", 60, DAY, "The demo has used up its runs for today. The recorded ones can still be looked at.");
  } else await rateLimit("run:user", user.id, 60, HOUR);
}
/** Going on with a run, and answering for it. */
export const limitTurns = (user: User, headers: Headers) => rateLimit("turn", user.isDemo ? clientIp(headers) : user.id, 120, HOUR);
export const limitTools = (user: User, headers: Headers) => rateLimit("tool", user.isDemo ? clientIp(headers) : user.id, 120, HOUR);
/** Connecting makes this server call an address of the user's choice. */
export const limitServers = (user: User, headers: Headers) => rateLimit("server", user.isDemo ? clientIp(headers) : user.id, 10, HOUR);
/** One evaluation is about eighty model turns. */
export async function limitEvals(user: User, headers: Headers) {
  if (user.isDemo) {
    await rateLimit("eval:demo", clientIp(headers), 3, HOUR, "You have started three evaluations in this hour. An evaluation takes many model turns, so the demo has a limit.");
    await rateLimit("eval:demo:all", "all", 5, DAY, "The demo has used up its evaluations for today. The finished ones can still be looked at.");
  } else await rateLimit("eval:user", user.id, 10, HOUR);
}
/** Calls of the API, by key. Those of the demo also count towards the runs of the demo. */
export async function limitInvoke(key: { id: string; isDemo: boolean }, headers: Headers) {
  if (key.isDemo) await limitRuns({ id: key.id, isDemo: true }, headers);
  else await rateLimit("invoke", key.id, 60, HOUR, "This key has started 60 runs in this hour.");
}
export const limitReads = (keyId: string) => rateLimit("invoke:read", keyId, 1_200, HOUR);
