# agent-env

Bộ coding tool cho coding agent dựng bằng pi-coding-agent: đọc, ghi, sửa file và chạy lệnh trên **một máy khác** (máy remote), không phải máy đang chạy agent. Kèm một giao diện web chat để dùng thử ngay.

> Dự án có sẵn [AGENTS.md](AGENTS.md): mở dự án bằng coding agent của bạn (Claude Code, Codex, Cursor…) rồi hỏi, agent sẽ đọc file này để hiểu dự án và biết tìm chi tiết ở đâu.

## Dự án để làm gì

Coding agent thường đụng thẳng vào file và shell của máy đang chạy nó. agent-env chuyển bốn việc đó (`read`, `write`, `edit`, `bash`) sang một máy remote, ví dụ một máy Linux trong mạng LAN. Agent giữ nguyên model, phiên chat và giao diện, chỉ cắm thêm bốn tool. Phía sau bốn tool là một "môi trường chạy" (env): hình dung như chiếc điều khiển từ xa, tool bấm "ghi file" thì file được ghi ở máy bên kia. Trên máy remote có một "cổng gác" kiểm tra mã truy cập (env-token) trước khi giao việc cho daemon pi-env, một chương trình nhỏ chạy nền làm thao tác thật.

## Kiến trúc chính

```mermaid
flowchart LR
    UI[Giao diện web] --> A[Agent: phiên chat + model]
    A --> T[Bộ coding tool]
    A --> K[Bộ kết nối]
    T -->|chỉ gọi qua env| E((Môi trường chạy - env))
    K -->|tạo ra| E
    K -->|bắt tay + env-token| G[Cổng gác trên remote :7031]
    G --> D[Daemon pi-env]
```

| Package (`packages/`) | Làm gì |
|---|---|
| `pi-env-server` | Cổng gác chạy trên máy remote: nghe cổng 7031, tự tạo env-token, chỉ cho kết nối đúng mã đi vào daemon |
| `pi-env-client` | Bộ kết nối: nhận địa chỉ, mã và thư mục làm việc, trả về một env dùng được ngay |
| `pi-env-tool` | Sản phẩm chính: bốn tool `read`, `write`, `edit`, `bash` chỉ làm việc qua env, kèm gói cấu hình để cắm vào phiên chat |
| `agent-web` | Hai phần: **giao diện web** kiểu ChatGPT (nhập IP, mã, thư mục rồi chat) và **server chạy agent** phía sau (giữ phiên chat với model, gọi bộ coding tool, đẩy câu trả lời về giao diện) |

## Luồng hoạt động chính

**Bật cổng gác.** Bạn chạy cổng gác trên máy remote → lần đầu nó tạo một mã ngẫu nhiên, lưu vào file và in ra đúng một lần → bạn chép mã đó sang máy chạy agent.

**Kết nối.** Agent (hoặc bạn, qua giao diện web) gửi địa chỉ, mã và thư mục làm việc → cổng gác so mã, đúng thì mở một daemon riêng cho kết nối này → bạn nhận được env, thư mục làm việc đã được tạo sẵn trên remote. Sai mã thì nhận lỗi `401` ngay.

**Agent gọi tool.** Bạn gửi câu "chạy uname -a rồi tạo note.txt" → agent chọn tool `bash` rồi `write`, tool gửi việc qua env tới daemon trên remote → bạn thấy output của máy remote và file mới nằm trên remote, không phải máy bạn.

```mermaid
sequenceDiagram
    actor B as Bạn
    participant U as Giao diện web
    participant A as Agent (phiên chat + model)
    participant T as Bộ coding tool
    participant D as Daemon trên remote
    B->>U: "chạy uname -a"
    U->>A: chuyển tin nhắn
    A->>T: bash "uname -a"
    T->>D: chạy lệnh trong thư mục làm việc
    D-->>T: output của máy remote
    T-->>A: kết quả dạng chữ
    A-->>U: câu trả lời, từng đoạn
    U-->>B: chữ hiện dần
```

**Huỷ giữa chừng.** Bạn bấm dừng → tín hiệu huỷ đi xuống tool rồi env → lệnh đang chạy trên remote bị kill, agent nhận báo "đã huỷ".

## Cài đặt và chạy

### Yêu cầu

- **Node.js ≥ 22.19** trên cả hai máy. Dự án chạy thẳng file `.ts`, không có bước build.
- **Một máy remote** (Linux) cho cổng gác, client nối tới được cổng 7031.
- **Một model dạng OpenAI-compatible** (có endpoint `/v1`) để chạy agent trong web chat.
- Để chạy test: có `bash` trên máy (Windows dùng Git Bash).

### Cài đặt

```bash
npm install        # ở thư mục gốc agent-env (npm workspaces)
```

### Cấu hình

Chép `.env.example` thành `.env` rồi điền. File `.env` không được commit. Địa chỉ, mã và thư mục làm việc của remote không nằm trong `.env`: bạn nhập trên giao diện web.

