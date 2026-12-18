import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { getOrThrow, type ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Connection, RemoteExecutionEnv } from "@earendil-works/pi-env";
import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";

export interface ConnectEnvOptions {
	url: string;
	token: string;
	cwd: string;
}

export interface ConnectedEnv {
	env: ExecutionEnv;
	connection: Connection;
	close(): Promise<void>;
}

// Dây HTTP: một request `Upgrade: pi-env`, server trả 101, từ đó socket là dây bytes hai chiều.
function httpTransport(target: URL, token: string): ConstructorParameters<typeof Connection>[0] {
	return {
		transport: (sessionToken, events, signal) =>
			new Promise((ok, fail) => {
				const https = target.protocol === "https:";
				// Agent riêng: không nhận proxy từ biến môi trường (NODE_USE_ENV_PROXY). Proxy HTTP bỏ header Upgrade → 426.
				const req = (https ? httpsRequest : httpRequest)(target, {
					agent: https ? new HttpsAgent() : new HttpAgent(),
					signal,
					headers: {
						Connection: "Upgrade",
						Upgrade: "pi-env",
						Authorization: `Bearer ${token}`,
						"X-Pi-Env-Token": sessionToken,
					},
				});
				req.on("upgrade", (_res, socket, head) => {
					if (head.length > 0) events.data(head);
					socket.on("data", (bytes: Buffer) => events.data(bytes));
					socket.once("close", () => events.end("http đóng"));
					socket.on("error", () => {});
					ok({ write: (bytes) => void socket.write(bytes), close: () => void socket.end() });
				});
				req.on("response", (res) => {
					res.resume();
					fail(new Error(`Server trả ${res.statusCode}, không Upgrade`));
				});
				req.on("error", fail);
				req.end();
			}),
	};
}

export async function connectEnv(options: ConnectEnvOptions): Promise<ConnectedEnv> {
	const { url, token, cwd } = options ?? ({} as ConnectEnvOptions);
	for (const [name, value] of Object.entries({ url, token, cwd })) {
		if (typeof value !== "string" || value === "") throw new Error(`connectEnv: thiếu ${name}`);
	}
	const target = new URL(url);
	const connection = new Connection(httpTransport(target, token));
	try {
		const env = new RemoteExecutionEnv({ connection, id: `pi-env-http:${target.host}`, cwd });
		await connection.info(); // bắt tay sớm: sai token / server tắt thì lỗi ở đây
		env.cwd = getOrThrow(await env.absolutePath(cwd, BACKGROUND_CONTEXT));
		getOrThrow(await env.createDir(env.cwd, { recursive: true }, BACKGROUND_CONTEXT));
		return { env, connection, close: () => connection.close() };
	} catch (e) {
		await connection.close().catch(() => {});
		throw e;
	}
}
