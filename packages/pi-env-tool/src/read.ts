import {
	DEFAULT_MAX_BYTES,
	DEFAULT_MAX_LINES,
	defineTool,
	formatSize,
	truncateHead,
} from "@earendil-works/pi-coding-agent";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Type } from "typebox";
import { toContext } from "./context.ts";
import { unwrap } from "./errors.ts";
import { resolvePath } from "./paths.ts";

const schema = Type.Object({
	path: Type.String({ description: "Path to the file to read (relative or absolute)" }),
	offset: Type.Optional(Type.Number({ description: "Line number to start reading from (1-indexed)" })),
	limit: Type.Optional(Type.Number({ description: "Maximum number of lines to read" })),
});

const CHUNK = 64 * 1024;
/** Most bytes ever pulled from the env for one read: the output window plus slack for one cut character. */
const READ_CAP = DEFAULT_MAX_BYTES + 4;

export function createReadTool(env: ExecutionEnv) {
	return defineTool({
		name: "read",
		label: "read",
		description: `Read the contents of a text file. Output is truncated to ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB (whichever is hit first). Use offset/limit for large files; continue with offset until complete.`,
		parameters: schema,
		async execute(_id, params, signal) {
			const context = toContext(signal);
			if (params.limit !== undefined && !(params.limit >= 1)) throw new Error("limit must be at least 1");
			const abs = await resolvePath(env, params.path, context);
			const start = params.offset ? Math.max(0, Math.trunc(params.offset) - 1) : 0;
			const window = Math.min(
				params.limit === undefined ? DEFAULT_MAX_LINES : Math.trunc(params.limit),
				DEFAULT_MAX_LINES,
			);
			const reader = unwrap(await env.openBinaryReader(abs, undefined, context));
			try {
				const { size } = unwrap(await reader.info(context));
				// The scan stays on the env's side (nothing but numbers crosses the link) and bounds the read below.
				const scan = unwrap(await reader.scanLines({ startLine: start, endLine: start + window }, context));
				const endsWithNewline = size > 0 && unwrap(await reader.read(size - 1, 1, context))[0] === 0x0a;
				const totalLines = size === 0 ? 0 : scan.newlines + (endsWithNewline ? 0 : 1);
				if (start > 0 && start >= totalLines) {
					throw new Error(`Offset ${params.offset} is beyond end of file (${totalLines} lines total)`);
				}

				const bom = start === 0 && scan.start === 0 && size >= 3 && isBom(unwrap(await reader.read(0, 3, context)));
				const from = bom ? 3 : scan.start;
				const to = Math.min(scan.end, from + READ_CAP);
				const decoder = new TextDecoder("utf-8");
				let raw = "";
				let pulled = 0;
				for (let pos = from; pos < to; ) {
					const bytes = unwrap(await reader.read(pos, Math.min(CHUNK, to - pos), context));
					if (bytes.length === 0) break;
					pos += bytes.length;
					pulled += bytes.length;
					// stream mode: a multibyte character split across chunks (or cut by the cap) is never half-decoded.
					raw += decoder.decode(bytes, { stream: true });
				}
				const cut = from + pulled < scan.end;

				let out: string;
				let shown: number;
				if (scan.firstLineBytes > DEFAULT_MAX_BYTES) {
					const first = (raw.split("\n")[0] ?? "").replace(/\r$/, "");
					out = `${first}\n\n[Line ${start + 1} is ${formatSize(scan.firstLineBytes)}, exceeds the ${formatSize(DEFAULT_MAX_BYTES)} limit; showing its first ${formatSize(pulled)}. Use bash: sed -n '${start + 1}p' ${params.path} | head -c ${DEFAULT_MAX_BYTES} (and tail -c +N to see further).]`;
					shown = 1;
				} else {
					const pieces = raw.split("\n");
					if (cut) pieces.pop(); // the last line was cut by the byte cap; it is shown from the next offset
					else if (endsWithNewline && pieces.at(-1) === "") pieces.pop(); // no phantom line after the final newline
					const t = truncateHead(pieces.map((l) => l.replace(/\r$/, "")).join("\n"));
					shown = t.outputLines;
					out = t.content;
					if (cut || t.truncated || start + shown < totalLines) {
						out += `\n\n[Showing lines ${start + 1}-${start + shown} of ${totalLines}. Use offset=${start + shown + 1} to continue.]`;
					}
				}
				return { content: [{ type: "text" as const, text: out }], details: undefined };
			} finally {
				await reader.close(context);
			}
		},
	});
}

function isBom(b: Uint8Array): boolean {
	return b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
}
