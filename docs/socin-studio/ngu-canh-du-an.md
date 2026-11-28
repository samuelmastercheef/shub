# Socin Studio: ngữ cảnh dự án, luồng, định kỳ, nạp tài liệu

Thiết kế theo cách Claude Projects tổ chức ngữ cảnh và cách Dify làm Knowledge (RAG). Không dùng mã của Dify (giấy phép Dify là Apache 2.0 có điều kiện riêng); chỉ học cách làm và tự viết.

## 1. Dự án = hướng dẫn + trí nhớ + tệp + artifacts
| Phần | Ai ghi | Gửi kèm mỗi lượt |
|---|---|---|
| Hướng dẫn | Người dùng (trang Dự án) | Luôn có, tối đa 1.800 ký tự (model nhỏ 1.000) |
| Trí nhớ | AI tự ghi bằng `project_memory` (tắt được), người dùng thêm/sửa/ghim/xoá | Mục ghim trước, mới trước, trong ngân sách |
| Tệp | Người dùng nạp: PDF, Word, PowerPoint, ODT, tệp chữ, trang web | Chỉ các đoạn khớp câu hỏi (tìm kiếm lai), kèm nhãn nguồn |
| Artifacts | AI tạo bằng `artifact_create`/`artifact_update`, người dùng sửa ở khung bên | Chỉ danh mục (tên, id, phiên bản) |

Ngân sách ngữ cảnh dự án: 3.800 ký tự (AI Socin), 2.400 ký tự (model trên máy, Qwen3.5 4B). Chat, luồng, Socin Code (`/api/proj/context`) và Agent (`ai.projectContext`) dùng chung một hàm `contextFor`.

## 2. Nạp tài liệu (học từ Dify Knowledge)
- **Trích chữ:** PDF đọc ở trình duyệt bằng pdf.js, giữ dấu `[Trang n]`; Word/PowerPoint/ODT giải nén zip bằng zlib (`docextract.js`), giữ tiêu đề, gạch đầu dòng, bảng; trang web tải ở server (chặn địa chỉ nội bộ), bỏ menu/script/chân trang.
- **Cắt đoạn cha-con** (giống chế độ Parent-child của Dify): đoạn cha ~1.200 ký tự theo tiêu đề/đoạn văn, không ghép hai trang PDF; đoạn con ~320 ký tự theo câu. So khớp trên đoạn con (chính xác), đưa đoạn cha cho model (đủ ý).
- **Nhúng trên máy:** Ollama `/api/embed`, mặc định `bge-m3` (đa ngôn ngữ, tốt cho tiếng Việt), có thể chọn `qwen3-embedding:0.6b`, `nomic-embed-text`. Vector lưu ở `project-data/<dự án>/vec/`, có chữ ký nội dung nên không nhúng lại tệp không đổi. Chưa có Ollama/model thì tự lùi về tìm theo từ khoá (giống chế độ "Economical" của Dify).
- **Tìm kiếm lai:** điểm = trọng số ngữ nghĩa × cosine + trọng số từ khoá × BM25 chuẩn hoá (mặc định 70/30 như Dify, chỉnh bằng thanh trượt), ngưỡng 0,12, lấy top 4 đoạn cha.
- **Trích nguồn:** mỗi đoạn mang nhãn `[tệp §đoạn tr.trang]`; lời nhắc yêu cầu model ghi nguồn khi dùng. Ô "Thử tìm" ở trang Dự án giống Retrieval Testing của Dify (điểm, phần từ khoá, phần ngữ nghĩa).

## 3. Luồng (đa luồng như project threads)
- Khung chat chính điều phối; việc lớn tách bằng `thread_start` thành luồng chạy ở server S Hub (tối đa 3 luồng cùng lúc, còn lại xếp hàng), không phụ thuộc tab trình duyệt.
- Trạng thái: đang làm, chờ bạn (lệnh lớn cần duyệt ngay trong luồng), xong, lỗi, đã dừng. Kết quả gom về khung chính thành thẻ báo cáo; luồng định kỳ không có khung cha thì về "📌 Khung chính".
- Tự nhận diện luồng: tin nhắn gọi `@tên luồng` hoặc trùng từ khoá với tiêu đề/việc/tóm tắt (điểm ≥ 0,6) thì tự chuyển vào luồng, có nút "Gửi ở khung chính" để sửa; 0,35–0,6 thì hỏi. Model cũng thấy danh sách luồng trong ngữ cảnh và có `thread_message`.

