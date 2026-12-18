import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/chord/context";

/** Tool abort signal -> the Context every ExecutionEnv call takes. */
export function toContext(signal: AbortSignal | undefined): Context {
	return signal ? withAbortSignal(signal, BACKGROUND_CONTEXT) : BACKGROUND_CONTEXT;
}
