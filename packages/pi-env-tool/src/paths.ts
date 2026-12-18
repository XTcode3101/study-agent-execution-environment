import type { Context } from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { unwrap } from "./errors.ts";

/** Place `path` via the env (never node:path), so a remote POSIX env resolves against its own cwd. */
export async function resolvePath(env: ExecutionEnv, path: string, context: Context): Promise<string> {
	const clean = path.startsWith("@") ? path.slice(1) : path;
	return unwrap(await env.absolutePath(clean, context));
}
