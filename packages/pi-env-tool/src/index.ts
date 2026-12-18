import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { createBashTool } from "./bash.ts";
import { createEditTool } from "./edit.ts";
import { createReadTool } from "./read.ts";
import { createWriteTool } from "./write.ts";

const SNIPPETS: Record<string, string> = {
	read: "Read a file from the execution environment (text, with offset/limit)",
	write: "Create or overwrite a file on the execution environment",
	edit: "Edit a file on the execution environment by exact text replacement",
	bash: "Run a bash command on the execution environment",
};

/** read/write/edit/bash bound to `env`. Each tool says it runs on the env's machine, in env.cwd. */
export function createEnvTools(env: ExecutionEnv) {
	const note = `Runs on the execution environment's machine, which may be remote, not on the chatbot host. Working directory: ${env.cwd}. Use that machine's path style.`;
	const guidelines = [
		`Tools run on the execution environment's machine, not necessarily where this chat runs. Its working directory is ${env.cwd}.`,
		"Use paths valid on the execution environment's machine; never use local or Windows paths of the chatbot host.",
	];
	const tools = [createReadTool(env), createWriteTool(env), createEditTool(env), createBashTool(env)];
	return tools.map((tool) => ({
		...tool,
		description: `${tool.description} ${note}`,
		promptSnippet: SNIPPETS[tool.name],
		promptGuidelines: guidelines,
	})) as typeof tools;
}

export { toContext } from "./context.ts";
export { withFileQueue } from "./mutation-queue.ts";
export { resolvePath } from "./paths.ts";
export { envSessionOptions } from "./session-options.ts";
export { createBashTool, createEditTool, createReadTool, createWriteTool };
