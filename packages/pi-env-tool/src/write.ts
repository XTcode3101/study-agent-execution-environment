import { defineTool } from "@earendil-works/pi-coding-agent";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { unwrap } from "./errors.ts";
import { Type } from "typebox";
import { toContext } from "./context.ts";
import { withFileQueue } from "./mutation-queue.ts";
import { resolvePath } from "./paths.ts";

const schema = Type.Object({
	path: Type.String({ description: "Path to the file to write (relative or absolute)" }),
	content: Type.String({ description: "Content to write to the file" }),
});

export function createWriteTool(env: ExecutionEnv) {
	return defineTool({
		name: "write",
		label: "write",
		description:
			"Write content to a file. Creates the file if it doesn't exist, overwrites if it does. Automatically creates parent directories.",
		parameters: schema,
		async execute(_id, params, signal) {
			const context = toContext(signal);
			const abs = await resolvePath(env, params.path, context);
			return withFileQueue(`${env.id}\0${abs}`, async () => {
				if (signal?.aborted) throw new Error("Operation aborted");
				const dir = unwrap(await env.joinPath([abs, ".."], context));
				unwrap(await env.createDir(dir, { recursive: true }, context));
				unwrap(await env.writeFile(abs, params.content, context));
				const n = new TextEncoder().encode(params.content).length;
				return {
					content: [{ type: "text" as const, text: `Successfully wrote ${n} bytes to ${params.path}` }],
					details: undefined,
				};
			});
		},
	});
}
