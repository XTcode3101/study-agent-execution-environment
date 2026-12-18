# agent-env: tổng quan kiến trúc

- Bản chi tiết: [explain-architecture-detail.md](explain-architecture-detail.md)
- Viết ngày 2026-12-18 (đã gồm trang web chat).

---

## 1. Hệ thống làm gì

agent-env cho chatbot của bạn bốn tay chân: đọc file, ghi file, sửa file và chạy lệnh. Điểm đặc biệt là bốn việc đó diễn ra trên **một máy khác** (máy remote), không phải máy đang chạy chatbot.

Người dùng là lập trình viên đang có một chatbot dựng bằng pi-coding-agent. Họ cắm bộ tool vào chatbot. Từ đó, mỗi khi model muốn đụng vào file hay chạy lệnh, việc được gửi qua mạng tới máy remote.

Dự án cũng có sẵn một trang web chat chạy trên máy bạn, kiểu ChatGPT. Bạn nhập địa chỉ máy remote, mã và thư mục làm việc là chat được ngay, không cần chatbot riêng.

Trên máy remote có một "cổng gác" kiểm tra mã truy cập (env-token), rồi giao việc cho daemon pi-env. Daemon là một chương trình nhỏ chạy nền, làm thao tác thật trên máy đó.

```mermaid
flowchart LR
    U[Người dùng chat] --> C[Chatbot của bạn]
    U --> W[Trang web chat]
    W --> T
    W <--> M
    C <--> M[Model AI]
    C --> T[Bộ coding tool agent-env]
    T -- "mạng LAN, kèm env-token" --> G[Cổng gác trên máy remote]
    G --> D[Daemon pi-env]
    D --> F[(File và shell của máy remote)]
```

## 2. Các module chính

Dự án gồm bốn phần. Chatbot của bạn, thư viện pi và daemon pi-env nằm ngoài dự án.

```mermaid
flowchart LR
    W[Web chat] --> T[Bộ coding tool]
    W --> K[Bộ kết nối]
    T -->|chỉ gọi qua môi trường| E((Môi trường chạy - env))
    K -->|tạo ra| E
    K -->|bắt tay + token| G[Cổng gác]
    G --> D[Daemon pi-env]
```

- **Cổng gác** (chạy trên máy remote):
  - Mở cổng 7031.
  - Lần đầu chạy thì tự tạo mã env-token và cất vào file.
  - Chỉ cho kết nối đúng mã đi tiếp vào daemon.
- **Bộ kết nối:**
  - Nhận ba thứ: địa chỉ cổng gác, mã token và thư mục làm việc trên remote.
  - Luôn nối thẳng tới remote, không đi vòng qua proxy HTTP. Proxy làm rơi phần "nâng cấp" của kết nối nên sẽ hỏng.
  - Trả về một "môi trường chạy" (env). Có thể hình dung env như một chiếc điều khiển từ xa: bấm "ghi file" thì file được ghi bên kia.
- **Bộ coding tool** (sản phẩm chính):
  - Bốn tool `read`, `write`, `edit`, `bash` chỉ làm việc qua env được trao cho. Không tool nào tự đụng vào máy chạy chatbot.
  - Kèm một "gói cấu hình" để chatbot cắm cả bốn tool vào phiên chat chỉ bằng một dòng.
- **Web chat:**
  - Một server nhỏ chỉ mở trên máy bạn, kèm một trang chat.
  - Giữ đúng một kết nối remote và một cuộc trò chuyện. Không lưu lịch sử.
  - Chặn các trang web lạ lén gọi vào, vì gọi lọt là chạy được lệnh trên remote.

## 3. Các luồng nghiệp vụ chính

### Bật cổng gác và lấy mã

Người vận hành chạy cổng gác trên máy remote. Lần đầu, cổng gác tạo một mã ngẫu nhiên, cất vào file trong thư mục home và in ra màn hình đúng một lần. Các lần sau, nó dùng lại mã cũ và không in nữa. Muốn đổi mã thì dừng server rồi chạy lại với tuỳ chọn đổi mã. Server chỉ đọc mã lúc khởi động, nên mã cũ còn dùng được cho tới khi server cũ tắt.

### Chatbot kết nối tới remote

