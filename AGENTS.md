# AGENTS.md: agent-env

Thư viện TypeScript (npm workspaces, chạy `.ts` trực tiếp, Node ≥ 22.19) cho chatbot pi-coding-agent bốn tool `read`/`write`/`edit`/`bash` thực thi trên máy remote qua `ExecutionEnv`. README.md dành cho người; file này dành cho agent sửa code.

## 1. Bản đồ dự án

| Package (`packages/`) | Làm gì | Điểm vào chính |
|---|---|---|
| `pi-env-server` | Cổng gác trên remote (:7031): 426 cho request thường, 401 sai token, 101 + spawn daemon `pi-env serve` | `createEnvServer` (`src/server.ts`), `loadOrCreateToken` (`src/token.ts`), CLI `src/cli.ts` |
| `pi-env-client` | Tạo env từ `{url, token, cwd}`: HTTP Upgrade bằng agent HTTP riêng (không qua proxy), bắt tay sớm, chuẩn hoá và tạo cwd | `connectEnv` (`src/index.ts`) |
| `pi-env-tool` | Sản phẩm chính: 4 tool + helper chung. Không phụ thuộc client | `createEnvTools` (`src/index.ts`), `envSessionOptions` (`src/session-options.ts`) |
| `agent-web` | Web chat :5031: giao diện + server chạy agent (SSE, một env + một phiên trong bộ nhớ); `model.ts` dựng model từ `AGENT_MODEL_*` | `createWebServer` (`src/app.ts`), `src/server.ts`, `createModelRuntime` (`src/model.ts`), `public/index.html` |

Phụ thuộc ngoài, ghim `1.10.0`: `@earendil-works/pi-env` (`Connection`, `RemoteExecutionEnv`, daemon), `pi-durable/env` (interface `ExecutionEnv`), `chord/context` (tín hiệu huỷ), `pi-coding-agent` (`createAgentSession`, `defineTool`). `diff` `8.0.4`, `typebox` `1.3.27`.

## 2. Quy tắc phải giữ khi sửa code

1. **Tool chỉ chạm máy qua env.** Trong `pi-env-tool` không import `node:fs`, `node:child_process`; đường dẫn đi qua `env.absolutePath`. Xem detail §2 "Tool chỉ biết env, không biết máy".
2. **Lỗi trả cho model là chữ có mã** (`not_found: ...`), không ném lỗi thô. Exit code ≠ 0 của `bash` là kết quả, không phải tool hỏng; phân biệt `timeout` và `aborted`. Xem detail §5.4 "Lỗi đến tay model".
3. **Mọi dữ liệu có trần** (`read` theo trang + trần byte, `bash` giữ đuôi output + spill file). Không thêm đường nào kéo nguyên file/output về. Xem detail §5.5 "Giới hạn dữ liệu".
4. **Ai tạo tài nguyên thì người đó đóng.** Tool không mở/đóng kết nối; mọi đường lỗi đi qua `finally`/`close()`. Xem detail §5.8 "Dọn tài nguyên".
5. **Kiểm đầu vào trước khi chạm mạng** (thiếu url/token/cwd, timeout sai, `limit < 1`).
6. **`envSessionOptions` luôn kèm `noTools: "builtin"` + allowlist `tools`.** Chatbot có tool riêng phải gộp danh sách, không ghi đè. Xem detail §4.3 "Cắm bộ tool vào chatbot".
7. **Web chat: mọi POST qua lớp chặn Host/Origin/`content-type: application/json`.** Route mới phải nằm sau lớp này; mọi `fetch` trong `index.html` phải gửi `content-type: application/json`. Xem detail §5.9 "Trang web lạ gọi API của web chat".
8. **Không bao giờ log token**, không đưa token vào URL. Session token chỉ đi vào argv daemon sau khi qua regex hex. Xem detail §5.2 "Hai mã khác nhau trên cùng một kết nối".

Quy ước code: chỉ cú pháp TypeScript xoá được (không `enum`, `namespace`, parameter properties); import nội bộ ghi đuôi `.ts`.

## 3. Lệnh

```bash
npm install                              # gốc agent-env
npm test                                 # node --test packages/*/test/*.test.ts (58 test, không cần remote, cần bash)
npm run typecheck                        # tsc --noEmit -p .
npx pi-env-server [--rotate-token]       # trên remote
npm run web -w agent-web                 # http://127.0.0.1:5031
```

