import { getOrThrow, type Result } from "@earendil-works/pi-durable/env";

/** getOrThrow, but the FileError code (not_found, is_directory...) is part of the message the model reads. */
export function unwrap<T, E>(result: Result<T, E>): T {
	try {
		return getOrThrow(result);
	} catch (e) {
		const code = (e as { code?: unknown } | null)?.code;
		const msg = e instanceof Error ? e.message : String(e);
		if (typeof code === "string" && !msg.includes(code)) throw new Error(`${code}: ${msg}`, { cause: e });
		throw e;
	}
}
