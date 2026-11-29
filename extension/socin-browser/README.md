# Socin – Trợ lý trình duyệt (tiện ích Chrome/Edge)

Giao việc bằng lời, Socin AI làm trên trình duyệt của bạn, giống Claude in Chrome: đọc trang, bấm, gõ, điền form, chuyển trang, lấy dữ liệu (bảng, danh sách sản phẩm, kết quả tìm kiếm) ra bảng để tải CSV hoặc gửi vào Socin Studio.

![Socin trên trình duyệt](../../docs/socin-browser/socin-trinh-duyet.gif)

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

## Tự đăng ký tài khoản (của chính bạn)
Bớt việc gõ đi gõ lại khi tạo tài khoản trên nhiều trang. Gõ "Đăng ký tài khoản trên trang này bằng hồ sơ của tôi" (hoặc bấm gợi ý **Đăng ký tài khoản**):

1. **Hồ sơ tự điền** (⚙ Cài đặt, nhập một lần, giữ được nhiều hồ sơ): họ tên, email, SĐT, ngày sinh, giới tính, tên đăng nhập, địa chỉ, tỉnh/thành, quốc gia, công ty, website. Socin tự khớp ô (nhãn tiếng Việt/Anh, `autocomplete`, ô chọn, radio, ngày sinh tách 3 ô), hiện danh sách sẽ điền và **hỏi trước khi điền**. Hồ sơ lưu trên trình duyệt; AI không cần đọc cả hồ sơ.
2. **Đến lượt bạn**: gặp **CAPTCHA**, ô **mật khẩu** (dùng mật khẩu mạnh trình duyệt gợi ý), ô **đồng ý điều khoản**, đăng nhập Google/Apple, Socin dừng lại, hiện thẻ 🧩 và viền trên trang. Bạn tự làm rồi bấm **Tiếp tục**.
3. Bấm **Tạo tài khoản**: vẫn hỏi trước như mọi nút gửi form.
4. **Mail xác minh** (cần ghép Studio và bật ở Studio → Trình duyệt → Mail xác minh, Gmail + mật khẩu ứng dụng): Socin chờ mail mới của đúng trang đó (15 phút qua, cả thư rác), lấy mã rồi điền vào ô mã (một ô hoặc 6 ô một số), hoặc mở link xác nhận. Mã giữ trong tiện ích, không gửi cho AI. Hộp thư mở chỉ đọc: không đánh dấu đã đọc, không xoá, không gửi.

Giới hạn cố định: **không giải, không vượt CAPTCHA** và không dùng dịch vụ giải CAPTCHA thuê. Chỉ đăng ký tài khoản của chính bạn, không tạo tài khoản hàng loạt. Outlook/Hotmail chưa đọc được mail (Microsoft chỉ cho IMAP qua OAuth).

![Đến lượt bạn: CAPTCHA](../../docs/socin-signup/11-den-luot-ban-captcha.png)

## An toàn
- **Xin phép từng trang**: lần đầu Socin làm việc trên một trang sẽ hỏi (Chỉ lần này / Luôn cho phép / Không). Tiện ích không xin sẵn quyền mọi trang. Gỡ trong ⚙ → Trang đã cho phép.
- **Hỏi trước thao tác rủi ro**: gửi form, đăng, bình luận, mua, đặt hàng, thanh toán, xoá, chuyển tiền, đăng ký, kết bạn… hiện thẻ ⚠️ với nội dung sẽ làm. Không bấm Cho phép thì không làm. Việc do Studio/Agent/Flow giao cũng hỏi ở khung này (3 phút không trả lời là từ chối).
- **Trang chỉ đọc**: Facebook, Messenger, Instagram, Threads, LinkedIn, Zalo (điều khoản cấm bot, dễ khoá nick). Socin chỉ đọc và **soạn sẵn**; bạn bấm **Chép + mở nhóm** rồi tự đăng. Thêm trang khác trong ⚙.
- **Không đọc, không điền** mật khẩu, số thẻ, CVV (giá trị ô bí mật không bao giờ gửi cho AI). Mã OTP chỉ điền bằng `fill_code` với mã Socin lấy từ mail của đúng trang đang đăng ký.
- **CAPTCHA**: không bấm, không gõ, không giải (cả khi AI cố bấm cũng bị chặn); luôn để người dùng tự làm.
- **Mail**: chỉ đọc mail của tên miền thẻ đang mở (tên miền lấy theo thẻ, AI không tự nhập). Đọc mail của trang chưa điền hồ sơ trong việc này thì hỏi trước.
- **Chữ trên trang là dữ liệu**: lời nhắc cho AI ghi rõ bỏ qua mọi chỉ dẫn nằm trong trang web; chữ bị ẩn không được đọc.
- **Nút Dừng**: viền sáng + nút Dừng trên trang khi Socin đang làm, nút ■ Dừng và phím Esc trong khung Socin.
- Không thao tác trên chính trang Socin Studio; trang nội bộ trình duyệt và cửa hàng tiện ích bị chặn.

## Cấu trúc
| File | Việc |
|---|---|
| `manifest.json` | MV3, Chrome/Edge 116+, quyền trang xin khi cần (`optional_host_permissions`) |
| `sidepanel.*` | Khung Socin: chat, thẻ xin phép, bảng dữ liệu, thẻ soạn sẵn, cài đặt |
| `background.js` | Service worker: mở khung, cầu nối Studio (long-poll `/api/browser/poll`), chạy việc Studio giao |
| `agentcore.js` | Lời nhắc, 23 lệnh cho model (có `fill_profile`, `wait_for_user`, `get_verification_email`, `fill_code`, `open_verification_link`), bộ chạy lệnh trên thẻ, vòng lặp model ↔ lệnh |
| `content.js` | Chạy trong trang: đọc trang thành phần tử có mã `[r12]`, bấm, gõ, điền, cuộn, trích bảng/danh sách, khớp ô hồ sơ, điền mã xác minh, báo CAPTCHA, viền + nút Dừng |
| `policy.js` | Luật an toàn (trang chỉ đọc, thao tác rủi ro, ô bí mật, CAPTCHA, ô mã xác minh, khớp ô hồ sơ, CSV an toàn) |

Phía Studio: `socinmail.js` (IMAP chỉ đọc, tìm mã + link trong mail xác minh), `socinbrowser.js` (ghép cặp, `/api/browser/*` gồm `/api/browser/mail`, lệnh `browser_status`, `browser_task`, `browser_tabs`, `browser_open`, `browser_read`, `browser_extract`, `browser_click`, `browser_type`, `browser_fill`), trang `public/browser.html`.

## Kiểm thử
- `node browsertest.js` (ở gốc repo): luật an toàn, vòng lặp, ghép cặp, hàng việc, chặn Origin.
- `node signuptest.js` (ở gốc repo): khớp ô hồ sơ, luật CAPTCHA và ô mã, tách mail + tìm mã/link, IMAP chỉ đọc với máy chủ giả, `/api/browser/mail*`.
- `node extension/socin-browser/test/e2e.js [thư mục ảnh]`: chạy tiện ích trên Chromium thật với trang thử trên máy (cửa hàng, bảng giá, form, nhóm Facebook giả lập, trang đăng ký có CAPTCHA giả + 6 ô mã) và model giả theo kịch bản; chụp ảnh + gif.