Biến cấu hình: `pi-env-server/src/cli.ts` đọc `PI_ENV_PORT`, `PI_ENV_BIND`, `PI_ENV_HOME`. `agent-web/src/model.ts` bắt buộc `AGENT_MODEL_BASE_URL`, `AGENT_MODEL_ID`, tuỳ chọn `AGENT_MODEL_API_KEY`. `agent-web/src/server.ts` đọc `AGENT_WEB_PORT` (mặc định 5031). Địa chỉ, token, cwd của remote do người dùng nhập trên giao diện, không nằm trong `.env`. Thư viện client không tự đọc biến môi trường. **Không đọc, không commit `.env`**; tên biến lấy từ `.env.example`.

## 4. Luồng chính

- **Kết nối:** `connectEnv` → Upgrade + `Authorization: Bearer` + `X-Pi-Env-Token` → `createEnvServer` kiểm → spawn daemon → `connection.info()` → `env.absolutePath(cwd)` + `env.createDir` → `{ env, connection, close }`.
- **Tool:** model → tool → `toContext(signal)` → `env.*` → daemon → kết quả chữ / `unwrap` lỗi có mã. `write`/`edit` qua `withFileQueue` (khoá `env.id` + đường dẫn tuyệt đối, trong một process, không chặn `bash`).
- **Huỷ:** `session.abort()` → signal → context → env → daemon kill cả nhóm process.
- **Web:** `/api/connect` (đóng env + phiên cũ rồi `connectEnv` + `createSession`) → `/api/chat` (SSE `text` / `tool_start` / `tool_end` / `done` / `error`) → `/api/stop` → `session.abort()`.

## 5. Đọc sâu: explain-architecture-detail.md

`docs/explain-architecture-detail.md` dài, đừng đọc cả file. Lấy mục lục ở đầu file hoặc `grep -n '^##' docs/explain-architecture-detail.md`, rồi Read đúng mục bằng `offset`/`limit`.

| Cần làm | Đọc mục nào |
|---|---|
| Hiểu mục đích và yêu cầu gốc | §0 "Yêu cầu và phạm vi", §1 "Hệ thống làm gì" |
| Hiểu vì sao code có hình dạng này | §2 "Tư duy thiết kế" |
| Sửa cổng gác, token, xác thực | §3.1 "Cổng gác trên remote", §4.1 "Bật cổng gác và lấy mã", §5.1 "Ai được đi qua cổng gác" |
| Sửa bộ kết nối, lỗi `401`/`426`, proxy | §4.2 "Chatbot kết nối tới remote" |
| Sửa `read` | §4.4 "Model đọc file", §5.5 "Giới hạn dữ liệu" |
| Sửa `write`/`edit`, ghi song song | §4.5 "Model ghi hoặc sửa file", §5.3 "Hai lần ghi cùng một file cùng lúc" |
| Sửa `bash`, timeout, huỷ | §4.6 "Model chạy lệnh", §4.7 "Huỷ một lượt đang chạy" |
| Cắm tool vào chatbot, prompt về cwd | §4.3 "Cắm bộ tool vào chatbot", §5.7 "Model nghĩ mình đang ở máy nào" |
| Sửa web chat | §3.4 "Web chat", §4.8 "Chat trên trang web", §5.9 "Trang web lạ gọi API của web chat", §5.10 "Một env, một lượt chat tại một thời điểm" |
| Triển khai, chạy thật | §4.9 "Luồng vận hành" + mục "Cài đặt và chạy" của README.md |
| Tìm file nào làm gì, test nào có | §7 "Nhiệm vụ các file và folder" |

Thứ tự đọc cho một thay đổi: §7 (file nào) → mở code → mục luồng §4.x (các nhánh lỗi) → §5.x (quy tắc liên quan) → §6 "Chỗ code khác yêu cầu và điểm bất thường" (lỗi đã biết, để không "sửa" nhầm hành vi có chủ đích).

Quy ước đường dẫn trong bản chi tiết: `server/` = `packages/pi-env-server/src/`, `client/` = `packages/pi-env-client/src/`, `tool/` = `packages/pi-env-tool/src/`, `web/` = `packages/agent-web/`. Các `file:line` trong đó có thể đã lệch: mở code xác nhận trước khi dựa vào.

## 6. Sau khi sửa code

- Chạy `npm test` và `npm run typecheck`. Test mới đặt ở `packages/<pkg>/test/*.test.ts` (`node:test`).
- Hành vi đổi: cập nhật mục tương ứng trong `docs/explain-architecture-detail.md` (hoặc chạy lại `xt-explain-architecture`), rồi chạy lại `xt-readme-agents`.
