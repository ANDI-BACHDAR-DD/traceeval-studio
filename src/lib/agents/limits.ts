import type { User } from "../auth";
import { clientIp, rateLimit } from "../rate-limit";

const [HOUR, DAY] = [3_600, 86_400];

/** Model turns cost money. The demo is open to everyone, so its visitors are counted by address, and all together. */
export async function limitRuns(user: User, headers: Headers) {
  if (user.isDemo) {
    await rateLimit("run:demo", clientIp(headers), 15, HOUR, "You have started many runs in the demo. Take a break of an hour, or look at the finished ones.");
    await rateLimit("run:demo:all", "all", 250, DAY, "The demo has used up its runs for today. The recorded ones can still be looked at.");
  } else await rateLimit("run:user", user.id, 60, HOUR);
}
/** Going on with a run, and answering for it. */
export const limitTurns = (user: User, headers: Headers) => rateLimit("turn", user.isDemo ? clientIp(headers) : user.id, 120, HOUR);
export const limitTools = (user: User, headers: Headers) => rateLimit("tool", user.isDemo ? clientIp(headers) : user.id, 120, HOUR);
/** Connecting makes this server call an address of the user's choice. */
export const limitServers = (user: User, headers: Headers) => rateLimit("server", user.isDemo ? clientIp(headers) : user.id, 10, HOUR);
