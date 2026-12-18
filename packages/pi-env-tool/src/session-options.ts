import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { createEnvTools } from "./index.ts";

/**
 * Options to spread into `createAgentSession`. `noTools: "builtin"` switches off the local
 * read/write/edit/bash so only the env-backed tools are active.
 * pi-coding-agent 1.10.0 has no `appendSystemPrompt` session option, so the "runs on the remote
 * machine" sentence lives in each tool description (see createEnvTools).
 */
export function envSessionOptions(env: ExecutionEnv) {
	const customTools = createEnvTools(env);
	// `tools` allowlist also keeps extension tools from the user's pi config out of the session.
	return { noTools: "builtin" as const, tools: customTools.map((t) => t.name), customTools };
}
