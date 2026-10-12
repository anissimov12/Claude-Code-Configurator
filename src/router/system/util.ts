import { randomBytes } from "node:crypto";

export const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));
export const rand = (n = 12) => randomBytes(n).toString("hex");
