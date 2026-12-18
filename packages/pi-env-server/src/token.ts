import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TOKEN_RE = /^[0-9a-f]{64}$/;

export function loadOrCreateToken(dir: string, options: { rotate?: boolean } = {}): { token: string; created: boolean } {
	const file = join(dir, "token");
	if (!options.rotate && existsSync(file)) {
		const existing = readFileSync(file, "utf8").trim();
		if (TOKEN_RE.test(existing)) return { token: existing, created: false };
	}
	const token = randomBytes(32).toString("hex");
	mkdirSync(dir, { recursive: true });
	writeFileSync(file, `${token}\n`, { mode: 0o600 });
	return { token, created: true };
}
