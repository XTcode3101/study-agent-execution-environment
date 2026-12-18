import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createEnvServer } from "../../pi-env-server/src/server.ts";
import { connectEnv } from "../src/index.ts";

const TOKEN = "ab".repeat(32);
let server: Server;
let url: string;
let requests: number;
let tmp: string;
const closers: Array<() => Promise<void>> = [];

beforeEach(async () => {
	tmp = mkdtempSync(join(tmpdir(), "pi-env-client-"));
	requests = 0;
	server = createEnvServer({ token: TOKEN });
	server.on("upgrade", () => requests++);
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
	for (const c of closers.splice(0)) await c().catch(() => {});
	server.closeAllConnections();
	await new Promise<void>((r) => server.close(() => r()));
	rmSync(tmp, { recursive: true, force: true });
});

async function connect(cwd: string, token = TOKEN) {
	const c = await connectEnv({ url, token, cwd });
	closers.push(() => c.close());
	return c;
}

test("roundtrip through remote env", async () => {
	const { env } = await connect(tmp);
	assert.deepEqual(await env.writeFile("a.txt", "xin chào", ctx), { ok: true, value: undefined });
	assert.deepEqual(await env.readTextFile("a.txt", ctx), { ok: true, value: "xin chào" });
	const r = await env.exec("echo hi", { cwd: env.cwd }, ctx);
	assert.ok(r.ok && r.value.exitCode === 0);
});

test("wrong token rejects", async () => {
	await assert.rejects(connect(tmp, "00".repeat(32)), /401/);
});

test("server down rejects", async () => {
	await new Promise<void>((r) => server.close(() => r()));
	const t = Date.now();
	await assert.rejects(connectEnv({ url, token: TOKEN, cwd: tmp }));
	assert.ok(Date.now() - t < 5000);
	// afterEach closes again: make it a no-op
	server = createEnvServer({ token: TOKEN });
});

test("close ends daemon", async () => {
	const exited = new Promise<void>((r) => server.once("daemon-exit", () => r()));
	const c = await connect(tmp);
	await c.close();
	await exited;
});

test("cwd is required", async () => {
	for (const bad of [{ url, token: TOKEN, cwd: "" }, { url: "", token: TOKEN, cwd: tmp }, { url, token: "", cwd: tmp }]) {
		await assert.rejects(connectEnv(bad));
	}
	assert.equal(requests, 0);
});

test("cwd is created and absolute", async () => {
	const dir = join(tmp, "new", "deep");
	const { env } = await connect(dir);
	assert.ok(existsSync(dir));
	assert.equal(env.cwd, dir);
	await env.writeFile("x.txt", "x", ctx);
	assert.ok(existsSync(join(dir, "x.txt")));
});

test("two envs, one server", async () => {
	const a = await connect(join(tmp, "a"));
	const b = await connect(join(tmp, "b"));
	await a.env.writeFile("only-a.txt", "1", ctx);
	assert.ok(existsSync(join(tmp, "a", "only-a.txt")));
	assert.ok(!existsSync(join(tmp, "b", "only-a.txt")));
	assert.deepEqual((await b.env.exists("only-a.txt", ctx)), { ok: true, value: false });
});
