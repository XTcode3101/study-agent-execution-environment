import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, defineTool, truncateTail } from "@earendil-works/pi-coding-agent";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Type } from "typebox";
import { toContext } from "./context.ts";

const MAX_TIMEOUT_SECONDS = 2_147_483_647 / 1000;
const BUFFER_CAP_BYTES = 2 * DEFAULT_MAX_BYTES;
const UPDATE_INTERVAL_MS = 100;
const OUTPUT_BYTES_PER_SECOND = 1_000_000;

const schema = Type.Object({
	command: Type.String({ description: "Bash command to execute" }),
	timeout: Type.Optional(Type.Number({ description: "Timeout in seconds (optional, no default timeout)" })),
});

function validateTimeout(timeout: number | undefined): void {
	if (timeout === undefined) return;
	if (!Number.isFinite(timeout) || timeout <= 0) throw new Error("Invalid timeout: must be a finite number of seconds");
	if (timeout > MAX_TIMEOUT_SECONDS) throw new Error(`Invalid timeout: maximum is ${MAX_TIMEOUT_SECONDS} seconds`);
}

/** Keeps only the tail of the output, at most BUFFER_CAP_BYTES of UTF-8, never starting on half a surrogate pair. */
class TailBuffer {
	text = "";
	push(chunk: string, skipped = false): void {
		// After an omission the chunk holds all output that follows it, so the old tail is dead.
		this.text = skipped ? chunk : this.text + chunk;
		if (this.text.length <= BUFFER_CAP_BYTES / 3) return; // cannot exceed the cap yet (<= 3 bytes per UTF-16 unit)
		let cut = Math.max(0, this.text.length - BUFFER_CAP_BYTES);
		let tail = this.text.slice(cut);
		while (Buffer.byteLength(tail) > BUFFER_CAP_BYTES) {
			cut += Math.max(1, Math.ceil((Buffer.byteLength(tail) - BUFFER_CAP_BYTES) / 3));
			tail = this.text.slice(cut);
		}
		const first = tail.charCodeAt(0);
		if (first >= 0xdc00 && first <= 0xdfff) tail = tail.slice(1);
		this.text = tail;
	}
}

export function createBashTool(env: ExecutionEnv) {
	return defineTool({
		name: "bash",
		label: "bash",
		description: `Execute a bash command in the current working directory. Returns combined stdout and stderr. Output is truncated to last ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB (whichever is hit first). If truncated, full output is saved to a temp file. Optionally provide a timeout in seconds.`,
		parameters: schema,
		async execute(_id, params, signal, onUpdate) {
			validateTimeout(params.timeout);
			const context = toContext(signal);
			const buf = new TailBuffer();
			let lastUpdate = 0;
			const result = await env.exec(
				params.command,
				{
					cwd: env.cwd,
					...(params.timeout === undefined ? {} : { timeout: params.timeout }),
					window: { maxBytes: DEFAULT_MAX_BYTES, maxLines: DEFAULT_MAX_LINES, minIntervalMs: UPDATE_INTERVAL_MS, bytesPerSecond: OUTPUT_BYTES_PER_SECOND },
					onOutput: (chunk, _ctx, info) => {
						buf.push(chunk, info.skipped !== undefined);
						const now = Date.now();
						if (onUpdate && now - lastUpdate >= UPDATE_INTERVAL_MS) {
							lastUpdate = now;
							onUpdate({ content: [{ type: "text", text: truncateTail(buf.text).content }], details: undefined });
						}
					},
					spill: { afterBytes: DEFAULT_MAX_BYTES, afterLines: DEFAULT_MAX_LINES },
				},
				context,
			);
			const spillPath = result.ok ? result.value.spillPath : result.error.spillPath;
			let output = truncateTail(buf.text).content;
			if (spillPath !== undefined) output += `\n\nFull output: ${spillPath}`;
			if (!result.ok) {
				const code = result.error.code;
				if (code === "aborted") throw new Error(output ? `${output}\n\nCommand aborted` : "Command aborted");
				if (code === "timeout") {
					const msg = `Command timed out after ${params.timeout} seconds`;
					throw new Error(output ? `${output}\n\n${msg}` : msg);
				}
				throw result.error;
			}
			const exitCode = result.value.exitCode;
			if (exitCode !== 0) throw new Error(`${output ? output.replace(/\n$/, "") : "(no output)"}\n\nCommand exited with code ${exitCode}`);
			return { content: [{ type: "text" as const, text: output || "(no output)" }], details: undefined };
		},
	});
}
