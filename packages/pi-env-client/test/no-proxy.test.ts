import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createEnvServer } from "../../pi-env-server/src/server.ts";

const TOKEN = "cd".repeat(32);
const fixture = fileURLToPath(new URL("./fixtures/connect-once.ts", import.meta.url));

test("connectEnv bỏ qua proxy biến môi trường (NODE_USE_ENV_PROXY)", async () => {
	const tmp = mkdtempSync(join(tmpdir(), "pi-env-noproxy-"));
	const server = createEnvServer({ token: TOKEN });
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	try {
		const env = {
			...process.env,
			URL: url,
			TOKEN,
			CWD: tmp,
			NODE_USE_ENV_PROXY: "1",
			HTTP_PROXY: "http://127.0.0.1:9", // proxy chết: request nào đi qua đây sẽ lỗi
			HTTPS_PROXY: "http://127.0.0.1:9",
			NO_PROXY: "",
			no_proxy: "",
		};
		const { stdout } = await new Promise<{ stdout: string }>((ok, fail) =>
			execFile(process.execPath, [fixture], { env, timeout: 20_000 }, (err, stdout, stderr) =>
				err ? fail(new Error(`${err.message}\n${stderr}`)) : ok({ stdout }),
			),
		);
		assert.match(stdout, /ok/);
	} finally {
		server.closeAllConnections();
		await new Promise<void>((r) => server.close(() => r()));
		rmSync(tmp, { recursive: true, force: true });
	}
});
