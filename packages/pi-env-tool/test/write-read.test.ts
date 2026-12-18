import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createReadTool } from "../src/read.ts";
import { createWriteTool } from "../src/write.ts";
import { createFakeRemoteEnv } from "./fake-env.ts";

const ctx = {} as never;
const tmp = () => mkdtempSync(join(tmpdir(), "pi-env-tool-"));
const text = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? "").join("");

test("write creates parents", async () => {
	const dir = tmp();
	const tool = createWriteTool(new NodeExecutionEnv({ cwd: dir }));
	await tool.execute("id", { path: "deep/x/y.txt", content: "hello" }, undefined, undefined, ctx);
	assert.equal(readFileSync(join(dir, "deep/x/y.txt"), "utf8"), "hello");
});

test("read numbers and slices", async () => {
	const dir = tmp();
	writeFileSync(join(dir, "f.txt"), Array.from({ length: 10 }, (_, i) => `line${i + 1}`).join("\n"));
	const tool = createReadTool(new NodeExecutionEnv({ cwd: dir }));
	const r = await tool.execute("id", { path: "f.txt", offset: 3, limit: 2 }, undefined, undefined, ctx);
	const t = text(r);
	assert.match(t, /line3\nline4/);
	assert.doesNotMatch(t, /line2|line5\b/);
});

test("read large file truncates", async () => {
	const dir = tmp();
	writeFileSync(join(dir, "big.txt"), Array.from({ length: 5000 }, (_, i) => `line${i + 1}`).join("\n"));
	const tool = createReadTool(new NodeExecutionEnv({ cwd: dir }));
	const r = await tool.execute("id", { path: "big.txt" }, undefined, undefined, ctx);
	assert.match(text(r), /Use offset=/);
});

test("read missing throws not_found", async () => {
	const tool = createReadTool(new NodeExecutionEnv({ cwd: tmp() }));
	await assert.rejects(tool.execute("id", { path: "nope.txt" }, undefined, undefined, ctx), /not_found/);
});

test("paths resolve through env", async () => {
	const dir = tmp();
	const { env, absoluteInputs, written } = createFakeRemoteEnv(dir.replaceAll("\\", "/"));
	const tool = createWriteTool(env);
	await tool.execute("id", { path: "a/b.txt", content: "x" }, undefined, undefined, ctx);
	assert.deepEqual(absoluteInputs, ["a/b.txt"]);
	assert.deepEqual(written, ["/remote/a/b.txt"]);
	for (const w of written) assert.ok(!w.includes("\\") && !w.includes("D:"));
	assert.equal(readFileSync(join(dir, "a/b.txt"), "utf8"), "x");
});

test("abort before write", async () => {
	const dir = tmp();
	const tool = createWriteTool(new NodeExecutionEnv({ cwd: dir }));
	const ac = new AbortController();
	ac.abort();
	await assert.rejects(tool.execute("id", { path: "z.txt", content: "x" }, ac.signal, undefined, ctx));
	assert.equal(existsSync(join(dir, "z.txt")), false);
});

test("read streams lines, never readTextFile", async () => {
	const dir = tmp();
	writeFileSync(join(dir, "huge.txt"), `${Array.from({ length: 50000 }, (_, i) => `line${i + 1}`).join("\r\n")}\r\n`);
	const { env } = createFakeRemoteEnv(dir.replaceAll("\\", "/"));
	let whole = 0;
	const spy = new Proxy(env, {
		get(t, p, r) {
			if (p === "readTextFile") whole++;
			const v = Reflect.get(t, p, r);
			return typeof v === "function" ? v.bind(t) : v;
		},
	});
	const tool = createReadTool(spy);
	const r = await tool.execute("id", { path: "huge.txt", offset: 10, limit: 5 }, undefined, undefined, ctx);
	const t = text(r);
	assert.ok(t.startsWith("line10\nline11\nline12\nline13\nline14"), t);
	assert.doesNotMatch(t, /line15\b|\r/);
	assert.match(t, /Use offset=15 to continue/);
	assert.equal(whole, 0);
	const tail = await tool.execute("id", { path: "huge.txt", offset: 49999 }, undefined, undefined, ctx);
	assert.equal(text(tail), "line49999\nline50000");
	await assert.rejects(tool.execute("id", { path: "huge.txt", offset: 60000 }, undefined, undefined, ctx), /beyond end/);
});

function spyBytes(env: ReturnType<typeof createFakeRemoteEnv>["env"]) {
	const stat = { pulled: 0, whole: 0 };
	const spy = new Proxy(env, {
		get(t, p, r) {
			const v = Reflect.get(t, p, r);
			if (p === "readTextFile") stat.whole++;
			if (p === "openBinaryReader") {
				return async (...a: unknown[]) => {
					const res = await (v as (...x: unknown[]) => Promise<{ ok: boolean; value: any }>).apply(t, a);
					if (!res.ok) return res;
					const rd = res.value;
					return {
						...res,
						value: new Proxy(rd, {
							get(rt, rp) {
								const f = Reflect.get(rt, rp);
								if (rp !== "read") return typeof f === "function" ? f.bind(rt) : f;
								return async (o: number, l: number, c: unknown) => {
									const rr = await f.call(rt, o, l, c);
									if (rr.ok) stat.pulled += rr.value.length;
									return rr;
								};
							},
						}),
					};
				};
			}
			return typeof v === "function" ? v.bind(t) : v;
		},
	});
	return { spy: spy as typeof env, stat };
}

test("read bounds a single huge line", async () => {
	const dir = tmp();
	writeFileSync(join(dir, "one.txt"), "x".repeat(5 * 1024 * 1024));
	const { spy, stat } = spyBytes(createFakeRemoteEnv(dir.replaceAll("\\", "/")).env);
	const t0 = Date.now();
	const r = await createReadTool(spy).execute("id", { path: "one.txt" }, undefined, undefined, ctx);
	const t = text(r);
	assert.ok(Date.now() - t0 < 3000);
	assert.match(t, /Line 1 is .*exceeds/);
	assert.ok(t.length <= 50 * 1024 + 1024, `output ${t.length}`);
	assert.ok(stat.pulled <= 2 * 50 * 1024, `pulled ${stat.pulled}`);
	assert.equal(stat.whole, 0);
});

test("read decodes multibyte split across chunks", async () => {
	const dir = tmp();
	// 'é' is 2 bytes; the 64KB chunk boundary lands inside one of them.
	const line = "é".repeat(40000);
	writeFileSync(join(dir, "m.txt"), `${line}\nnext\n`);
	const { env } = createFakeRemoteEnv(dir.replaceAll("\\", "/"));
	const r = await createReadTool(env).execute("id", { path: "m.txt" }, undefined, undefined, ctx);
	const t = text(r);
	assert.ok(t.startsWith(line.slice(0, 1000)));
	assert.doesNotMatch(t, /\uFFFD/);
	const small = await createReadTool(env).execute("id", { path: "m.txt", offset: 2 }, undefined, undefined, ctx);
	assert.equal(text(small), "next");
});

test("read limit < 1 is rejected", async () => {
	const dir = tmp();
	writeFileSync(join(dir, "f.txt"), "a\nb\n");
	const tool = createReadTool(new NodeExecutionEnv({ cwd: dir }));
	await assert.rejects(tool.execute("id", { path: "f.txt", limit: 0 }, undefined, undefined, ctx), /limit/);
});
