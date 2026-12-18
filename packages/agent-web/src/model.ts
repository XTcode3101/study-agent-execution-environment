import { ModelRuntime } from "@earendil-works/pi-coding-agent";

/** OpenAI-compatible model from .env (AGENT_MODEL_BASE_URL / AGENT_MODEL_ID / AGENT_MODEL_API_KEY). Example only: a real chatbot brings its own model. */
export async function createModelRuntime() {
	const { AGENT_MODEL_BASE_URL: baseUrl, AGENT_MODEL_ID: id, AGENT_MODEL_API_KEY: apiKey } = process.env;
	const missing = Object.entries({ AGENT_MODEL_BASE_URL: baseUrl, AGENT_MODEL_ID: id }).filter(([, v]) => !v).map(([k]) => k);
	if (missing.length > 0 || !baseUrl || !id) throw new Error(`Thiếu biến môi trường: ${missing.join(", ")}`);
	const modelRuntime = await ModelRuntime.create();
	modelRuntime.registerProvider("custom", {
		baseUrl,
		apiKey: apiKey || "unused",
		api: "openai-completions",
		models: [
			{
				id,
				name: id,
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128_000,
				maxTokens: 4_096,
			},
		],
	});
	const model = modelRuntime.getModel("custom", id);
	if (!model) throw new Error(`Không tìm thấy model custom/${id}`);
	return { modelRuntime, model };
}
