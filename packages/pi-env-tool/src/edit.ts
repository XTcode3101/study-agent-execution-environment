import { defineTool } from "@earendil-works/pi-coding-agent";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { type Static, Type } from "typebox";
import { toContext } from "./context.ts";
import {
	applyEditsToNormalizedContent,
	detectLineEnding,
	generateDiffString,
	normalizeToLF,
	restoreLineEndings,
	stripBom,
} from "./edit-diff.ts";
import { unwrap } from "./errors.ts";
import { withFileQueue } from "./mutation-queue.ts";
import { resolvePath } from "./paths.ts";

const schema = Type.Object({
	path: Type.String({ description: "Path to the file to edit (relative or absolute)" }),
	edits: Type.Array(
		Type.Object({
			oldText: Type.String({
				description:
					"Exact text for one targeted replacement. It must be unique in the original file and must not overlap with any other edits[].oldText in the same call.",
			}),
			newText: Type.String({ description: "Replacement text for this targeted edit." }),
		}),
		{
			description:
				"One or more targeted replacements. Each edit is matched against the original file, not incrementally. Do not include overlapping or nested edits; merge nearby changes into one edit.",
		},
	),
});

type EditInput = { oldText: string; newText: string };

function isSingleEdit(v: unknown): v is EditInput {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const e = v as Record<string, unknown>;
	return typeof e.oldText === "string" && typeof e.newText === "string";
}

/** Repair shapes models commonly send: edits as JSON string, edits as one object, top-level oldText/newText. */
function prepareEditArguments(input: unknown): Static<typeof schema> {
	if (!input || typeof input !== "object" || Array.isArray(input)) return input as Static<typeof schema>;
	const args: Record<string, unknown> = { ...input };
	if (typeof args.edits === "string") {
		try {
			const parsed: unknown = JSON.parse(args.edits);
			if (Array.isArray(parsed)) args.edits = parsed;
			else if (isSingleEdit(parsed)) args.edits = [parsed];
		} catch {}
	} else if (isSingleEdit(args.edits)) {
		args.edits = [args.edits];
	}
	if (typeof args.oldText === "string" && typeof args.newText === "string") {
		const edits = Array.isArray(args.edits) ? [...args.edits] : [];
		edits.push({ oldText: args.oldText, newText: args.newText });
		const { oldText: _o, newText: _n, ...rest } = args;
		return { ...rest, edits } as Static<typeof schema>;
	}
	return args as Static<typeof schema>;
}

export function createEditTool(env: ExecutionEnv) {
	return defineTool({
		name: "edit",
		label: "edit",
		description:
			"Edit a single file using exact text replacement. Every edits[].oldText must match a unique, non-overlapping region of the original file. If two changes affect the same block or nearby lines, merge them into one edit.",
		parameters: schema,
		prepareArguments: prepareEditArguments,
		async execute(_id, params, signal) {
			if (!Array.isArray(params.edits) || params.edits.length === 0) throw new Error("edits must contain at least one replacement.");
			const context = toContext(signal);
			const abs = await resolvePath(env, params.path, context);
			return withFileQueue(`${env.id}\0${abs}`, async () => {
				if (signal?.aborted) throw new Error("Operation aborted");
				const raw = unwrap(await env.readTextFile(abs, context));
				const { bom, text } = stripBom(raw);
				const ending = detectLineEnding(text);
				const { baseContent, newContent } = applyEditsToNormalizedContent(
					normalizeToLF(text),
					params.edits,
					params.path,
				);
				if (signal?.aborted) throw new Error("Operation aborted");
				unwrap(await env.writeFile(abs, bom + restoreLineEndings(newContent, ending), context));
				const { diff, firstChangedLine } = generateDiffString(baseContent, newContent);
				return {
					content: [
						{ type: "text" as const, text: `Successfully replaced ${params.edits.length} block(s) in ${params.path}.` },
					],
					details: { diff, firstChangedLine },
				};
			});
		},
	});
}