Chatbot gọi bộ kết nối với địa chỉ, mã và thư mục làm việc.
- Bộ kết nối gửi một yêu cầu "nâng cấp" kết nối HTTP, kèm mã, tới cổng gác.
- Cổng gác so mã. Đúng thì mở daemon và nối thẳng đường truyền vào nó.
- Bộ kết nối hỏi daemon thông tin máy, đổi thư mục làm việc thành đường dẫn đầy đủ, rồi tạo thư mục nếu chưa có.

Mã sai thì chatbot nhận lỗi có số `401` ngay, không treo. Thiếu một trong ba thông tin thì lỗi xảy ra trước cả khi kết nối.

### Cắm bộ tool vào chatbot

Chatbot lấy gói cấu hình từ env rồi trải vào lúc tạo phiên chat của pi. Gói này làm ba việc:
- tắt các tool có sẵn của pi;
- chỉ cho phép đúng bốn tool mới;
- dặn model rằng tool chạy trên máy remote, trong thư mục nào.

Nếu chatbot có tool riêng thì phải gộp danh sách, không được ghi đè. Ghi đè thì phiên chat âm thầm không còn tool nào.

### Model gọi tool trong một lượt chat

```mermaid
sequenceDiagram
    actor B as Người dùng
    participant C as Chatbot
    participant M as Model
    participant T as Bộ coding tool
    participant D as Daemon trên remote
    B->>C: "chạy uname -a rồi tạo note.txt"
    C->>M: yêu cầu + 4 tool
    M->>T: bash "uname -a"
    T->>D: chạy lệnh trong thư mục làm việc
    D-->>T: output của máy remote
    M->>T: write note.txt
    T->>D: tạo thư mục cha, ghi file
    T-->>M: "đã ghi N byte"
    M-->>C: câu trả lời
    C-->>B: hiện câu trả lời
```

Model chọn tool, bộ tool đổi đường dẫn thành đường dẫn đầy đủ trên remote, rồi env gửi việc qua đường truyền tới daemon. Kết quả quay lại model dưới dạng chữ. Lỗi cũng quay lại dưới dạng chữ có mã, ví dụ `not_found`, để model tự xử lý tiếp.

### Đọc một file rất lớn

Model đọc một đoạn của file log vài trăm MB. Daemon tự đếm dòng ngay trên máy remote. Chỉ khoảng 50 KB nội dung được gửi qua mạng, kèm gợi ý "đọc tiếp từ dòng N". Nếu một dòng dài quá giới hạn, dòng đó bị cắt và model được gợi ý dùng `bash` để xem phần còn lại.

### Chạy lệnh lâu hoặc in ra rất nhiều

- **Model đặt thời hạn:** quá giờ thì env kill cả cây process. Model nhận báo "quá thời gian" kèm phần output đã có.
- **Lệnh in hàng chục MB:** model chỉ nhận phần đuôi, kèm đường dẫn file chứa bản đầy đủ trên remote.
- **Lệnh thoát với mã lỗi:** model vẫn nhận output, thêm dòng "thoát với mã N".

### Huỷ một lượt đang chạy

Chatbot huỷ lượt chat. Tín hiệu huỷ đi xuống tool, rồi tới env, và env kill lệnh đang chạy trên remote. Model nhận báo "đã huỷ".

### Chat trên trang web

```mermaid
sequenceDiagram
    actor B as Bạn
    participant W as Web chat
    participant K as Bộ kết nối
    participant A as Phiên chat + Model
    participant D as Daemon trên remote
    B->>W: nhập IP, mã, thư mục rồi bấm Kết nối
    W->>K: nối tới remote
    K->>D: bắt tay
    W-->>B: "đã nối" + thư mục đầy đủ
    B->>W: gửi tin nhắn
    W->>A: chuyển tin nhắn
    A->>D: gọi tool (chạy lệnh, ghi file...)
    A-->>W: chữ trả lời từng đoạn, thẻ tool
    W-->>B: chữ hiện dần như ChatGPT
```

Bạn mở trang web trên máy mình, nhập địa chỉ máy remote, mã và thư mục làm việc rồi bấm Kết nối. Web chat đóng kết nối cũ nếu có, nối tới remote và tạo một cuộc trò chuyện mới với bốn tool. Bạn gõ tin nhắn. Câu trả lời hiện dần từng đoạn, mỗi lần agent dùng tool thì hiện một thẻ nhỏ bấm vào xem lệnh và kết quả. Bấm nút dừng thì lượt đang chạy bị huỷ, giống luồng huỷ ở trên. Gửi tin khi lượt trước chưa xong thì bị từ chối. Tải lại trang là mất cuộc trò chuyện.
