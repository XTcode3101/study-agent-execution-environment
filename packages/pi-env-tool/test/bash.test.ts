import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEFAULT_MAX_BYTES } from "@earendil-works/pi-coding-agent";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createBashTool } from "../src/bash.ts";

const ctx = {} as never;
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "pi-env-tool-")));
const text = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? "").join("");
// NodeExecutionEnv uses bash (Git for Windows on win32), so POSIX commands work everywhere.
const run = (dir: string, params: { command: string; timeout?: number }, signal?: AbortSignal, onUpdate?: never) =>
	createBashTool(new NodeExecutionEnv({ cwd: dir })).execute("id", params, signal, onUpdate, ctx);

test("echo returns output", async () => {
	const r = await run(tmp(), { command: "echo hi" });
	assert.match(text(r), /hi/);
});

test("nonzero exit is error with output", async () => {
	await assert.rejects(run(tmp(), { command: "echo boom && exit 3" }), (e: Error) => {
		assert.match(e.message, /boom/);
		assert.match(e.message, /code 3/);
		return true;
	});
});

test("timeout kills", async () => {
	const t0 = Date.now();
	await assert.rejects(run(tmp(), { command: "sleep 30", timeout: 1 }), /timed out/);
	assert.ok(Date.now() - t0 < 5000);
});

test("abort kills", async () => {
	const ac = new AbortController();
	setTimeout(() => ac.abort(), 300);
	const t0 = Date.now();
	await assert.rejects(run(tmp(), { command: "sleep 30" }, ac.signal), /aborted/i);
	assert.ok(Date.now() - t0 < 5000);
});

test("invalid timeout rejected", async () => {
	await assert.rejects(run(tmp(), { command: "echo hi", timeout: -1 }), /Invalid timeout/);
});

test("huge output is bounded", async () => {
	const r = await run(tmp(), { command: "head -c 5000000 /dev/zero | tr '\\0' 'a'; echo" });
	const t = text(r);
	assert.ok(Buffer.byteLength(t) <= DEFAULT_MAX_BYTES + 200, `len ${Buffer.byteLength(t)}`);
	assert.match(t, /Full output:/);
});

test("runs in env.cwd", async () => {
	const dir = tmp();
	const r = await run(dir, { command: "pwd" });
	// Git Bash maps the Windows temp dir to /tmp, so compare the unique last segment.
	assert.ok(text(r).trim().endsWith(dir.split(/[\\/]/).pop() as string), text(r));
});
