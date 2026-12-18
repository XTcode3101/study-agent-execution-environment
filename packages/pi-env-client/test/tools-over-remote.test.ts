import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createEnvTools } from "pi-env-tool";
import { createEnvServer } from "../../pi-env-server/src/server.ts";
import { connectEnv } from "../src/index.ts";

const TOKEN = "cd".repeat(32);
const server = createEnvServer({ token: TOKEN });
const tmp = mkdtempSync(join(tmpdir(), "tools-over-remote-"));
let close: () => Promise<void>;
let tools: ReturnType<typeof createEnvTools>;
const ctx = {} as never;

async function call(name: string, params: Record<string, unknown>, signal?: AbortSignal) {
	const tool = tools.find((t) => t.name === name);
	assert.ok(tool);
	const r = await (tool.execute as (...a: unknown[]) => Promise<{ content: Array<{ text: string }> }>)("id", params, signal, undefined, ctx);
	return r.content.map((c) => c.text).join("");
}

before(async () => {
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const c = await connectEnv({ url, token: TOKEN, cwd: tmp });
	close = c.close;
	tools = createEnvTools(c.env);
});
after(async () => {
	await close?.().catch(() => {});
	server.closeAllConnections();
	await new Promise<void>((r) => server.close(() => r()));
	rmSync(tmp, { recursive: true, force: true });
});

test("write -> read(offset/limit) -> edit -> bash over remote env", async () => {
	await call("write", { path: "sub/a.txt", content: "l1\nl2\nl3\nl4\n" });
	const part = await call("read", { path: "sub/a.txt", offset: 2, limit: 2 });
	assert.match(part, /l2/);
	assert.match(part, /l3/);
	assert.doesNotMatch(part, /l1/);
	await call("edit", { path: "sub/a.txt", edits: [{ oldText: "l2", newText: "LL" }] });
	assert.match(await call("bash", { command: "cat sub/a.txt" }), /l1\nLL\nl3/);
	assert.ok((await call("bash", { command: "pwd" })).trim().length > 0);
});

test("read of a missing file reports not_found", async () => {
	await assert.rejects(call("read", { path: "nope.txt" }), /not_found/);
});

test("bash non-zero exit rejects with code", async () => {
	await assert.rejects(call("bash", { command: "echo out; exit 3" }), /Command exited with code 3/);
});

test("bash abort", async () => {
	const ac = new AbortController();
	setTimeout(() => ac.abort(), 300);
	await assert.rejects(call("bash", { command: "sleep 30" }, ac.signal), /Command aborted/);
});
