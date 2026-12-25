// Objects that point back at themselves: an engine without a tracing collector keeps such a ring, with all it holds, until its collector for rings runs.

/** The way from an object back to itself ("hit.job"), or null. Looks through plain objects, arrays, maps and sets, not into functions: see wayTo. @param {any} root */
export const wayBack = (root) => wayTo(root, [root]);

/** The way from an object to any of the goals, or null. For a ring that closes in a function: what the function holds is the root, what holds the function the goals.
 * @param {any} root @param {any[]} goals @returns {string | null} */
export function wayTo(root, goals) {
    const from = new Map([[root, ""]]), list = [root];
    for (const x of list) {
        if (ArrayBuffer.isView(x)) continue;
        const kids = x instanceof Map ? [...x].flatMap(([k, v], n) => [[`key ${n}`, k], [`value ${n}`, v]]) : x instanceof Set ? [...x].map((v, n) => [String(n), v]) : Object.entries(x);
        for (const [name, v] of kids) {
            if (v === null || typeof v !== "object") continue; const way = from.get(x) === "" ? name : `${from.get(x)}.${name}`; if (goals.includes(v)) return way;
            if (!from.has(v)) { from.set(v, way); list.push(v); }
        }
    }
    return null;
}
