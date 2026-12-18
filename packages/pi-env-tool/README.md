# pi-env-tool

Bốn tool `read`, `write`, `edit`, `bash` cho `createAgentSession` của `@earendil-works/pi-coding-agent`. Tool không chạm máy trực tiếp: mọi thao tác đi qua một `ExecutionEnv`, nên cùng bộ tool chạy được trên máy local (`NodeExecutionEnv`) hoặc máy remote (`connectEnv` từ `pi-env-client`).

## Tích hợp vào chatbot

```ts
import { createAgentSession, SessionManager } from "@earendil-works/pi-coding-agent";
import { connectEnv } from "pi-env-client";
import { envSessionOptions } from "pi-env-tool";

const { env, close } = await connectEnv({ url, token, cwd }); // cwd = thư mục làm việc trên remote
const { session } = await createAgentSession({
	...envSessionOptions(env), // noTools: "builtin" + tools allowlist + 4 customTools gắn với env
	model,
	modelRuntime,
	sessionManager: SessionManager.inMemory(),
});
try {
	await session.prompt("chạy uname -a rồi tạo note.txt");
} finally {
	session.dispose();
	await close();
}
```

`envSessionOptions` luôn kèm `noTools: "builtin"` để `read`/`bash`... có sẵn (chạy trên máy chatbot) không lọt vào session, và `tools: [...]` để tool từ extension trong cấu hình pi của người dùng cũng không bật theo. Ví dụ chạy được: `packages/agent-web/src/server.ts`.

### cwd, context file và skill là của máy chatbot

`createAgentSession({ cwd })` luôn đưa `<cwd>...</cwd>` vào system prompt, và `cwd` này (mặc định `process.cwd()`) là thư mục **local của máy chatbot**, không phải `env.cwd`. Resource loader mặc định cũng nạp `AGENTS.md` (đi ngược từ cwd lên) và skill local vào prompt. Vì vậy model có thể thấy đường dẫn Windows local và ghi nhầm file vào đó trên remote.

Cách giảm: mỗi tool do `createEnvTools` tạo có `promptSnippet` và `promptGuidelines` nói rõ "tool chạy trên máy của execution environment, thư mục làm việc là `env.cwd`, đừng dùng đường dẫn local của chatbot host", nên các dòng này xuất hiện trong system prompt. Nếu không muốn context file/skill local lọt vào prompt, truyền resource loader:

```ts
const resourceLoader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir(), noContextFiles: true, noSkills: true });
await resourceLoader.reload();
await createAgentSession({ ...envSessionOptions(env), resourceLoader, model, modelRuntime, sessionManager });
```

### Chatbot có tool riêng: phải gộp, không ghi đè

Đừng đặt `customTools` hoặc `tools` của bạn *sau* `...envSessionOptions(env)`. Ghi đè `customTools` làm mất 4 tool env, và allowlist `tools` còn trỏ tới tên không tồn tại, nên session không có tool nào mà không báo lỗi. Ghi đè `tools` thì tool env bị lọc mất. Hãy gộp:

```ts
const opts = envSessionOptions(env);
await createAgentSession({
	...opts,
	customTools: [...opts.customTools, ...myTools],
	tools: [...opts.tools, ...myTools.map((t) => t.name)],
	model, modelRuntime, sessionManager,
});
```

## Vòng đời

- Chatbot tạo connection (`connectEnv`) và chatbot đóng nó (`close()`). Tool và session không đóng connection.
- Một env dùng cho nhiều session được. Đóng `close()` sau khi đã `session.dispose()`.
- `close()` đóng socket, daemon trên remote tự thoát theo.

## Lỗi tool trả về cho model

Tool `throw`, pi-coding-agent biến thành tool result có `isError` để model đọc và tự sửa:

- File: mã lỗi nằm trong message (`not_found`, `is_directory`, `permission_denied`...), do `unwrap` trong `src/errors.ts`.
- `edit`: không khớp `oldText`, `oldText` trùng nhiều chỗ, `edits` rỗng.
- `read`: `Offset N is beyond end of file`, `limit must be at least 1`.
- `bash`: `Command exited with code N` (kèm output), `Command timed out after N seconds`, `Command aborted`, `Invalid timeout...`. Output quá lớn thì model nhận phần đuôi kèm đường dẫn file spill trên remote.
- Bất kỳ tool: `Operation aborted` khi signal bị huỷ.

Exit code khác 0 là kết quả để model đọc, không phải tool hỏng.

## Lưu ý bảo mật

`cwd` chỉ là thư mục bắt đầu, **không phải ranh giới bảo mật**: tool vẫn đọc/ghi được đường dẫn tuyệt đối và `bash` chạy được mọi lệnh với quyền của user chạy `pi-env-server`. Muốn cô lập thì chạy server trong container/VM hoặc sandbox OS.
