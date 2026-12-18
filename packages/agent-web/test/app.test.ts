import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createEnvServer } from "../../pi-env-server/src/server.ts";
import { type ChatSession, createWebServer, normalizeEnvUrl } from "../src/app.ts";

const TOKEN = "ef".repeat(32);

/** Session giả: prompt() phát các sự kiện đã định, rồi chờ `release` nếu có. */
class FakeSession implements ChatSession {
	listeners = new Set<(e: any) => void>();
	disposed = false;
	aborted = false;
	release?: Promise<void>;
	script: any[];
	constructor(script: any[] = []) {
		this.script = script;
	}
	subscribe(l: (e: any) => void) {
		this.listeners.add(l);
		return () => void this.listeners.delete(l);
	}
	async prompt(_text: string) {
		for (const e of this.script) for (const l of this.listeners) l(e);
		await this.release;
	}
	async abort() {
		this.aborted = true;
	}
	dispose() {
		this.disposed = true;
	}
}

let envServer: Server;
let web: Server;
let envUrl: string;
let base: string;
let tmp: string;
let sessions: FakeSession[];
let nextScript: any[];

beforeEach(async () => {
	tmp = mkdtempSync(join(tmpdir(), "agent-web-"));
	writeFileSync(join(tmp, "index.html"), "<!doctype html><title>t</title>");
	envServer = createEnvServer({ token: TOKEN });
	await new Promise<void>((r) => envServer.listen(0, "127.0.0.1", r));
	envUrl = `http://127.0.0.1:${(envServer.address() as AddressInfo).port}`;
	sessions = [];
	nextScript = [];
	web = createWebServer({
		publicDir: tmp,
		createSession: async () => {
			const s = new FakeSession(nextScript);
			sessions.push(s);
			return s;
		},
	});
	await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
	base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
});

afterEach(async () => {
	await post("/api/disconnect", {}).catch(() => {});
	web.closeAllConnections();
	await new Promise<void>((r) => web.close(() => r()));
	envServer.closeAllConnections();
	await new Promise<void>((r) => envServer.close(() => r()));
	rmSync(tmp, { recursive: true, force: true });
});

const post = (path: string, body: unknown) =>
	fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const connect = (token = TOKEN) => post("/api/connect", { url: envUrl, token, cwd: join(tmp, "work") });

/** Đọc hết luồng SSE, trả mảng sự kiện đã parse. */
async function readSse(res: Response) {
	const text = await res.text();
	return text
		.split("\n\n")
		.filter((b) => b.startsWith("data: "))
		.map((b) => JSON.parse(b.slice(6)));
}

test("normalizeEnvUrl", () => {
	assert.equal(normalizeEnvUrl("10.0.0.5"), "http://10.0.0.5:7031");
	assert.equal(normalizeEnvUrl(" h:9000 "), "http://h:9000");
	assert.equal(normalizeEnvUrl("https://x/"), "https://x/");
});

test("GET / trả index.html", async () => {
	const res = await fetch(base + "/");
	assert.equal(res.status, 200);
	assert.match(await res.text(), /<title>t<\/title>/);
});

test("connect đúng token → 200 với cwd tuyệt đối", async () => {
	const res = await connect();
	assert.equal(res.status, 200);
	const body = await res.json();
	assert.equal(body.cwd, join(tmp, "work"));
	assert.equal(sessions.length, 1);
});

test("connect sai token → lỗi chứa 401", async () => {
	const res = await connect("00".repeat(32));
	assert.notEqual(res.status, 200);
	assert.match((await res.json()).error, /401/);
	assert.equal(sessions.length, 0);
});

test("chat khi chưa connect → 400", async () => {
	const res = await post("/api/chat", { text: "hi" });
	assert.equal(res.status, 400);
});

test("chat stream đúng thứ tự sự kiện", async () => {
	nextScript = [
		{ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "xin" } },
		{ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "bỏ qua" } },
		{ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: " chào" } },
		{ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "uname -a" } },
		{ type: "tool_execution_end", toolCallId: "t1", toolName: "bash", isError: false, result: { content: [{ type: "text", text: "Linux" }] } },
	];
	assert.equal((await connect()).status, 200);
	const events = await readSse(await post("/api/chat", { text: "hi" }));
	assert.deepEqual(
		events.map((e) => e.type),
		["text", "text", "tool_start", "tool_end", "done"],
	);
	assert.equal(events[0].delta, "xin");
	assert.deepEqual(events[2], { type: "tool_start", id: "t1", name: "bash", args: { command: "uname -a" } });
	assert.deepEqual(events[3], { type: "tool_end", id: "t1", isError: false, output: "Linux" });
});

test("chat thứ hai khi lượt đầu chưa xong → 409; stop gọi abort", async () => {
	let release!: () => void;
	assert.equal((await connect()).status, 200);
	sessions[0].release = new Promise<void>((r) => (release = r));
	const first = post("/api/chat", { text: "a" });
	await new Promise((r) => setTimeout(r, 50));
	const second = await post("/api/chat", { text: "b" });
	assert.equal(second.status, 409);
	assert.equal((await post("/api/stop", {})).status, 200);
	assert.equal(sessions[0].aborted, true);
	release();
	await (await first).text();
});

test("connect lần hai đóng session cũ", async () => {
	assert.equal((await connect()).status, 200);
	assert.equal((await connect()).status, 200);
	assert.equal(sessions.length, 2);
	assert.equal(sessions[0].disposed, true);
	assert.equal(sessions[1].disposed, false);
});

test("chặn request cross-origin (CSRF / DNS rebinding)", async () => {
	assert.equal((await connect()).status, 200);
	// simple request text/plain: trình duyệt gửi không cần preflight → phải bị từ chối
	const plain = await fetch(base + "/api/chat", { method: "POST", headers: { "content-type": "text/plain" }, body: '{"text":"rm -rf x"}' });
	assert.equal(plain.status, 415);
	const evil = await fetch(base + "/api/chat", {
		method: "POST",
		headers: { "content-type": "application/json", origin: "http://evil.example" },
		body: '{"text":"x"}',
	});
	assert.equal(evil.status, 403);
	const { request } = await import("node:http");
	const port = (web.address() as AddressInfo).port;
	const rebound = await new Promise<number>((ok, fail) => {
		const r = request({ host: "127.0.0.1", port, path: "/api/stop", method: "POST", headers: { host: `evil.example:${port}`, "content-type": "application/json" } }, (res) => {
			res.resume();
			ok(res.statusCode ?? 0);
		});
		r.on("error", fail);
		r.end("{}");
	});
	assert.equal(rebound, 403);
	assert.equal(sessions[0].aborted, false);
	const same = await fetch(base + "/api/stop", { method: "POST", headers: { "content-type": "application/json", origin: base }, body: "{}" });
	assert.equal(same.status, 200);
});
