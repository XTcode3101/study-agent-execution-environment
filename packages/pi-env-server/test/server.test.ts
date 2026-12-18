import assert from "node:assert/strict";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createEnvServer } from "../src/server.ts";

const TOKEN = "cd".repeat(32);
let server: Server;
let port: number;

before(async () => {
	server = createEnvServer({ token: TOKEN });
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	port = (server.address() as AddressInfo).port;
});
after(() => {
	server.closeAllConnections();
	server.close();
});

type Outcome = { kind: "upgrade"; status: number; socket: import("node:net").Socket } | { kind: "response"; status: number };

function upgrade(headers: Record<string, string>): Promise<Outcome> {
	return new Promise((resolve, reject) => {
		const req = request({ port, host: "127.0.0.1", headers: { Connection: "Upgrade", Upgrade: "pi-env", ...headers } });
		req.on("upgrade", (res, socket) => resolve({ kind: "upgrade", status: res.statusCode ?? 0, socket }));
		req.on("response", (res) => {
			res.resume();
			resolve({ kind: "response", status: res.statusCode ?? 0 });
		});
		req.on("error", reject);
		req.end();
	});
}

test("plain request gets 426", async () => {
	const status = await new Promise<number>((resolve, reject) => {
		const req = request({ port, host: "127.0.0.1" }, (res) => {
			res.resume();
			resolve(res.statusCode ?? 0);
		});
		req.on("error", reject);
		req.end();
	});
	assert.equal(status, 426);
});

test("wrong bearer gets 401", async () => {
	const out = await upgrade({ Authorization: `Bearer ${"00".repeat(32)}`, "X-Pi-Env-Token": "ab".repeat(8) });
	assert.equal(out.kind, "response");
	assert.equal(out.status, 401);
});

test("missing session token gets 401", async () => {
	const out = await upgrade({ Authorization: `Bearer ${TOKEN}` });
	assert.equal(out.kind, "response");
	assert.equal(out.status, 401);
});

test("right bearer upgrades", async () => {
	const exited = new Promise<number | undefined>((resolve) => server.once("daemon-exit", resolve));
	const out = await upgrade({ Authorization: `Bearer ${TOKEN}`, "X-Pi-Env-Token": "ab".repeat(8) });
	assert.equal(out.kind, "upgrade");
	assert.equal(out.status, 101);
	if (out.kind !== "upgrade") return;
	out.socket.destroy();
	const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 5000).unref());
	assert.notEqual(await Promise.race([exited, timeout]), "timeout");
});
