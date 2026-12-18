// Entry thật của agent-web: model từ .env (AGENT_MODEL_*), session pi-coding-agent với 4 tool chạy trên env remote.
import { fileURLToPath } from "node:url";
import { createAgentSession, DefaultResourceLoader, getAgentDir, SessionManager } from "@earendil-works/pi-coding-agent";
import { envSessionOptions } from "pi-env-tool";
import { createModelRuntime } from "./model.ts";
import { createWebServer } from "./app.ts";

const port = Number(process.env.AGENT_WEB_PORT || 5031);
const { modelRuntime, model } = await createModelRuntime();
const publicDir = fileURLToPath(new URL("../public", import.meta.url));

const server = createWebServer({
	publicDir,
	createSession: async (env) => {
		// AGENTS.md và skills của máy này không thuộc env remote: tắt khỏi prompt.
		const resourceLoader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir(), noContextFiles: true, noSkills: true });
		await resourceLoader.reload();
		const { session } = await createAgentSession({
			cwd: process.cwd(),
			resourceLoader,
			model,
			modelRuntime,
			sessionManager: SessionManager.inMemory(),
			...envSessionOptions(env),
		});
		return session;
	},
});

server.listen(port, "127.0.0.1", () => console.log(`agent-web: http://127.0.0.1:${port}  (model ${model.id})`));