| Biến | Bắt buộc? | Để làm gì |
|---|---|---|
| `AGENT_MODEL_BASE_URL` | Bắt buộc | Endpoint OpenAI-compatible của model |
| `AGENT_MODEL_ID` | Bắt buộc | Tên model |
| `AGENT_MODEL_API_KEY` | Tuỳ chọn | Key của model, bỏ trống nếu endpoint không cần |
| `AGENT_WEB_PORT` | Tuỳ chọn | Cổng web chat, mặc định `5031` |

Biến của cổng gác, đặt trên máy remote khi cần: `PI_ENV_PORT` (mặc định `7031`), `PI_ENV_BIND` (mặc định `0.0.0.0`), `PI_ENV_HOME` (nơi lưu token, mặc định `~/.pi-env-server`).

### Chạy

**1. Cổng gác, trên máy remote.** Đưa dự án lên remote (copy hoặc checkout), rồi:

```bash
cd agent-env && npm install
npx pi-env-server
# env-token: <64 ký tự hex>   (chỉ in lần đầu)
# pi-env-server nghe 0.0.0.0:7031
```

Quên mã thì xem `~/.pi-env-server/token`. Đổi mã: chạy lại với `--rotate-token` (mã mới chỉ có hiệu lực sau khi khởi động lại server).

**2. Web chat, trên máy bạn.**

```bash
npm run web -w agent-web
# agent-web: http://127.0.0.1:5031  (model ...)
```

Mở `http://127.0.0.1:5031`, nhập IP remote (ví dụ `10.0.0.5`, tự thêm `http://` và `:7031`), env-token, thư mục làm việc, bấm **Kết nối** rồi chat. Không lưu lịch sử: tải lại trang là mất cuộc trò chuyện.

Gửi thử "chạy uname -a rồi tạo note.txt ghi xin chào". Chạy đúng thì bạn thấy output `uname` của máy Linux remote, và file `note.txt` xuất hiện trong thư mục làm việc trên remote chứ không phải máy bạn.

### Kiểm thử

```bash
npm test           # 58 test; tự dựng cổng gác thật trên 127.0.0.1, không cần máy remote
npm run typecheck
```

### Lỗi hay gặp

| Hiện tượng | Nguyên nhân | Cách xử lý |
|---|---|---|
| `Server trả 401, không Upgrade` | Mã ở client lệch mã của server | So với `~/.pi-env-server/token` trên remote |
| `Server trả 426, không Upgrade` | Có proxy HTTP nằm giữa làm mất bước "nâng cấp" kết nối | Nối thẳng, hoặc cho proxy chuyển tiếp `Upgrade` |
| `ECONNREFUSED` | Cổng gác chưa chạy, sai IP hoặc cổng | Chạy `npx pi-env-server`, kiểm địa chỉ |
| Treo khi kết nối | Firewall chặn, khác mạng | Mở cổng 7031 trên remote |
| `Thiếu biến môi trường: ...` | `.env` chưa đủ | Điền theo `.env.example` |

**Bảo mật:** cổng gác không mã hoá (không TLS) và ai có mã là chạy được lệnh trên remote với quyền của user chạy server. Chỉ dùng trong mạng tin cậy, hoặc đặt sau VPN/proxy TLS.

## Nguồn và dự án tham khảo

agent-env được xây trên **pi** của [Earendil Works](https://github.com/earendil-works/pi) (giấy phép MIT), bản `1.10.0`:

- [`@earendil-works/pi-env`](https://github.com/earendil-works/pi/tree/main/packages/env): daemon chạy trên remote và giao thức kết nối (`Connection`, `RemoteExecutionEnv`). Cổng gác của dự án này chỉ bọc daemon đó sau một bước xác thực token.
- `@earendil-works/pi-durable`: interface `ExecutionEnv` mà bốn tool gọi tới. `packages/pi-env-tool/src/edit-diff.ts` chép từ pi-durable (MIT).
- `@earendil-works/pi-coding-agent`: phiên chat agent (`createAgentSession`) và khung định nghĩa tool.

Bộ kết nối dùng tuỳ chọn `transport` của `Connection` (mô tả trong README của pi-env) để tự cấp đường truyền qua HTTP Upgrade thay cho SSH.

## Giấy phép

[MIT](LICENSE). Mã chép từ pi (`edit-diff.ts`) giữ giấy phép MIT và dòng bản quyền của Earendil Inc. ở đầu file.

## Tài liệu thêm

- [Tổng quan kiến trúc](docs/explain-architecture-overview.md)
- [Kiến trúc chi tiết](docs/explain-architecture-detail.md)
- [Tích hợp bộ tool vào agent của bạn](packages/pi-env-tool/README.md)
- [AGENTS.md](AGENTS.md): hướng dẫn cho coding agent đọc hiểu và sửa dự án