## 4. Định kỳ (routines)
- Lịch: hằng ngày, hằng tuần (chọn thứ), mỗi giờ, mỗi N phút, cron 5 trường, một lần. Gõ tự nhiên: "8h sáng hằng ngày", "thứ 2 và thứ 6 lúc 9:30", "mỗi 30 phút".
- Việc: một yêu cầu cho AI, một flow, hoặc một agent. Mỗi lần chạy mở một luồng mới trong dự án; máy tắt quá 6 giờ thì bỏ lần lỡ.
- Trợ lý đặt lịch bằng `schedule_create` (lệnh lớn, cần đồng ý). Lịch "Bắt đầu hằng ngày" trong Flow vẫn chạy như cũ và hiện ở trang Định kỳ.

## 5. Agent trong chat
- `create_agent`: tạo agent bằng lời; chỉ giữ lệnh có thật, quyền không vượt quyền của khung chat, gắn dự án hiện tại.
- Gọi: gõ `@tên agent việc cần làm` (gợi ý khi gõ `@`), hoặc trợ lý tự gọi `ask_agent` khi việc khớp vai trò (danh sách agent nằm trong ngữ cảnh).

## 6. Nhập dự án từ AI khác
Dự án → **📥 Nhập từ AI khác**. Chỉ đọc file xuất dữ liệu chính thức người dùng tự tải về (không đăng nhập hộ, không gọi API của nền tảng khác):

| Nguồn | Cách lấy file | Socin đọc được |
|---|---|---|
| Claude | Cài đặt → Quyền riêng tư → Xuất dữ liệu (ZIP) | `projects.json` (hướng dẫn `prompt_template`, tài liệu), `conversations.json` (kèm nội dung tệp đính kèm), `memories.json` (trí nhớ chung và theo dự án) |
| ChatGPT | Cài đặt → Kiểm soát dữ liệu → Xuất dữ liệu (ZIP) | `conversations.json`: đi đúng nhánh đang hiện, cuộc trong Project (`gizmo_id` "g-p-…") gom thành dự án, hướng dẫn tuỳ chỉnh đi kèm |
| Gemini | Google Takeout → Hoạt động của tôi → Ứng dụng Gemini (JSON) | `MyActivity.json`: lời hỏi + câu trả lời, các lượt cách nhau dưới 30 phút gom thành một cuộc |
| Dán tay | Gems, GPTs, Perplexity, Copilot… | tên, hướng dẫn, trí nhớ, tài liệu |

- Xem trước: số dự án, cuộc trò chuyện, số khoá/mật khẩu đã ẩn; chọn dự án (đổi tên được), chọn cuộc trò chuyện (lọc, chọn tất cả), chọn dự án đích cho trò chuyện lẻ.
- Nhập: hướng dẫn → Hướng dẫn (dài quá 4.000 ký tự thì bản đủ vào Tệp), tài liệu → Tệp, trí nhớ → Trí nhớ, bản ghi trò chuyện → Tệp (tra cứu và trích nguồn được), tối đa 20 cuộc gần nhất → luồng đã xong để nhắn tiếp. Tuỳ chọn AI tóm tắt thành trí nhớ.
- An toàn: khoá API (OpenAI, Anthropic, AWS, GitHub, Google, Slack, Telegram), JWT, private key, "mật khẩu: …" được thay bằng `[đã ẩn]` ngay khi đọc, trước khi xem trước, lưu hay gửi cho model tóm tắt. Bản đọc chỉ giữ trong bộ nhớ 30 phút.
- Mã: `importcore.js` (đọc từng định dạng), `socinimport.js` (`/api/import/preview`, `/api/import/commit`), giao diện trong `public/projui.js`. Test: `node importtest.js`.

![Chọn nguồn](nhap/1-nguon.png)
![Xem trước và chọn](nhap/2-xem-truoc.png)
![Dự án sau khi nhập](nhap/4-du-an-da-nhap.png)

## Mã và test
`public/projcore.js` (lõi thuần, dùng ở trình duyệt và server), `socinproject.js`, `socinthreads.js`, `docextract.js`, `public/projui.js`, phần luồng trong `public/chat.js`. Test: `node projtest.js` (77 mục, không cần mạng, có Ollama giả).
