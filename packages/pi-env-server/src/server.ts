import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { localDaemon } from "@earendil-works/pi-env";

export interface EnvServerOptions {
	token: string;
	daemonPath?: string;
}

// Server phát "daemon-exit" (pid) khi daemon con thoát, và "daemon-start" (ip, pid) khi bắt tay xong.
export function createEnvServer(options: EnvServerOptions): Server {
	const expected = Buffer.from(options.token);
	const valid = (given: string) => {
		const g = Buffer.from(given);
		return g.length === expected.length && timingSafeEqual(g, expected);
	};

	// Request thường (không Upgrade) → 426.
	const server = createServer((_req, res) => res.writeHead(426, { Upgrade: "pi-env" }).end("Cần Upgrade: pi-env\n"));

	server.on("upgrade", (req, socket, head) => {
		socket.on("error", () => {});
		const given = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
		const sessionToken = String(req.headers["x-pi-env-token"] ?? "");
		if (req.headers.upgrade !== "pi-env" || !valid(given) || !/^[0-9a-f]{8,128}$/.test(sessionToken))
			return void socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");

		socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: pi-env\r\n\r\n");
		const daemon = spawn(options.daemonPath ?? localDaemon(), ["serve", "--token", sessionToken], {
			stdio: ["pipe", "pipe", "inherit"], // daemon diagnostics go to the server log; an undrained stderr pipe would block it
		});
		server.emit("daemon-start", req.socket.remoteAddress, daemon.pid);
		daemon.stdin.write(head);
		socket.pipe(daemon.stdin);
		daemon.stdout.pipe(socket);
		daemon.stdin.on("error", () => {});
		daemon.on("error", () => socket.end());
		socket.on("close", () => daemon.stdin.end());
		daemon.on("exit", () => {
			socket.end();
			server.emit("daemon-exit", daemon.pid);
		});
	});

	return server;
}
