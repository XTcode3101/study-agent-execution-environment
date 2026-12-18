import type { Context } from "@earendil-works/chord/context";
import { type ExecutionEnv, ok } from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";

export type FakeEnv = { env: ExecutionEnv; absoluteInputs: string[]; written: string[] };

/** Wraps a NodeExecutionEnv; absolutePath maps to /remote/<path> and the real path underneath. */
export function createFakeRemoteEnv(root: string): FakeEnv {
	const inner = new NodeExecutionEnv({ cwd: root });
	const absoluteInputs: string[] = [];
	const written: string[] = [];
	const toReal = (p: string) => (p.startsWith("/remote/") ? `${root}/${p.slice("/remote/".length)}` : p);
	const env = new Proxy(inner, {
		get(target, prop, receiver) {
			if (prop === "absolutePath") {
				return async (path: string, _c: Context) => {
					absoluteInputs.push(path);
					return ok(`/remote/${path}`);
				};
			}
			if (prop === "joinPath") {
				return async (parts: string[], _c: Context) => {
					const [first = "", ...rest] = parts;
					const out: string[] = [];
					for (const seg of [...first.split("/"), ...rest.flatMap((r) => r.split("/"))]) {
						if (seg === "..") out.pop();
						else if (seg !== "" && seg !== ".") out.push(seg);
					}
					return ok(`/${out.join("/")}`);
				};
			}
			if (prop === "writeFile") {
				return (path: string, content: string | Uint8Array, c: Context) => {
					written.push(path);
					return target.writeFile(toReal(path), content, c);
				};
			}
			const v = Reflect.get(target, prop, receiver);
			if (typeof v === "function" && ["createDir", "readTextFile", "exists", "openTextLineReader", "readTextLines", "openBinaryReader"].includes(String(prop))) {
				return (p: string, ...rest: unknown[]) => (v as (...a: unknown[]) => unknown).call(target, toReal(p), ...rest);
			}
			return typeof v === "function" ? v.bind(target) : v;
		},
	}) as unknown as ExecutionEnv;
	return { env, absoluteInputs, written };
}
