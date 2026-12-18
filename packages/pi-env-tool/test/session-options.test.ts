import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, defineTool, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { envSessionOptions } from "../src/index.ts";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "pi-env-tool-")));
const ctx = {} as never;

async function fakeModel() {
	const modelRuntime = await ModelRuntime.create();
	modelRuntime.registerProvider("fake", {
		baseUrl: "http://127.0.0.1:9/",
		apiKey: "unused",
		api: "openai-completions",
		models: [
			{ id: "fake-model", reasoning: false, name: "fake-model", input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 },
		],
	});
	const model = modelRuntime.getModel("fake", "fake-model");
	assert.ok(model);
	return { modelRuntime, model };
}

test("only env tools are active", async () => {
	const env = new NodeExecutionEnv({ cwd: tmp() });
	const { modelRuntime, model } = await fakeModel();
	const { session } = await createAgentSession({
		...envSessionOptions(env),
		cwd: env.cwd,
		model,
		modelRuntime,
		sessionManager: SessionManager.inMemory(),
	});
	try {
		assert.deepEqual([...session.getActiveToolNames()].sort(), ["bash", "edit", "read", "write"]);
	} finally {
		session.dispose();
	}
});

test("tools are bound to the given env", async () => {
	const dir = tmp();
	const env = new NodeExecutionEnv({ cwd: dir });
	const write = envSessionOptions(env).customTools.find((t) => t.name === "write");
	assert.ok(write);
	await write.execute("id", { path: "a.txt", content: "hi" }, undefined, undefined, ctx);
	assert.ok(existsSync(join(dir, "a.txt")));
});

test("noTools builtin and remote cwd mentioned in tool descriptions", () => {
	const env = new NodeExecutionEnv({ cwd: tmp() });
	const opts = envSessionOptions(env);
	assert.equal(opts.noTools, "builtin");
	for (const t of opts.customTools) assert.ok(t.description.includes(env.cwd), t.name);
});

test("merged customTools/tools give env 4 + one extra tool", async () => {
	const env = new NodeExecutionEnv({ cwd: tmp() });
	const { modelRuntime, model } = await fakeModel();
	const extra = defineTool({
		name: "ping",
		label: "ping",
		description: "ping",
		parameters: Type.Object({}),
		async execute() {
			return { content: [{ type: "text", text: "pong" }], details: undefined };
		},
	});
	const opts = envSessionOptions(env);
	const { session } = await createAgentSession({
		...opts,
		customTools: [...opts.customTools, extra],
		tools: [...opts.tools, extra.name],
		cwd: env.cwd,
		model,
		modelRuntime,
		sessionManager: SessionManager.inMemory(),
	});
	try {
		assert.deepEqual([...session.getActiveToolNames()].sort(), ["bash", "edit", "ping", "read", "write"]);
	} finally {
		session.dispose();
	}
});
