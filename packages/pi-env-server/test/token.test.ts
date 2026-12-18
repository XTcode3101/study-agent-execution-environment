import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadOrCreateToken } from "../src/token.ts";

const tmp = () => join(mkdtempSync(join(tmpdir(), "pes-token-")), "home");

test("creates 64-hex token once and reuses it", () => {
	const dir = tmp();
	const a = loadOrCreateToken(dir);
	assert.equal(a.created, true);
	assert.match(a.token, /^[0-9a-f]{64}$/);
	const b = loadOrCreateToken(dir);
	assert.equal(b.created, false);
	assert.equal(b.token, a.token);
});

test("rotate replaces token", () => {
	const dir = tmp();
	const a = loadOrCreateToken(dir);
	const b = loadOrCreateToken(dir, { rotate: true });
	assert.equal(b.created, true);
	assert.notEqual(b.token, a.token);
});
