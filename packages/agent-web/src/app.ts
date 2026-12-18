import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { type ConnectedEnv, connectEnv } from "pi-env-client";

/** Phần của AgentSession mà web dùng. Test tiêm session giả, server.ts tiêm session thật. */
export interface ChatSession {
	subscribe(listener: (event: { type: string; [k: string]: any }) => void): () => void;
	prompt(text: string): Promise<void>;
	abort(): Promise<void>;
	dispose(): void;
}
export type SessionFactory = (env: ExecutionEnv) => Promise<ChatSession>;

const DEFAULT_ENV_PORT = 7031;
const MAX_BODY = 1024 * 1024;
const MAX_TOOL_OUTPUT = 4000;

/** "10.0.0.5" → "http://10.0.0.5:7031"; "h:9000" → "http://h:9000"; URL có scheme giữ nguyên. */
export function normalizeEnvUrl(input: string): string {
	const s = input.trim();
	if (/^https?:\/\//i.test(s)) return s;
	return /:\d+$/.test(s) ? `http://${s}` : `http://${s}:${DEFAULT_ENV_PORT}`;
}

/** Sự kiện session → sự kiện SSE gửi cho trình duyệt. Trả undefined cho sự kiện không hiển thị. */
function toClientEvent(e: { type: string; [k: string]: any }): object | undefined {
	if (e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta")
		return { type: "text", delta: e.assistantMessageEvent.delta };
	if (e.type === "tool_execution_start") return { type: "tool_start", id: e.toolCallId, name: e.toolName, args: e.args };
	if (e.type === "tool_execution_end") {
		const content: Array<{ type: string; text?: string }> = e.result?.content ?? [];
		const text = content
			.filter((c) => c.type === "text")
			.map((c) => c.text ?? "")
			.join("\n");
		const output = text.length > MAX_TOOL_OUTPUT ? `${text.slice(0, MAX_TOOL_OUTPUT)}\n…(đã cắt)` : text;
		return { type: "tool_end", id: e.toolCallId, isError: Boolean(e.isError), output };
	}
	return undefined;
}

async function readJson(req: IncomingMessage): Promise<any> {
	let size = 0;
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY) throw new Error("body quá lớn");
		chunks.push(chunk);
	}
	const raw = Buffer.concat(chunks).toString("utf8");
	return raw ? JSON.parse(raw) : {};
}

function json(res: ServerResponse, status: number, body: unknown) {
	res.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Server web: giữ đúng một env + một session trong bộ nhớ. Không lưu lịch sử. */
export function createWebServer(options: { createSession: SessionFactory; publicDir: string }): Server {
	let connected: ConnectedEnv | undefined;
	let session: ChatSession | undefined;
	let busy = false;

	async function disconnect() {
		const s = session;
		const c = connected;
		session = undefined;
		connected = undefined;
		busy = false;
		if (s) {
			await s.abort().catch(() => {});
			s.dispose();
		}
		await c?.close().catch(() => {});
	}

	async function handleConnect(req: IncomingMessage, res: ServerResponse) {
		const { url, token, cwd } = await readJson(req);
		if (![url, token, cwd].every((v) => typeof v === "string" && v.trim() !== ""))
			return json(res, 400, { error: "Cần đủ IP/URL, token và cwd" });
		await disconnect();
		let c: ConnectedEnv | undefined;
		try {
			c = await connectEnv({ url: normalizeEnvUrl(url), token: token.trim(), cwd: cwd.trim() });
			session = await options.createSession(c.env);
			connected = c;
			json(res, 200, { id: c.env.id, cwd: c.env.cwd });
		} catch (e) {
			await c?.close().catch(() => {});
			json(res, 502, { error: errorMessage(e) });
		}
	}

	async function handleChat(req: IncomingMessage, res: ServerResponse) {
		const { text } = await readJson(req);
		if (!session) return json(res, 400, { error: "Chưa kết nối env" });
		if (busy) return json(res, 409, { error: "Agent đang chạy lượt trước" });
		if (typeof text !== "string" || text.trim() === "") return json(res, 400, { error: "Tin nhắn rỗng" });

		const s = session;
		busy = true;
		res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
		const send = (event: object) => {
			if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
		};
		const unsubscribe = s.subscribe((e) => {
			const out = toClientEvent(e);
			if (out) send(out);
		});
		try {
			await s.prompt(text);
			send({ type: "done" });
		} catch (e) {
			send({ type: "error", message: errorMessage(e) });
		} finally {
			unsubscribe();
			if (session === s) busy = false;
			res.end();
		}
	}

	return createServer(async (req, res) => {
		try {
			const path = new URL(req.url ?? "/", "http://x").pathname;
			if (req.method === "GET" && (path === "/" || path === "/index.html")) {
				const html = await readFile(join(options.publicDir, "index.html"));
				return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
			}
			if (req.method === "POST") {
				// Chống trang lạ gọi API localhost: ép preflight (JSON), Host phải là loopback (DNS rebinding), Origin nếu có phải trùng Host.
				const host = req.headers.host ?? "";
				const origin = req.headers.origin;
				if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) || (origin !== undefined && origin !== `http://${host}`))
					return json(res, 403, { error: "Từ chối request khác origin" });
				if (!String(req.headers["content-type"] ?? "").startsWith("application/json"))
					return json(res, 415, { error: "Cần content-type: application/json" });
			}
			if (req.method === "POST" && path === "/api/connect") return await handleConnect(req, res);
			if (req.method === "POST" && path === "/api/disconnect") {
				await disconnect();
				return json(res, 200, {});
			}
			if (req.method === "POST" && path === "/api/chat") return await handleChat(req, res);
			if (req.method === "POST" && path === "/api/stop") {
				await session?.abort().catch(() => {});
				return json(res, 200, {});
			}
			json(res, 404, { error: "Không có route này" });
		} catch (e) {
			if (!res.headersSent) json(res, 400, { error: errorMessage(e) });
			else res.end();
		}
	});
}
