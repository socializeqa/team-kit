/**
 * The brain — what Socialize knows about the client an app runs for: house
 * rules, facts, voice, words never said, staff names as spelled, answers.
 * It is kept once, in HQ's Brain room, and every writer that speaks for the
 * client reads it from there: the AI hostess, the review replies, the bots.
 * One brain per client, never shared: the app's key opens its own client's
 * brain and no other.
 *
 * The same key as `notify`. Config is passed in; never throws: a brain that
 * cannot be read leaves the app on what it knew, and says so in `error`.
 */
import { callHq } from "./hq.js";
export const BRAIN_URL = "https://socialize.qa/api/brain";
/** The client's brain, for one branch when named (its own lines plus the whole client's). */
export async function readBrain(config, options = {}) {
    if (!config.key)
        return { ok: false, error: "No hub key." };
    const url = new URL(config.url ?? BRAIN_URL);
    if (options.branch)
        url.searchParams.set("branch", options.branch);
    const body = await callHq(url, config.key, {}, config.timeoutMs ?? 6000);
    if (!body.ok)
        return { ok: false, error: body.error };
    return { ok: true, text: body.text ?? "", lines: body.lines ?? [], updatedAt: body.updatedAt ?? null };
}
