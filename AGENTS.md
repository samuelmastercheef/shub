# AGENTS.md — S Hub / Socin Studio (repo nội bộ)

Hướng dẫn chung cho mọi AI code trên repo này (Claude Code, OpenCode, Codex, Gemini CLI, thợ của Socin Studio). Đây là bản gốc duy nhất: `CLAUDE.md` chỉ trỏ về đây, không chép nội dung sang tệp khác. Mô tả đầy đủ từng tính năng nằm ở `README.md` (dài, chỉ đọc mục cần).

## Repo này là gì
- Máy chủ Node chạy trên máy người dùng (`http://127.0.0.1:4777`), giao diện tĩnh ở `public/`. Màn chính là Socin Studio (chat với trợ lý Socin AI), trang `/apps.html` là S Hub cũ.
- **Không có thư viện ngoài**: chỉ Node 18+ và module có sẵn. Không thêm phụ thuộc npm (trừ `desktop/`, app Electron có `package.json` riêng). `playwright` là tuỳ chọn.
- Repo công khai `samuelmastercheef/Socin` được chép từ đây (bỏ phần nội bộ). Repo này cũng đang công khai: không ghi địa chỉ VPS, đường dẫn máy riêng, khoá hay dữ liệu ví vào mã, tài liệu, commit.

## Cấu trúc
- `server.js`: HTTP server, danh sách app (`DEFAULT_APPS`), nạp các module `require('./x')({ WS, cfg, json, body, ai })`.
- Module máy chủ ở gốc repo, mỗi tính năng một tệp: `socinai.js` (sổ lệnh `TOOLS`, model, cổng MCP), `socincode.js` (Socin Code), `socinroles.js` (vai Điều phối/Thợ/Thư ký, `delegate_task`), `socinworktree.js`, `socinflow.js` (Flow, Agent), `socinproject.js`, `socinthreads.js`, `socinci.js`, `socinterminal.js`, `station.js`, `vps.js`…
- `public/*core.js`: hàm thuần dùng chung cho cả trình duyệt và máy chủ (`aicore.js`, `codecore.js`, `rolecore.js`, `tiercore.js`…). Logic mới nên đặt ở đây để test được.
- `public/studionav.js`: thanh trái dùng chung. Trang mới phải khai báo ở mảng `MAIN` hoặc `TOOLS` trong tệp này và nạp `<script src="/studionav.js">`.
- `plugins/<id>/socin-plugin.json`: plugin đi kèm (tên lệnh, quyền, trang UI). Lệnh của plugin phải có trong sổ lệnh.
- Dữ liệu người dùng ở `<workspace>/socin-studio/` (mặc định `~/TestHubWorkspace`), không bao giờ nằm trong repo. `config.json` bị `.gitignore`.

## Thêm lệnh cho trợ lý (sổ lệnh)
- Lệnh của `socinai.js` nằm trong mảng `TOOLS`; module khác gọi `ai.register([...])`. Mỗi lệnh có `name`, `title`, `description`, `inputSchema`, `access`, `plugin`, `run`.
- Mức `access`: `read` (tự chạy), `edit` (cần quyền Xem và thao tác), `files` (luôn hỏi người dùng, cho phép đặt "Luôn cho phép"), `paid` (tốn tiền, luôn hỏi). Lệnh nguy hiểm (chạy shell, gộp code, xoá, gửi ra ngoài) dùng `files` kèm `noAlways: true` để luôn hỏi, và `gateway: false` nếu không được gọi qua cổng MCP (như `terminal_run` trong `socinterminal.js`). Kiểm quyền ở máy chủ (`callTool`, `AI.decide`), không tin trình duyệt.
- Lệnh ví (S Xpub, gom tiền) không bao giờ vào sổ lệnh hay cổng MCP.
- Socin Code có mức riêng trong `public/codecore.js`: `read`, `query`, `edit`, `run`.

## Test
- Mỗi module có tệp test cùng tên ở gốc: `node codetest.js`, `node rolestest.js`, `node socinaitest.js`, `node termtest.js`… Không có `npm test` ở repo này; chạy test của module bạn sửa và của module gọi tới nó.
- Test không cần mạng (Socin, MCP, Ollama, GitHub đều giả lập), tự lấy cổng trống qua `testport.js` nên chạy song song được. Test dùng thư mục tạm (`fs.mkdtempSync`) như các test sẵn có, không ghi vào thư mục nhà thật.
- Sửa `desktop/`: `cd desktop && node desktoptest.js`. Sửa giao diện: mở trang thật và chụp màn hình nếu có thể.
- Không tắt, bỏ qua hay nới test để cho qua.

## Quy tắc làm việc
- Trả lời, commit, PR bằng tiếng Việt. Làm trên nhánh, mở PR nháp, không push thẳng `main`.
- Tính năng mới: ghi một mục ngắn trong `README.md` (mã ở đâu, test nào). Ảnh chụp đặt ở `docs/`.
- Không đọc hay gửi `.env`, khoá, token cho AI. Khoá lưu ở workspace với mode 600 và không trả về trình duyệt.
- Giữ các chốt an toàn sẵn có của Socin Code: không ra ngoài thư mục dự án (kể cả qua symlink), không ghi vào `.git`, gộp code của thợ luôn hỏi người dùng.
- Sau khi merge, phần không nội bộ cần chép sang repo Socin công khai. Không chép `AGENTS.md`/`CLAUDE.md` này sang đó (Socin có bản riêng), và không chép tính năng ví, S Game, Đất cổ tích, `desktop/`.
