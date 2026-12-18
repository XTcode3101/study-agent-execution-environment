# agent-env: kiến trúc chi tiết

- Bản tổng quan: [explain-architecture-overview.md](explain-architecture-overview.md)
- Folder đã đọc: `agent-env/`. Bản này đã gồm giao diện web chat và kết nối không qua proxy.
- Viết ngày 2026-12-18, theo code hiện tại.
- Quy ước đường dẫn: `server/` là `packages/pi-env-server/src/`, `client/` là `packages/pi-env-client/src/`, `tool/` là `packages/pi-env-tool/src/`, `web/` là `packages/agent-web/`.

**Mục lục**
0. [Yêu cầu và phạm vi](#0-yêu-cầu-và-phạm-vi)
1. [Hệ thống làm gì](#1-hệ-thống-làm-gì)
2. [Tư duy thiết kế](#2-tư-duy-thiết-kế)
3. [Các module chính](#3-các-module-chính)
4. [Các luồng nghiệp vụ chính](#4-các-luồng-nghiệp-vụ-chính)
5. [Các logic chính](#5-các-logic-chính)
6. [Chỗ code khác yêu cầu và điểm bất thường](#6-chỗ-code-khác-yêu-cầu-và-điểm-bất-thường)
7. [Nhiệm vụ các file và folder](#7-nhiệm-vụ-các-file-và-folder)

---

## 0. Yêu cầu và phạm vi

Dự án nhắm tới các mục tiêu sau.

- **Cổng gác trên remote** (`pi-env-server`): nghe cổng 7031 và cấp một env-token.
- **Bộ kết nối** (`pi-env-client`): tạo `RemoteExecutionEnv` từ **url + token + cwd**. Cả ba bắt buộc, không có giá trị mặc định.
- **Bộ coding tool** (`pi-env-tool`): viết mới `read` / `write` / `edit` / `bash` cho pi-coding-agent, gọi thẳng `ExecutionEnv` như pi-durable. Tool luôn phải được truyền env.
- **Giao diện web** (`agent-web`): trang chat đơn giản kiểu ChatGPT trên localhost, chọn env bằng IP + token + cwd, không lưu lịch sử. Cổng 5031.
- **Mục đích:** dùng thật hằng ngày, không chỉ là bản demo.
- **Ngoài phạm vi:** TLS trong cổng gác, nhiều người dùng, nhiều token, thu hồi token theo phiên.

## 1. Hệ thống làm gì

agent-env là một bộ thư viện. Nó cho phép chatbot dựng bằng pi-coding-agent đọc, ghi, sửa file và chạy lệnh trên **một máy khác**.

Chatbot giữ nguyên model, phiên chat và giao diện của nó. Nó chỉ nhận thêm bốn tool. Phía sau bốn tool là một "môi trường chạy" (env). Có thể hình dung env như một chiếc điều khiển từ xa: tool bấm "ghi file", việc ghi xảy ra ở máy bên kia.

Ngoài chatbot của bạn, dự án có sẵn một **trang web chat** chạy trên localhost. Nó vừa là cách dùng thử nhanh, vừa là mẫu tích hợp.

Trên máy bên kia có hai thứ:
- **Cổng gác** của dự án này: kiểm tra mã truy cập.
- **Daemon pi-env**: một chương trình nhỏ chạy nền, có sẵn trong thư viện pi, làm các thao tác thật.

```mermaid
flowchart LR
    subgraph Host["Máy chạy agent"]
        W[Trình duyệt :5031] --> WS[Web chat]
        WS --> T
        C[Chatbot của bạn] --> T[Bộ coding tool]
        T --> E[RemoteExecutionEnv]
        K[Bộ kết nối] -->|tạo| E
    end
    C <--> M[Model AI qua API]
    subgraph Remote["Máy remote (Linux)"]
        G[Cổng gác :7031] --> D[Daemon pi-env serve]
        D --> FS[(File + shell)]
    end
    E -- "HTTP Upgrade + Bearer env-token, rồi dây bytes hai chiều" --> G
```

**Thư viện ngoài và vai trò** (bản 1.10.0):

| Thư viện | Vai trò |
|---|---|
| `@earendil-works/pi-env` | `Connection` (giao thức với daemon), `RemoteExecutionEnv`, file chạy daemon |
| `pi-durable/env` | Định nghĩa interface `ExecutionEnv`. Có `NodeExecutionEnv` cho test local |
| `chord/context` | Mang tín hiệu huỷ xuống env |
| `pi-coding-agent` | `createAgentSession`, `defineTool`, các hàm cắt output |

## 2. Tư duy thiết kế

### Tool chỉ biết env, không biết máy

Không file nào trong bộ tool import `node:fs`, `node:path` hay `node:child_process`. Mọi việc đi qua env:
- đường dẫn qua `env.absolutePath` (`tool/paths.ts:8`);
- ghi file qua `env.writeFile` (`tool/write.ts:28`);
- chạy lệnh qua `env.exec` (`tool/bash.ts:52`).

**Lý do:** cùng một bộ tool dùng được cho env local, env remote, hay microVM sau này. Đường dẫn tương đối được resolve theo quy tắc của máy chạy env (POSIX trên Linux), nên không lọt đường dẫn `D:\` sang remote.

**Cái giá:** tool chỉ làm được những gì interface `ExecutionEnv` có.

**Khi sửa code:** đừng "tiện tay" dùng `node:path` trong tool. Có test chặn chuyện này bằng một env giả trả đường dẫn kiểu `/remote/...` (`tool/../test/write-read.test.ts:45`).

### Lỗi là chữ có mã, gửi cho model đọc

Env trả kết quả dạng `Result` (thành công hoặc lỗi có mã). Tool đổi lỗi thành exception có **mã nằm trong câu thông báo**, ví dụ `not_found: ...` (`tool/errors.ts:4-12`). pi-coding-agent biến exception thành kết quả lỗi gửi cho model.

Lệnh `bash` thoát với mã khác 0 cũng được ném ra kèm toàn bộ output (`tool/bash.ts:83`). Đây không phải tool hỏng. Đó là thông tin để model tự sửa.

**Khi thêm lỗi mới:** giữ mã trong câu thông báo.

### Bộ nhớ và băng thông luôn có trần

Mọi đường đi của dữ liệu lớn đều bị chặn:
- `read` để daemon tự đếm dòng ngay trên remote, rồi chỉ kéo tối đa khoảng 50 KB (`tool/read.ts:22,43`);
- `bash` chỉ giữ 100 KB đuôi, phần còn lại env ghi ra file tạm (spill) (`tool/bash.ts:7,66`).

**Lý do:** env ở xa, mỗi byte là băng thông thật. File log vài trăm MB không được làm treo một lượt chat.

**Cái giá:** model phải đọc tiếp theo trang (`offset`) hoặc dùng `bash` để xem phần bị cắt.

### Người tạo tài nguyên thì người đó đóng

Bộ tool không mở hay đóng kết nối. Chatbot gọi `connectEnv` thì chatbot giữ hàm `close()`.

Mọi tài nguyên tạm đều được đóng trong `finally`:
- reader đọc file (`tool/read.ts:84-86`);
- phiên chat rồi tới kết nối (`web/src/app.ts:68-79`);
- kết nối hỏng giữa lúc bắt tay (`client/index.ts:66-69`).

**Khi sửa code:** đường lỗi nào cũng phải đi qua chỗ đóng.

### Kiểm đầu vào sớm, trước khi chạm mạng

Thiếu url, token hoặc cwd thì `connectEnv` báo lỗi trước khi gửi request nào (`client/index.ts:55-57`). Timeout sai và `limit < 1` bị từ chối trước khi gọi env (`tool/bash.ts:48`, `tool/read.ts:32`). Session token được kiểm bằng regex trước khi đưa vào dòng lệnh của daemon (`server/server.ts:26`).

**Lý do:** lỗi rõ ràng và rẻ, không tốn một lượt đi qua mạng.

## 3. Các module chính

```mermaid
flowchart LR
    W["Web chat<br/>(agent-web)"]
    W --> K["Bộ kết nối<br/>(pi-env-client)"]
    W --> T["Bộ coding tool<br/>(pi-env-tool)"]
    T -.->|interface ExecutionEnv| PD[pi-durable/env]
    T -->|defineTool, truncate| PCA[pi-coding-agent]
    K -->|Connection, RemoteExecutionEnv| PE[pi-env]
    K -->|HTTP Upgrade| G["Cổng gác<br/>(pi-env-server)"]
    G -->|spawn| DM[daemon pi-env]
```

Bộ coding tool **không phụ thuộc** bộ kết nối. Nó chỉ nhận một `ExecutionEnv` bất kỳ. Web chat là nơi ghép hai thứ lại.

### 3.1 Cổng gác trên remote

- **Lo việc gì:**
  - Mở server HTTP, mặc định cổng 7031.
  - Lần đầu chạy thì tạo env-token và lưu file.
  - Mỗi kết nối đúng token được nối thẳng vào một daemon riêng. Sau bắt tay, cổng gác chỉ là đường ống chuyển bytes.
- **Folder:** `packages/pi-env-server/src/`
- **Làm việc với:** daemon của pi-env (`localDaemon()`). Không gọi package nội bộ nào.
- **Vì sao tách riêng:** chạy trên máy khác, khởi động riêng và giữ bí mật riêng.
- **Điểm vào:**
  - `createEnvServer` (`server/server.ts:12`);
  - `loadOrCreateToken` (`server/token.ts:7`);
  - CLI `pi-env-server` (`server/cli.ts`).

### 3.2 Bộ kết nối

- **Lo việc gì:** từ url, token và cwd, dựng đường truyền HTTP Upgrade (luôn đi thẳng, không qua proxy biến môi trường), tạo `RemoteExecutionEnv`, bắt tay ngay để lộ lỗi sớm, rồi đổi cwd thành đường dẫn tuyệt đối trên remote và tạo thư mục.
- **Folder:** `packages/pi-env-client/src/`
- **Làm việc với:** `Connection` và `RemoteExecutionEnv` của pi-env, phía bên kia là cổng gác.
- **Điểm vào:** `connectEnv` (`client/index.ts:53`).

### 3.3 Bộ coding tool (sản phẩm chính)

- **Lo việc gì:**
  - Bốn tool dạng `ToolDefinition` của pi-coding-agent, mỗi tool là một file.
  - Các phần dùng chung: đổi tín hiệu huỷ thành context, resolve đường dẫn, hàng đợi ghi, đổi lỗi thành câu có mã.
  - Gói cấu hình `envSessionOptions` để trải vào `createAgentSession`.
- **Folder:** `packages/pi-env-tool/src/`
- **Làm việc với:** interface `ExecutionEnv` (pi-durable) và pi-coding-agent. Không biết gì về bộ kết nối.
- **Vì sao tách riêng:** để dùng lại với bất kỳ env nào (local, remote, sandbox).
- **Điểm vào:**
  - `createEnvTools` (`tool/index.ts:15`);
  - `envSessionOptions` (`tool/session-options.ts:10`).

### 3.4 Web chat

- **Lo việc gì:** một server HTTP nhỏ trên `127.0.0.1:5031` và một trang HTML. Trang có ô IP, token, cwd và khung chat. Server giữ **đúng một** env và một phiên chat trong bộ nhớ, đẩy chữ của agent xuống trình duyệt dần dần bằng SSE (Server-Sent Events: server giữ response mở và ghi từng sự kiện).
- **Folder:** `packages/agent-web/` (`src/app.ts`, `src/server.ts`, `public/index.html`).
- **Làm việc với:** bộ kết nối (`connectEnv`), bộ coding tool (`envSessionOptions`), pi-coding-agent (`createAgentSession`), và `model.ts` (cùng gói) để lấy model từ `.env`.
- **Vì sao tách đôi `app.ts` / `server.ts`:** `app.ts` nhận một hàm tạo phiên chat từ bên ngoài, nên test thay bằng phiên chat giả, không cần model thật. `server.ts` mới là nơi gắn model và pi-coding-agent.
- **Điểm vào:**
  - `npm run web -w agent-web` (chạy `web/src/server.ts`);
  - `createWebServer` (`web/src/app.ts:63`), `normalizeEnvUrl` (`web/src/app.ts:21`).

## 4. Các luồng nghiệp vụ chính

### 4.1 Bật cổng gác và lấy mã

Người vận hành chạy `npx pi-env-server` trên máy remote.

1. CLI đọc cấu hình (`server/cli.ts:7-9`):

   | Biến | Mặc định |
   |---|---|
   | `PI_ENV_PORT` | `7031` |
   | `PI_ENV_BIND` | `0.0.0.0` |
   | `PI_ENV_HOME` | `~/.pi-env-server` |

2. CLI nạp hoặc tạo token (`server/token.ts:7-16`).
   - File `token` đã có và đúng 64 ký tự hex: dùng lại.
   - Chưa có, sai định dạng, hoặc chạy với `--rotate-token`: tạo 32 byte ngẫu nhiên rồi ghi file với quyền `0600`, tức chỉ chủ tài khoản đọc được.
3. Token mới được in ra đúng một lần: `env-token: <token>` (`server/cli.ts:12`).
4. Server nghe cổng và in `pi-env-server nghe <bind>:<port>` (`server/cli.ts:16`). Mỗi kết nối thành công in `<ip> → daemon pid N`.

**Nhánh:**
- **Đổi mã:** server chỉ đọc mã lúc khởi động, nên phải dừng server cũ trước. Sau khi đổi, kết nối dùng mã cũ nhận `401`.
- **Cổng bận:** server sập kèm stack trace, vì không có chỗ bắt lỗi `listen`.

### 4.2 Chatbot kết nối tới remote

```mermaid
sequenceDiagram
    actor Dev as Chatbot
    participant K as Bộ kết nối
    participant G as Cổng gác
    participant D as Daemon
    Dev->>K: connectEnv({url, token, cwd})
    K->>K: kiểm đủ 3 tham số
    K->>G: GET + Upgrade: pi-env, Bearer env-token, X-Pi-Env-Token
    alt token đúng
        G-->>K: 101 Switching Protocols
        G->>D: spawn "serve --token <session>"
        K->>D: hello / info (qua dây bytes)
        K->>D: absolutePath(cwd), createDir
        K-->>Dev: { env, connection, close }
    else sai token
        G-->>K: 401
        K-->>Dev: lỗi "Server trả 401, không Upgrade"
    end
```

**Diễn biến:**

1. **Kiểm đầu vào.** Thiếu url, token hoặc cwd thì ném `connectEnv: thiếu <tên>` ngay. Không request nào được gửi (`client/index.ts:55-57`).
2. **Dựng kết nối.** Bộ kết nối tạo `Connection` với đường truyền HTTP. Request bắt tay dùng agent HTTP riêng, không đi qua proxy HTTP đặt trong biến môi trường, vì proxy sẽ bỏ header `Upgrade`. Env được đặt tên `pi-env-http:<host:port>` (`client/index.ts:58-61`).
3. **Bắt tay sớm.** `connection.info()` gửi request Upgrade (`client/index.ts:62`). Request mang hai mã khác nhau (`client/index.ts:29-34`):

   | Mã | Header | Ai tạo | Dùng để |
   |---|---|---|---|
   | env-token | `Authorization: Bearer` | Cổng gác cấp | Qua cổng gác |
   | session token | `X-Pi-Env-Token` | `Connection` tự sinh mỗi lần nối | Daemon xác thực phiên |

4. **Cổng gác kiểm ba điều kiện** (`server/server.ts:26`): đúng `Upgrade: pi-env`, Bearer khớp, session token là hex 8–128 ký tự.
   - Đạt: trả `101` và spawn daemon `serve --token <session>`. stdout của daemon nối vào socket, stderr đẩy ra log server (`server/server.ts:29-36`).
5. **Chuẩn hoá cwd.** Bộ kết nối hỏi daemon đường dẫn tuyệt đối của cwd (hiểu được cả `~`), gán vào `env.cwd`, rồi tạo thư mục (`client/index.ts:63-64`).

**Nhánh:**

| Tình huống | Chatbot thấy |
|---|---|
| Sai token, hoặc thiếu session token | `Server trả 401, không Upgrade` (`client/index.ts:43-46`) |
| Có proxy HTTP thật nằm giữa làm mất header Upgrade | `Server trả 426, không Upgrade` (`server/server.ts:20`). Proxy đặt qua biến môi trường (`HTTP_PROXY` + `NODE_USE_ENV_PROXY`) **không còn gây lỗi này**: request bắt tay dùng một agent HTTP riêng nên đi thẳng (`client/index.ts:24-27`) |
| Server tắt | `ECONNREFUSED` |
| Khác mạng, firewall chặn | Có thể treo tới hạn bắt tay của pi-env (60 giây) |
| Lỗi sau khi đã nối | Kết nối được đóng trước khi ném lỗi (`client/index.ts:66-69`) |

**Kết quả:** mỗi lần `connectEnv` tạo một socket và một daemon. Gọi `close()` thì socket đóng, stdin daemon đóng, daemon tự thoát (`server/server.ts:39-43`).

Sau khi nối, pi-env tự ping mỗi 5 giây. Im lặng 30 giây thì coi là đứt. Lệnh gọi kế tiếp tự nối lại với một daemon mới.

### 4.3 Cắm bộ tool vào chatbot

Chatbot gọi `createAgentSession({ ...envSessionOptions(env), model, ... })`.

1. `envSessionOptions` tạo bốn tool rồi trả về ba thứ (`tool/session-options.ts:10-13`):
   - `noTools: "builtin"`: tắt `read`/`write`/`edit`/`bash` có sẵn của pi, vốn chạy local.
   - `tools`: danh sách cho phép, chỉ gồm 4 tên. Nhờ vậy tool từ extension trong cấu hình pi của máy cũng bị chặn. pi-coding-agent dùng danh sách này làm bộ lọc (`sdk.js:157` trong node_modules).
   - `customTools`: bốn tool mới.
2. Mỗi tool được gắn thêm ba thứ (`tool/index.ts:15-28`):
   - câu ghi chú vào mô tả: chạy trên máy của env, thư mục làm việc là `env.cwd`;
   - một dòng `promptSnippet` để mục tool trong system prompt không trống;
   - hai dòng `promptGuidelines`, đi vào phần quy tắc của system prompt: dùng đường dẫn của máy env, đừng dùng đường dẫn Windows của máy chatbot.

**Nhánh quan trọng:**
- **Chatbot có tool riêng mà ghi đè `customTools` hoặc `tools`:** tool env mất, hoặc bị lọc mà **không báo lỗi**. README hướng dẫn gộp: `customTools: [...opts.customTools, ...mine]` và `tools: [...opts.tools, ...tên của mine]`. Có test cho trường hợp gộp (`tool/../test/session-options.test.ts:62`).
- **pi luôn đưa `cwd` của phiên chat (máy local) vào system prompt, và 1.10.0 không cho bỏ.** Web chat tắt nạp `AGENTS.md` và skill local bằng `DefaultResourceLoader({ noContextFiles, noSkills })` (`web/src/server.ts:16-17`). Dòng `<cwd>` local vẫn còn, chỉ có `promptGuidelines` dặn model đừng dùng.

### 4.4 Model đọc file

Model gọi `read({ path, offset?, limit? })`. Dòng đánh số từ 1.

1. Kiểm `limit >= 1` (`tool/read.ts:32`). Resolve đường dẫn qua env (`tool/read.ts:33`).
2. Mở reader nhị phân và lấy kích thước file. Gọi `scanLines`: **daemon tự đếm dòng trên remote**, chỉ trả về các con số như vị trí byte đầu/cuối, tổng số newline, độ dài dòng đầu (`tool/read.ts:39-43`).
3. Đọc 1 byte cuối để biết file có kết thúc bằng newline không, rồi tính tổng số dòng (`tool/read.ts:44-45`).
4. Kéo tối đa `50 KB + 4` byte, mỗi lần 64 KB. Giải mã UTF-8 kiểu "stream" để ký tự nhiều byte nằm vắt qua hai khúc không bị vỡ (`tool/read.ts:52-63`).
5. Bỏ BOM ở đầu file, bỏ `\r` cuối dòng, bỏ dòng bị cắt dở ở cuối, rồi cắt thêm theo giới hạn chung 2000 dòng / 50 KB (`tool/read.ts:73-78`).
6. Còn nội dung thì thêm `[Showing lines a-b of T. Use offset=N to continue.]` (`tool/read.ts:79-81`). Reader luôn được đóng (`tool/read.ts:84-86`).

**Nhánh:**

| Tình huống | Model thấy |
|---|---|
| Offset vượt cuối file | `Offset N is beyond end of file (T lines total)` (`tool/read.ts:46-48`) |
| Dòng đầu dài hơn 50 KB | Khoảng 50 KB đầu của dòng, kèm gợi ý `sed -n 'Np' … \| head -c …` qua `bash` (`tool/read.ts:68-71`) |
| File không tồn tại | `not_found: …` |
| Đường dẫn là thư mục | `is_directory: …` |

**Kết quả:** chỉ là văn bản, không thay đổi dữ liệu. Có test với file 50.000 dòng: chỉ đọc đoạn cần, không bao giờ tải cả file. Với một dòng dài 5 MB, lượng kéo qua env không quá 100 KB (`tool/../test/write-read.test.ts:65,122`).

### 4.5 Model ghi hoặc sửa file

**Ghi** (`write`, `tool/write.ts:21-34`):
1. Resolve đường dẫn, rồi xếp hàng theo khoá `env.id + đường dẫn tuyệt đối` (`tool/write.ts:24`).
2. Tới lượt: kiểm đã bị huỷ chưa, lấy thư mục cha qua `env.joinPath([abs, ".."])`, tạo thư mục cha, rồi ghi file (`tool/write.ts:25-28`).
3. Trả `Successfully wrote N bytes to <path>`.

**Sửa** (`edit`, `tool/edit.ts`):
1. **Sửa tham số model gửi sai dạng** (`tool/edit.ts:43-62`). pi-coding-agent chạy bước này trước khi kiểm schema. Ba dạng được sửa:
   - `edits` là chuỗi JSON;
   - `edits` là một object, không phải mảng;
   - `oldText`/`newText` nằm ở ngoài, không trong `edits`.
2. Xếp hàng cùng khoá với `write`. Đọc file, bỏ BOM, ghi nhớ kiểu xuống dòng (CRLF hay LF), đưa về LF rồi áp các thay thế (`tool/edit.ts:76-85`).
3. Kiểm huỷ lần nữa, rồi ghi lại với BOM và kiểu xuống dòng gốc (`tool/edit.ts:86-87`).
4. Trả `Successfully replaced N block(s)`. Diff nằm trong `details`, model không thấy.

**Nhánh của `edit`:**

| Tình huống | Model thấy | File |
|---|---|---|
| `oldText` không có trong file | `Could not find the exact text…` | Giữ nguyên |
| `oldText` xuất hiện nhiều lần | `Found N occurrences… must be unique` | Giữ nguyên |
| Hai edit chồng lên nhau | Báo `overlap` | Giữ nguyên |
| Không có gì thay đổi | `No changes made…` | Giữ nguyên |
| Khác nhau chỉ ở khoảng trắng cuối dòng hoặc dấu nháy Unicode | Vẫn khớp (khớp gần đúng) | Chỉ dòng bị sửa đổi, dòng khác giữ nguyên từng byte |

Các câu thông báo này nằm trong `tool/edit-diff.ts:255-292`.

### 4.6 Model chạy lệnh

Model gọi `bash({ command, timeout? })`. `timeout` tính bằng giây, mặc định không có.

1. Kiểm `timeout`: phải là số hữu hạn, lớn hơn 0 và không quá khoảng 2,1 triệu giây (`tool/bash.ts:16-20`).
2. Gọi `env.exec` (`tool/bash.ts:52-69`) với:
   - `cwd = env.cwd`;
   - `window`: báo cho env biết tool chỉ giữ 50 KB / 2000 dòng cuối, để env remote bỏ bớt output thừa ngay ở nguồn;
   - `spill`: quá 50 KB hoặc 2000 dòng thì env ghi bản đầy đủ ra file tạm.
3. Output chảy vào một bộ đệm đuôi tối đa 100 KB. Mỗi 100 ms, bộ đệm đẩy bản xem trước cho chatbot (`tool/bash.ts:23-39,58-65`).
4. Kết thúc: cắt đuôi theo giới hạn chung. Có file spill thì thêm `Full output: <đường dẫn trên remote>` (`tool/bash.ts:70-72`).

**Nhánh:**

| Tình huống | Model thấy |
|---|---|
| Thoát với mã khác 0 | `<output>\n\nCommand exited with code N` (`tool/bash.ts:83`) |
| Quá thời hạn | `Command timed out after N seconds`, kèm output đã có. Env kill cả cây process (`tool/bash.ts:76-79`) |
| Bị huỷ | `Command aborted`, kèm output đã có (`tool/bash.ts:75`) |
| Lỗi khác (không khởi động được shell…) | Lỗi gốc của env được ném nguyên (`tool/bash.ts:80`) |

Mỗi lệnh `bash` chạy trong một shell mới. `cd` hay biến môi trường không giữ sang lệnh sau.

### 4.7 Huỷ một lượt đang chạy

Chatbot gọi `session.abort()`.

1. pi-coding-agent huỷ `AbortController` của lượt chat. Tín hiệu đi vào `execute(…, signal, …)` của từng tool.
2. Tool đổi tín hiệu thành context qua `toContext(signal)` (`tool/context.ts:4-6`). Mọi lời gọi env đều mang context này.
3. Với `bash`: `RemoteExecutionEnv` gửi lệnh huỷ (`CANCEL`) tới daemon, chờ tối đa 1 giây. Daemon kill cả nhóm process. Theo tài liệu pi-env, phần daemon này mình chưa đọc code.
4. Với `read`: việc quét và đọc dừng giữa chừng.
5. Với `write`/`edit`: tool kiểm "đã huỷ chưa" ngay trước khi ghi.

**Kết quả:** model nhận `Command aborted` hoặc `Operation aborted`. Lệnh trên remote bị kill. Một lần `write` bị huỷ giữa lúc đang ghi có thể để lại file ghi dở, vì env ghi theo khối 512 KiB.

### 4.8 Chat trên trang web

Bạn chạy `npm run web -w agent-web` rồi mở `http://127.0.0.1:5031`.

```mermaid
sequenceDiagram
    actor B as Bạn (trình duyệt)
    participant W as Web chat
    participant K as Bộ kết nối
    participant S as Phiên chat pi
    participant D as Daemon trên remote
    B->>W: Kết nối (IP, token, cwd)
    W->>W: đóng env + phiên cũ nếu có
    W->>K: connectEnv(http://IP:7031, token, cwd)
    K->>D: bắt tay, chuẩn hoá cwd
    W->>S: tạo phiên chat với 4 tool
    W-->>B: "đã nối" + cwd tuyệt đối
    B->>W: gửi tin nhắn
    W->>S: prompt(tin nhắn)
    loop trong lúc agent chạy
        S-->>W: chữ mới / tool bắt đầu / tool xong
        W-->>B: sự kiện SSE
    end
    W-->>B: done
```

**Kết nối:**
1. Ô IP được chuẩn hoá: `10.0.0.5` thành `http://10.0.0.5:7031`, `host:9000` thành `http://host:9000`, URL có `http(s)://` giữ nguyên (`web/src/app.ts:21-25`).
2. Server đóng env và phiên chat cũ trước, rồi mới nối env mới (`web/src/app.ts:85`). Nối hỏng thì trả `502` kèm lỗi gốc, ví dụ `Server trả 401, không Upgrade` (`web/src/app.ts:92-95`).
3. Phiên chat không nạp AGENTS.md và skill của máy local, chỉ bật 4 tool remote (`web/src/server.ts:14-27`).
4. Trang nhớ IP và cwd trong `localStorage` của trình duyệt. Token không được lưu.

**Gửi tin nhắn:**
1. Chưa nối thì trả `400`. Lượt trước chưa xong thì trả `409` (`web/src/app.ts:100-101`).
2. Server mở response dạng SSE và đăng ký nghe sự kiện của phiên chat. Chỉ ba loại được chuyển xuống trình duyệt (`web/src/app.ts:28-41`):

   | Sự kiện của pi | Gửi xuống trình duyệt |
   |---|---|
   | `message_update` có `text_delta` | `text` (phần chữ mới). Phần "suy nghĩ" của model bị bỏ |
   | `tool_execution_start` | `tool_start` (id, tên tool, tham số) |
   | `tool_execution_end` | `tool_end` (lỗi hay không, output cắt ở 4000 ký tự) |

3. Xong lượt thì gửi `done`; lỗi thì gửi `error`. Cuối cùng gỡ đăng ký và đóng response (`web/src/app.ts:114-123`).
4. Trình duyệt đọc luồng bằng `fetch`, vẽ chữ dần, mỗi tool là một thẻ thu gọn bấm mở được.

**Dừng:** nút ■ gọi `/api/stop`, server gọi `session.abort()` (`web/src/app.ts:148-150`). Tín hiệu huỷ đi tiếp như luồng 4.7.

### 4.9 Luồng vận hành

| Việc | Cách làm |
|---|---|
| Cài đặt | `npm install` ở gốc `agent-env` (npm workspaces). Cần Node ≥ 22.19 để chạy `.ts` trực tiếp |
| Kiểm thử | `npm test` chạy 58 test. Test server và client dựng cổng gác thật trên `127.0.0.1` với daemon Windows có sẵn trong pi-env, nên không cần máy remote. `npm run typecheck` để kiểm kiểu |
| Triển khai server | Chép `packages/pi-env-server` (kèm dependency) lên remote, chạy `npx pi-env-server`, mở firewall cổng 7031 |
| Web chat | `npm run web -w agent-web`, mở `http://127.0.0.1:5031`. Đổi cổng bằng `AGENT_WEB_PORT`. Cần `AGENT_MODEL_*` trong `.env` (theo `.env.example`). Không cần đặt `NO_PROXY` |

## 5. Các logic chính

### 5.1 Ai được đi qua cổng gác

| Tình huống | Kết quả |
|---|---|
| Request thường, không có Upgrade | `426`, kèm `Upgrade: pi-env` (`server/server.ts:20`) |
| Upgrade sai, Bearer sai, hoặc session token sai định dạng | `401` ghi thẳng lên socket rồi đóng (`server/server.ts:26-27`) |

Server không tiết lộ điều kiện nào bị sai.

Bearer được so bằng `timingSafeEqual`: thời gian so sánh không phụ thuộc vào việc khớp được bao nhiêu ký tự, nên không đoán dần mã được. Độ dài được kiểm trước để hàm so sánh không ném lỗi (`server/server.ts:13-17`).

**Những gì chưa có:**
- không TLS (đúng thiết kế, chỉ dùng trong LAN);
- không giới hạn số lần thử sai;
- không giới hạn số daemon đồng thời.

### 5.2 Hai mã khác nhau trên cùng một kết nối

- **env-token:** do cổng gác cấp, sống lâu, nằm trong `Authorization`.
- **session token:** do `Connection` sinh cho mỗi lần nối, chỉ để daemon xác thực phiên.

Session token được kiểm bằng regex hex trước khi đưa làm tham số dòng lệnh của daemon, nên không chèn được tham số lạ (`server/server.ts:26,30`). Nó hiện trong danh sách process `ps` trên remote. env-token thì không.

### 5.3 Hai lần ghi cùng một file cùng lúc

pi-coding-agent mặc định chạy các tool call **song song**. Hai lần `edit` vào cùng một file có thể đè nhau.

`withFileQueue` xếp hàng các lần ghi theo khoá `env.id + \0 + đường dẫn tuyệt đối` (`tool/mutation-queue.ts:4-14`):
- lượt sau chờ lượt trước, kể cả khi lượt trước lỗi;
- khoá được xoá khi hết hàng, nên bộ nhớ không phình;
- hai env khác nhau không chặn nhau.

**Giới hạn:**
- chỉ có hiệu lực trong một process;
- chỉ áp dụng cho `write` và `edit`.

`bash`, một chatbot khác, hay người dùng sửa tay đều có thể ghi chen vào giữa lúc `edit` đọc rồi ghi.

### 5.4 Lỗi đến tay model

| Nguồn | Model thấy |
|---|---|
| Lỗi file từ env | Câu có mã ở đầu: `not_found`, `is_directory`, `permission_denied`… (`tool/errors.ts:4-12`) |
| `bash` thoát mã khác 0 | Output + `Command exited with code N` |
| `bash` quá giờ | `Command timed out after N seconds` |
| `bash` bị huỷ | `Command aborted` |
| `edit` thất bại | Câu giải thích từ `edit-diff`, file giữ nguyên |
| Tham số sai | `limit must be at least 1`, `Invalid timeout: …`, `edits must contain at least one replacement.` |

Quá giờ và bị huỷ là hai mã khác nhau của env (`timeout` và `aborted`), nên model biết lệnh chạy lâu hay người dùng dừng.

### 5.5 Giới hạn dữ liệu

| Chỗ | Con số | File |
|---|---|---|
| `read`: số dòng mỗi lần | ≤ 2000 | `tool/read.ts:35-38` |
| `read`: byte kéo qua env | ≤ 50 KB + 4, mỗi khúc 64 KB | `tool/read.ts:20-22` |
| `bash`: bộ đệm đuôi | 100 KB | `tool/bash.ts:7` |
| `bash`: cửa sổ báo cho env | 50 KB / 2000 dòng, nhịp 100 ms, 1 MB/giây | `tool/bash.ts:57` |
| `bash`: ngưỡng ghi ra file tạm | 50 KB / 2000 dòng | `tool/bash.ts:66` |
| `bash`: timeout tối đa | 2.147.483,647 giây | `tool/bash.ts:6` |

Hai con số chung 50 KB và 2000 dòng lấy từ pi-coding-agent (`DEFAULT_MAX_BYTES`, `DEFAULT_MAX_LINES`).

### 5.6 Model gửi tham số sai dạng cho `edit`

Model thường gửi `edits` dưới dạng chuỗi JSON, một object đơn, hoặc để `oldText`/`newText` ở ngoài. `prepareEditArguments` sửa cả ba trên một bản sao, trước khi pi kiểm schema (`tool/edit.ts:43-62`). JSON hỏng thì giữ nguyên và để schema báo lỗi.

**Cái giá:** lỗi JSON bị nuốt im lặng ở bước này.

### 5.7 Model nghĩ mình đang ở máy nào

Có ba nơi nói với model về thư mục làm việc:
- câu ghi chú trong mô tả tool;
- `promptSnippet`;
- `promptGuidelines` có `env.cwd` (`tool/index.ts:16-26`).

Ngược lại, system prompt của pi luôn có `<cwd>` của máy chatbot. Đây là xung đột đã biết và chỉ được giảm nhẹ, không loại bỏ được.

Web chat tắt nạp context file và skill local. Chatbot thật nên làm tương tự (README mục "cwd, context file và skill là của máy chatbot").

### 5.8 Dọn tài nguyên

| Tài nguyên | Ai dọn | File |
|---|---|---|
| Reader đọc file | `finally` | `tool/read.ts:84-86` |
| Khoá hàng đợi ghi | `finally` | `tool/mutation-queue.ts:11-13` |
| Kết nối hỏng lúc bắt tay | Bộ kết nối tự đóng | `client/index.ts:66-69` |
| Env + phiên chat của web | Kết nối mới hoặc `/api/disconnect`: `abort`, `dispose`, rồi `close` | `web/src/app.ts:68-79` |
| Daemon | Socket đóng thì stdin đóng, daemon tự thoát. Server không kill chủ động | `server/server.ts:39-43` |
| stderr của daemon | Đẩy thẳng ra log server, để daemon không bị kẹt khi đệm đầy | `server/server.ts:30-32` |
| File spill trên remote | **Không ai dọn** | — |

### 5.9 Trang web lạ gọi API của web chat

Server web chỉ nghe `127.0.0.1`, nhưng một trang độc đang mở trong trình duyệt của bạn vẫn có thể gửi request tới `http://127.0.0.1:5031`. Nếu lọt, agent sẽ chạy lệnh trên remote. Kiểu tấn công này gọi là CSRF. Biến thể DNS rebinding dùng một tên miền lạ trỏ về `127.0.0.1`.

Mọi request `POST` phải qua ba điều kiện (`web/src/app.ts:133-141`):

| Kiểm | Sai thì |
|---|---|
| Header `Host` là `127.0.0.1`, `localhost` hoặc `[::1]` (chặn DNS rebinding) | `403` |
| Có `Origin` thì phải trùng `http://<Host>` | `403` |
| `content-type` là `application/json`. Trình duyệt buộc phải hỏi trước (preflight) với kiểu này, nên trang lạ không gửi ngầm được | `415` |

Vì vậy mọi `fetch` trong `index.html`, kể cả nút Dừng, đều gửi kèm `content-type: application/json`.

### 5.10 Một env, một lượt chat tại một thời điểm

- Server chỉ giữ một env và một phiên chat. Kết nối mới thì đóng cái cũ trước (`web/src/app.ts:85`).
- Cờ `busy` chặn lượt thứ hai khi lượt đầu chưa xong (`409`). Cờ được bật ngay sau khi kiểm, không có `await` ở giữa, nên hai request không lọt cùng lúc (`web/src/app.ts:101-105`).
- Ghi sự kiện SSE bỏ qua nếu response đã đóng, nên trình duyệt đóng tab giữa chừng không làm server sập (`web/src/app.ts:107-109`).
- Body JSON giới hạn 1 MB (`web/src/app.ts:17`).

## 6. Chỗ code khác yêu cầu và điểm bất thường

Quan sát khi đọc code, chưa chạy thử ngoài bộ test (58/58 pass).

**Bất thường, quan trọng trước:**

1. **Đường dẫn local vẫn vào system prompt** (`web/src/server.ts:19`, `cwd: process.cwd()`). pi 1.10.0 không cho bỏ dòng `<cwd>`. Chỉ có `promptGuidelines` dặn model. Model vẫn có thể chép nhầm đường dẫn `D:/...`, và trên Linux đó là đường dẫn tương đối, nên file rơi vào `<cwd>/D:/...`.
2. **File token hỏng bị ghi đè im lặng** (`server/token.ts:11-15`). Server sinh mã mới, và mọi client đang dùng mã cũ sẽ nhận `401` mà không rõ lý do.
3. **Không giới hạn số lần thử token sai và số daemon đồng thời** (`server/server.ts:22-44`). Cổng gác nghe trên `0.0.0.0` (`server/cli.ts:8`). Ai trong LAN cũng gõ cửa được. Token 256 bit thì không đoán được, nhưng ai giữ token thì có thể mở vô hạn daemon.
4. **Session token hiện trong `ps` trên remote** (`server/server.ts:30`). Thiết kế đặt mục tiêu không để token lộ ra danh sách process. Đây không phải env-token và nó chỉ sống theo phiên, nhưng vẫn đáng biết.
5. **File spill của `bash` không được dọn.** Chúng tích dần trong thư mục tạm của remote.
6. **Gợi ý của `read` cho dòng quá dài chèn nguyên đường dẫn model gửi vào lệnh `sed`** (`tool/read.ts:70`), không có dấu nháy. Đường dẫn có khoảng trắng sẽ cho ra lệnh gợi ý sai. Đây chỉ là văn bản gợi ý, không tự chạy.
7. **`bash` ném nguyên lỗi env với các mã hiếm** (`tool/bash.ts:80`), không qua `unwrap` như ba tool kia. Câu thông báo có thể không có mã, và output đã thu bị mất.
8. **Comment lệch code:**
   - `tool/session-options.ts:5-9` nói câu "chạy trên remote" chỉ nằm trong mô tả tool. Thực tế bây giờ còn có `promptGuidelines`.
   - `tool/mutation-queue.ts:3` nói khoá theo đường dẫn tuyệt đối. Thực tế khoá gồm cả `env.id`.
9. **Ép kiểu `as typeof tools`** (`tool/index.ts:27`) che việc tool đã có thêm field.
10. **Web: hai lần Kết nối chồng nhau** (mở 2 tab, `web/src/app.ts:81-96`). Bên xong sau ghi đè bên xong trước. Env của bên trước không được đóng, và nếu có lượt chat đang chạy trên phiên cũ thì `busy` kẹt ở `true`: mọi tin nhắn sau nhận `409` cho tới lần kết nối kế tiếp.
11. **Web: đóng tab không huỷ lượt đang chạy** (`web/src/app.ts:98-123`). Agent chạy nốt lượt đó trên remote. Kết nối lại thì lượt cũ bị huỷ.
12. **Web: `normalizeEnvUrl` hỏng với IPv6 trần** như `::1` (`web/src/app.ts:23`).

**Hành vi đáng biết so với thiết kế ban đầu:**

- **Đổi mã không có hiệu lực ngay:** server chỉ đọc token lúc khởi động, nên sau `--rotate-token` phải khởi động lại server.
- **Câu báo "tool chạy trên remote":** không nằm trong system prompt mà gắn lên từng tool (mô tả, `promptSnippet`, `promptGuidelines`), vì pi-coding-agent 1.10.0 không có `appendSystemPrompt` ở `createAgentSession`.
- **Những phần có thêm ngoài thiết kế ban đầu:**
  - danh sách cho phép `tools`;
  - `promptSnippet` và `promptGuidelines`;
  - sửa tham số sai dạng cho `edit`;
  - `read` có trần byte và xử lý dòng quá dài;
  - `bash` gửi `window` cho env;
  - khoá hàng đợi có `env.id`;
  - tuỳ chọn `daemonPath` cho server.
- **Web chat:** trang nhớ IP và cwd trong `localStorage` (token thì không). Kết nối lỗi trả `502`. Có lớp chặn CSRF (5.9).
- **Lệnh trong test:** test huỷ/timeout dùng `sleep 30`, vì `NodeExecutionEnv` trên Windows chạy lệnh qua Git Bash. Máy chạy test cần có `bash`.

## 7. Nhiệm vụ các file và folder

**Folder:**
- `packages/pi-env-server/`: cổng gác (module 3.1).
- `packages/pi-env-client/`: bộ kết nối (module 3.2), kèm test tích hợp chạy cả bốn tool qua env remote thật.
- `packages/pi-env-tool/`: bộ coding tool (module 3.3), có README hướng dẫn tích hợp.
- `packages/agent-web/`: web chat (module 3.4).
- `docs/`: hai bản kiến trúc này. Hướng dẫn cài đặt và chạy nằm ở `README.md`, hướng dẫn cho agent ở `AGENTS.md`.

### Cổng gác (`packages/pi-env-server/src/`)

| File | Làm gì |
|---|---|
| `cli.ts` | Lệnh `pi-env-server`: đọc biến cấu hình, nạp hoặc tạo token, in log, `listen` (`:16`) |
| `server.ts` | `createEnvServer` (`:12`): trả `426` cho request thường, kiểm token rồi trả `401`/`101`, spawn daemon, nối ống, phát sự kiện `daemon-start`/`daemon-exit` |
| `token.ts` | `loadOrCreateToken` (`:7`): đọc file token 64 hex hoặc tạo mới, quyền `0600`, hỗ trợ `rotate` |

### Bộ kết nối (`packages/pi-env-client/src/`)

| File | Làm gì |
|---|---|
| `index.ts` | `httpTransport` (`:20`): đường truyền HTTP Upgrade mang hai loại mã, dùng agent HTTP riêng để không đi qua proxy. `connectEnv` (`:53`): kiểm đầu vào, bắt tay sớm, chuẩn hoá và tạo cwd, đóng kết nối khi lỗi |

### Bộ coding tool (`packages/pi-env-tool/src/`)

| File | Làm gì |
|---|---|
| `index.ts` | `createEnvTools` (`:15`): tạo 4 tool, gắn ghi chú cwd, `promptSnippet`, `promptGuidelines`. Export công khai của package |
| `session-options.ts` | `envSessionOptions` (`:10`): `noTools: "builtin"` + danh sách cho phép `tools` + `customTools` |
| `read.ts` | `createReadTool` (`:24`): đọc theo trang qua `openBinaryReader`/`scanLines`, trần byte, xử lý dòng quá dài, BOM, CRLF |
| `write.ts` | `createWriteTool` (`:14`): tạo thư mục cha rồi ghi, trong hàng đợi |
| `edit.ts` | `prepareEditArguments` (`:43`): sửa tham số sai dạng. `createEditTool` (`:64`): đọc, thay, ghi giữ BOM và CRLF, trong hàng đợi |
| `edit-diff.ts` | Chép nguyên từ pi-durable (MIT). `applyEditsToNormalizedContent` (`:302`): khớp chính xác hoặc gần đúng rồi thay. `generateDiffString` (`:378`) |
| `bash.ts` | `validateTimeout` (`:16`), `TailBuffer` (`:23`): bộ đệm đuôi 100 KB an toàn với UTF-16. `createBashTool` (`:41`): gọi `env.exec`, phân loại exit/timeout/huỷ |
| `mutation-queue.ts`, `paths.ts`, `errors.ts`, `context.ts` | Phần dùng chung: `withFileQueue`, `resolvePath` (bỏ tiền tố `@`), `unwrap` (lỗi có mã), `toContext` (tín hiệu huỷ thành context) |
| `README.md` | Hướng dẫn tích hợp, cách gộp tool riêng, vòng đời kết nối, bảng lỗi, cảnh báo cwd không phải ranh giới bảo mật |

### Web chat (`packages/agent-web/`)

| File | Làm gì |
|---|---|
| `src/app.ts` | `createWebServer` (`:63`): các route `/`, `/api/connect`, `/api/disconnect`, `/api/chat` (SSE), `/api/stop`, lớp chặn CSRF. `normalizeEnvUrl` (`:21`): IP thành URL cổng 7031. `toClientEvent` (`:28`): lọc sự kiện của pi |
| `src/server.ts` | Entry thật: lấy model từ `.env` qua `model.ts`, tạo phiên chat pi với `envSessionOptions`, nghe `127.0.0.1:5031` |
| `src/model.ts` | `createModelRuntime`: đăng ký provider `custom` dạng OpenAI-compatible từ `AGENT_MODEL_*` (context 128k, tối đa 4096 token trả lời) |
| `public/index.html` | Toàn bộ giao diện kiểu ChatGPT, nền tối: thanh kết nối, khung chat, thẻ tool, ô nhập tự giãn, đọc SSE bằng `fetch`. Mọi chữ hiện ra qua `textContent` nên không chèn được HTML |

### Test, cấu hình

- **Test:** 11 file test, 58 test, chạy bằng `npm test`, cộng helper `fake-env.ts` và `fixtures/connect-once.ts`.
  - `pi-env-server/test/`: 6 test. Gồm 426, 401, 101, daemon thoát khi đóng socket, tạo/dùng lại/đổi token.
  - `pi-env-client/test/`: 12 test. Gồm kết nối vẫn đi thẳng khi có proxy chết trong biến môi trường (`no-proxy.test.ts`), sai token, thiếu tham số, cwd được tạo, hai env không lẫn file. Riêng `tools-over-remote.test.ts` chạy cả 4 tool qua env remote thật.
  - `agent-web/test/`: 9 test với phiên chat giả. Gồm chuẩn hoá IP, connect đúng/sai token, `400`/`409`, thứ tự sự kiện SSE, đóng phiên cũ khi nối lại, chặn cross-origin.
  - `pi-env-tool/test/`: 31 test. Gồm đọc theo trang trên file 50.000 dòng, dòng 5 MB, CRLF, sửa song song, timeout/huỷ/output lớn của bash, danh sách tool đang bật, `promptGuidelines`.
- **Cấu hình:**
  - `package.json` gốc: khai báo workspaces và hai script `test`, `typecheck`. `agent-web` có thêm script `web`.
  - `tsconfig.json`: chạy `.ts` trực tiếp, import ghi đuôi `.ts`.
  - Mỗi package có `package.json` ghim `@earendil-works/*` ở `1.10.0`, `diff` `8.0.4`, `typebox` `1.3.27`.
  - `.env.example`: mẫu biến cấu hình, không chứa bí mật.
  - `.gitignore`: bỏ `node_modules`, `.env` (trừ `.env.example`), thư mục làm việc của agent, log và file của editor.
