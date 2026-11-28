# Socin – Trợ lý trình duyệt (tiện ích Chrome/Edge)

Giao việc bằng lời, Socin AI làm trên trình duyệt của bạn, giống Claude in Chrome: đọc trang, bấm, gõ, điền form, chuyển trang, lấy dữ liệu (bảng, danh sách sản phẩm, kết quả tìm kiếm) ra bảng để tải CSV hoặc gửi vào Socin Studio.

![Socin trên trình duyệt](https://raw.githubusercontent.com/samuelmastercheef/shub/claude/project-thread-9utd0a/docs/socin-browser/socin-trinh-duyet.gif)

## Cài (một lần)
1. Mở `chrome://extensions` (Edge: `edge://extensions`), bật **Chế độ nhà phát triển**.
2. **Tải tiện ích đã giải nén** (Load unpacked) → chọn thư mục `extension/socin-browser` (trang **Trình duyệt** trong Socin Studio có nút Mở thư mục).
3. Ghim biểu tượng Socin. Bấm vào hoặc `Ctrl+Shift+Y` (Mac `⌘+Shift+Y`) để mở khung Socin bên phải.
4. ⚙ Cài đặt, chọn một cách kết nối:
   - **Socin Studio trên máy** (khuyên dùng): Studio → Trình duyệt → **Tạo mã ghép**, nhập mã 6 ký tự. Dùng nút Model của Studio (AI Socin hoặc Ollama trên máy), và cho trợ lý chat, Agent, Flow, AI khác qua cổng MCP gọi trình duyệt.
   - **Socin trực tiếp**: đăng nhập tài khoản Socin (app.socin.org) bằng tên + mật khẩu, không cần Studio. Mật khẩu không lưu; máy chủ cấp khoá riêng cho tiện ích.

## Dùng
- Gõ việc cần làm, ví dụ: "lấy tên, giá, link các sản phẩm trên trang này", "điền form đăng ký với thông tin…", "tìm khoá học làm mộc ở Đà Nẵng rồi lấy 10 kết quả đầu".
- Mỗi thao tác hiện thành một dòng (bấm để xem kết quả). Bảng dữ liệu có nút **Tải CSV** (UTF-8, mở đúng tiếng Việt trong Excel), **Chép** (dán vào Google Sheets), **Gửi vào Socin Studio** (thành artifact CSV).
- Chế độ dưới khung chat: **Hỏi trước khi gửi, đăng, mua, xoá** (mặc định), **Hỏi trước mọi thao tác**, **Chỉ đọc**.

## An toàn
- **Xin phép từng trang**: lần đầu Socin làm việc trên một trang sẽ hỏi (Chỉ lần này / Luôn cho phép / Không). Tiện ích không xin sẵn quyền mọi trang. Gỡ trong ⚙ → Trang đã cho phép.
- **Hỏi trước thao tác rủi ro**: gửi form, đăng, bình luận, mua, đặt hàng, thanh toán, xoá, chuyển tiền, đăng ký, kết bạn… hiện thẻ ⚠️ với nội dung sẽ làm. Không bấm Cho phép thì không làm. Việc do Studio/Agent/Flow giao cũng hỏi ở khung này (3 phút không trả lời là từ chối).
- **Trang chỉ đọc**: Facebook, Messenger, Instagram, Threads, LinkedIn, Zalo (điều khoản cấm bot, dễ khoá nick). Socin chỉ đọc và **soạn sẵn**; bạn bấm **Chép + mở nhóm** rồi tự đăng. Thêm trang khác trong ⚙.
- **Không đọc, không điền** mật khẩu, mã OTP, số thẻ, CVV (giá trị ô bí mật không bao giờ gửi cho AI).
- **Chữ trên trang là dữ liệu**: lời nhắc cho AI ghi rõ bỏ qua mọi chỉ dẫn nằm trong trang web; chữ bị ẩn không được đọc.
- **Nút Dừng**: viền sáng + nút Dừng trên trang khi Socin đang làm, nút ■ Dừng và phím Esc trong khung Socin.
- Không thao tác trên chính trang Socin Studio; trang nội bộ trình duyệt và cửa hàng tiện ích bị chặn.

## Cấu trúc
| File | Việc |
|---|---|
| `manifest.json` | MV3, Chrome/Edge 116+, quyền trang xin khi cần (`optional_host_permissions`) |
| `sidepanel.*` | Khung Socin: chat, thẻ xin phép, bảng dữ liệu, thẻ soạn sẵn, cài đặt |
| `background.js` | Service worker: mở khung, cầu nối Studio (long-poll `/api/browser/poll`), chạy việc Studio giao |
| `agentcore.js` | Lời nhắc, 18 lệnh cho model, bộ chạy lệnh trên thẻ, vòng lặp model ↔ lệnh |
| `content.js` | Chạy trong trang: đọc trang thành phần tử có mã `[r12]`, bấm, gõ, điền, cuộn, trích bảng/danh sách, viền + nút Dừng |
| `policy.js` | Luật an toàn (trang chỉ đọc, thao tác rủi ro, ô bí mật, CSV an toàn) |

Phía Studio: `socinbrowser.js` (ghép cặp, `/api/browser/*`, lệnh `browser_status`, `browser_task`, `browser_tabs`, `browser_open`, `browser_read`, `browser_extract`, `browser_click`, `browser_type`, `browser_fill`), trang `public/browser.html`.

## Kiểm thử
- `node browsertest.js` (ở gốc repo): luật an toàn, vòng lặp, ghép cặp, hàng việc, chặn Origin.
- `node extension/socin-browser/test/e2e.js [thư mục ảnh]`: chạy tiện ích trên Chromium thật với trang thử trên máy (cửa hàng, bảng giá, form, nhóm Facebook giả lập) và model giả theo kịch bản; chụp ảnh + gif.
