import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createEditTool } from "../src/edit.ts";

const ctx = {} as never;
const setup = (content: string) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-env-edit-"));
	writeFileSync(join(dir, "f.txt"), content);
	return { dir, tool: createEditTool(new NodeExecutionEnv({ cwd: dir })), file: join(dir, "f.txt") };
};
const run = (tool: ReturnType<typeof createEditTool>, edits: { oldText: string; newText: string }[]) =>
	tool.execute("id", { path: "f.txt", edits }, undefined, undefined, ctx);

test("replaces unique text", async () => {
	const { tool, file } = setup("a\nb\nc");
	const r = await run(tool, [{ oldText: "b", newText: "B" }]);
	assert.equal(readFileSync(file, "utf8"), "a\nB\nc");
	assert.ok(typeof r.details?.diff === "string" && r.details.diff.length > 0);
});

test("keeps CRLF", async () => {
	const { tool, file } = setup("a\r\nb\r\nc\r\n");
	await run(tool, [{ oldText: "b", newText: "B" }]);
	assert.equal(readFileSync(file, "utf8"), "a\r\nB\r\nc\r\n");
});

test("rejects non-unique oldText", async () => {
	const { tool, file } = setup("x x");
	await assert.rejects(run(tool, [{ oldText: "x", newText: "y" }]));
	assert.equal(readFileSync(file, "utf8"), "x x");
});

test("rejects missing oldText", async () => {
	const { tool, file } = setup("abc");
	await assert.rejects(run(tool, [{ oldText: "zzz", newText: "y" }]), /Could not find/);
	assert.equal(readFileSync(file, "utf8"), "abc");
});

test("two concurrent edits on one file both land", async () => {
	const { tool, file } = setup("one\ntwo\nthree\n");
	await Promise.all([run(tool, [{ oldText: "one", newText: "1" }]), run(tool, [{ oldText: "three", newText: "3" }])]);
	assert.equal(readFileSync(file, "utf8"), "1\ntwo\n3\n");
});

const viaPrepare = async (raw: unknown) => {
	const { tool, file } = setup("a\nb\nc");
	const args = tool.prepareArguments!(raw);
	await tool.execute("id", args, undefined, undefined, ctx);
	return readFileSync(file, "utf8");
};

test("prepareArguments: edits as JSON string", async () => {
	assert.equal(await viaPrepare({ path: "f.txt", edits: JSON.stringify([{ oldText: "b", newText: "B" }]) }), "a\nB\nc");
});

test("prepareArguments: edits as single object", async () => {
	assert.equal(await viaPrepare({ path: "f.txt", edits: { oldText: "b", newText: "B" } }), "a\nB\nc");
});

test("prepareArguments: top-level oldText/newText", async () => {
	assert.equal(await viaPrepare({ path: "f.txt", oldText: "b", newText: "B" }), "a\nB\nc");
});
