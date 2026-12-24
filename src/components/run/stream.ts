export type Problem = { message: string; fields?: Record<string, string> };
export const OFFLINE: Problem = { message: "The connection was lost. Check your network, then try again." };

/** The API's own words for what went wrong, or null when all is well. */
export async function problemOf(response: Response): Promise<Problem | null> {
  if (response.ok) return null;
  const body = (await response.json().catch(() => null)) as { error?: Problem } | null;
  return body?.error ?? { message: "The server did not answer. Try again." };
}

/** Reads a stream to its end. Each line is a JSON object. */
export async function readLines<L>(response: Response, onLine: (line: L) => void): Promise<void> {
  const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await stream.read();
    if (done) return;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const text of lines) onLine(JSON.parse(text) as L);
  }
}
export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
