import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { createEnvTools, envSessionOptions } from "../src/index.ts";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "pi-env-tool-")));

test("every tool has promptSnippet and promptGuidelines naming env.cwd", () => {
	const env = new NodeExecutionEnv({ cwd: tmp() });
	const tools = createEnvTools(env);
	assert.equal(tools.length, 4);
	for (const t of tools) {
		assert.ok(t.promptSnippet && !t.promptSnippet.includes("\n"), `${t.name} snippet`);
		assert.ok(t.promptGuidelines?.length, `${t.name} guidelines`);
		assert.ok(t.promptGuidelines.some((g) => g.includes(env.cwd)), `${t.name} guidelines mention cwd`);
	}
});

test("session system prompt contains env.cwd", async () => {
	const env = new NodeExecutionEnv({ cwd: tmp() });
	const modelRuntime = await ModelRuntime.create();
	modelRuntime.registerProvider("fake", {
		baseUrl: "http://127.0.0.1:9/",
		apiKey: "unused",
		api: "openai-completions",
		models: [{ id: "m", reasoning: false, name: "m", input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }],
	});
	const model = modelRuntime.getModel("fake", "m");
	assert.ok(model);
	const { session } = await createAgentSession({
		...envSessionOptions(env),
		cwd: tmp(), // a different "local" cwd, as in a real chatbot
		model,
		modelRuntime,
		sessionManager: SessionManager.inMemory(),
	});
	try {
		assert.ok(session.systemPrompt.includes(env.cwd), session.systemPrompt);
	} finally {
		session.dispose();
	}
});
