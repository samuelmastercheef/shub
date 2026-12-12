# S Hub · Socin Studio

Mở S Hub là vào **Socin Studio**: trò chuyện với trợ lý **Socin AI** để vận hành cả hệ sinh thái Socin (mở app, kiểm thử repo, triển khai VPS, Zoom worker, S Remote, S Draw, Socin trên web, plugin MCP). Trang **Ứng dụng** (`/apps.html`) vẫn là S Hub như cũ để mở từng công cụ: S Build Hub, S Test Hub, S VPS và các app khác (S Chat, S VPN, S Clean). **S Terminal** (thay app Terminal Socin cũ) nay chạy ngay trong Studio, ở nhóm Công cụ.

## Socin Studio
- **Bố cục gọn (học cách bố trí của Claude / Claude Code):** thanh trái tối giản dùng chung cho Trò chuyện, Socin Code, Trình duyệt, Máy trạm (3 mục chính Trò chuyện / Dự án / Socin Code, các công cụ ít dùng gom vào nhóm **Công cụ**, nút thu gọn thanh trái); khung chat ở giữa, ô nhập ở dưới với nút gửi tròn, chế độ và model; lệnh hiện thành một dòng gọn; thẻ xin phép nằm ngay trên ô nhập; bảng **Ngữ cảnh** tóm tắt trước, văn bản đầy đủ gập lại. Trò chuyện trong dự án có **cột dự án bên phải** như Claude: luồng của dự án kèm trạng thái (đang làm, chờ bạn, xong, lỗi), các cuộc trò chuyện, tóm tắt kiến thức; bấm để mở, ẩn/hiện bằng nút **Dự án** trên đầu. Bấm một luồng ở cột phải thì **chat luồng song song** ngay trong cột đó (khung chính vẫn trò chuyện bình thường): xem tiến trình, Cho phép/Từ chối, nhắn tiếp, ↗ mở to. Màu trạng thái: vàng đang chạy, cam đang chờ bạn, xanh xong, đỏ lỗi. Nút **Luồng mới** (thanh trái và cột dự án) mở một cuộc trò chuyện riêng trống như Claude: tin nhắn đầu tạo luồng chạy song song, nhắn tiếp ngay trong luồng. Socin Code có thanh kế hoạch trên ô nhập (như danh sách việc của Claude Code). Mã: `public/studionav.js`, `public/studio.css`. Ảnh trước/sau: `docs/socin-studio/giao-dien-gon/`.
- **Giao diện như Chat thiết kế của S Draw:** danh sách cuộc trò chuyện (tìm, ghim, đổi tên, xoá), gõ `/` chọn lệnh, nút **Lệnh** xem mọi lệnh theo nhóm, khối lệnh bấm để xem tham số và kết quả, thẻ **xin phép** cho lệnh thay đổi lớn (triển khai VPS, sao lưu, tạo bài nháp Socin, lệnh MCP phá huỷ), ô **Quyền** (Chỉ xem / Xem và thao tác / Đầy đủ), đính kèm ảnh. App mở từ chat hiện ở **khung bên** cạnh cuộc trò chuyện.
- **Dự án (ngữ cảnh kiểu Claude):** hướng dẫn, trí nhớ, tệp, artifacts (xem mục Dự án, luồng, định kỳ bên dưới); cuộc trò chuyện trong dự án luôn gửi kèm ngữ cảnh đó. Nút **Ngữ cảnh** trên đầu chat cho xem đúng những gì trợ lý nhận.
- **Model** (nút dưới khung chat): *Tự động* (AI Socin khi có mạng, mất mạng thì model trên máy), *chỉ AI Socin*, *chỉ trên máy*. AI Socin dùng nhà cung cấp admin đã cài ở Socin → Cài đặt → AI (Claude, Gemini, OpenAI), khoá nằm trong admin Socin, không dùng `.env`. Model trên máy: Ollama, mặc định **Qwen3.5 4B** (tải ~3,4 GB, ~6 GB RAM); lần đầu bấm **Cài Ollama** (Homebrew, không có thì mở trang tải) rồi **Đồng ý tải**. Dùng chung Ollama với S Draw nên model không tải hai lần. Không có model nào thì vẫn có bộ hiểu lệnh ("mở S VPS", "bật zoom worker", `/vps_servers`...).
- **Đăng nhập tài khoản Socin hoặc offline:** đăng nhập bằng địa chỉ + khoá S Creator (dùng chung với S Creator, Zoom worker, S Remote) để có AI Socin, lệnh Socin (tài khoản MXH, bài nháp, máy từ xa) và kho plugin mới nhất. Không đăng nhập vẫn dùng được với model trên máy.
- **Plugin & kết nối:** kho plugin Socin (S Draw, Blender, Figma, GitHub, Playwright, Context7, Thư mục, Bộ nhớ, Đọc trang web...; khi offline dùng bản có sẵn), dịch vụ Store Socin, máy chủ MCP đã kết nối (bật/tắt/thử/gỡ, thêm máy chủ HTTP hoặc stdio). S Draw có sẵn: S Hub tự dò cổng MCP của S Draw khi S Draw bật "Cho AI kết nối". Mã khoá máy chủ MCP lưu trên máy (mode 600), không trả về trình duyệt.
- **Cổng MCP của S Hub** (mặc định tắt): cho Claude Desktop, Cursor, Claude Code, Windsurf, VS Code gọi vào các ứng dụng Socin. HTTP `http://127.0.0.1:<cổng>/mcp` + `Authorization: Bearer`, hoặc stdio qua `mcp-stdio.js` (nút **Thêm vào Claude Desktop**, file cấu hình không chứa mã khoá). Ba mức quyền; lệnh ví (S Xpub, gom tiền) không bao giờ có trong sổ lệnh.
- **Mã giao diện** (`uiauth.js`, test `uiauthtest.js` + `socinaitest.js`): xem/đổi cổng MCP (`/api/ai/gateway*`) và thêm, bật tắt, gỡ máy chủ MCP cần mã ở `<workspace>/socin-studio/ui-key` (mode 600). App desktop và `start.command` mở trang kèm `?k=<mã>`, server đặt cookie `socin_ui` (HttpOnly, SameSite=Strict) rồi bỏ `k` khỏi địa chỉ. Chương trình khác trên máy, kể cả AI đang nối qua cổng MCP, không tự nâng quyền cổng hay đọc mã khoá cổng được. Mở tay `127.0.0.1:4777` không có cookie thì mục Cổng MCP báo cần mở lại từ app; `node server.js` in sẵn địa chỉ có mã.
- **Chú thích lệnh MCP** (`public/aicore.js` `toolHints`, test `hinttest.js`): mỗi lệnh khai đủ `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` theo hành vi thật (ví dụ `vps_deploy`, `desktop_click` có thể phá huỷ); cổng MCP trả đúng 4 chú thích, model không nhận trường này. Thêm lệnh mới thì khai chú thích và thêm một dòng vào bảng trong `hinttest.js`.
- **Không ghép đầu vào vào lệnh shell** (`syscmd.js`, test `syscmdtest.js`, `selftest.js`): S Test Hub gọi `git` với URL và nhánh là tham số riêng (trước đây URL có dấu nháy chạy được lệnh chèn); tìm chương trình trong PATH, `gh auth token`, quét cổng `lsof` gọi thẳng chương trình. Shell chỉ còn ở lệnh cố định của Test Hub (npm/pip/go) và lệnh mở app người dùng tự đặt trong `config.json`.
- **Trả lời chạy chữ dần** (học ý tưởng từ LibreChat/LobeChat, mã tự viết): chữ hiện ngay khi model viết, cả AI Socin lẫn model trên máy, ở Trò chuyện và Socin Code. Bấm nút vuông hoặc Esc để dừng: huỷ luôn yêu cầu tới model, giữ phần chữ đã có. `/api/ai/llm/chat` và `/api/ai/socin` nhận `stream: true`, trả NDJSON (`{d}` từng đoạn, dòng cuối `{done:true,...}`); AI Socin cần social 0.179.0 trở lên, bản cũ tự quay về trả một lần. Mã: `streamPost`, `ollamaStreamAcc`, `liveVisible` trong `public/aicore.js`; `streamOut`, `readLines` trong `socinai.js`. Ảnh: [docs/socin-studio/chu-chay-dan/](docs/socin-studio/chu-chay-dan/). Test: `node streamtest.js`.
- **Sửa, hỏi lại, rẽ nhánh, nén hội thoại** (kiểu Claude, học ý tưởng LibreChat/LobeChat): rê chuột lên câu đã gửi → **Sửa** (Enter gửi, Esc huỷ); **Hỏi lại** tạo câu trả lời mới. Cả hai giữ phần cũ thành phiên bản, chuyển bằng ‹ 1/2 › dưới câu hỏi (phiên bản lồng nhau được giữ). **Rẽ nhánh** mở cuộc trò chuyện mới chứa phần hội thoại tới câu trả lời đó. Hội thoại dài tự nén trước khi hỏi: thư ký (model trên máy; không có thì tóm tắt thô) tóm tắt phần cũ theo ngưỡng token trong Vai trò model, model chỉ đọc tóm tắt + phần gần đây, màn hình vẫn giữ đủ và có vạch "Đã nén N tin" bấm xem tóm tắt. **Ngữ cảnh → Nén ngay / Bỏ nén**. Mã: `public/convcore.js` (`fork`, `switchVersion`, `branchOut`, `forModel`), `compressPrompt(old, 'chat')` + `/api/roles/compress { kind: 'chat', force }`. Ảnh: [docs/socin-studio/sua-nhanh-nen/](docs/socin-studio/sua-nhanh-nen/). Test: `node convtest.js`.
- **Duyệt quyền theo từng lệnh** (học ý tưởng LibreChat): thẻ hỏi quyền có **Cho phép / Cho phép trong cuộc này / Luôn cho phép lệnh này / Từ chối / Chặn lệnh này**. Bảng **Lệnh** có ô chọn cho mỗi lệnh: Hỏi mỗi lần (mặc định), Luôn cho phép (lưu ở máy), Chặn; có nút đặt lại. Lệnh tốn phí và lệnh cần hỏi mỗi lần không đặt "luôn cho phép" được. Chặn được kiểm ở máy chủ nên áp cả cho cổng MCP, Flow và Agent. Lưu ở `socin-studio/library.json` (`toolPolicy`), "cho phép trong cuộc này" lưu theo cuộc trò chuyện (`grants`). Mã: `decide`, `canAlways` trong `public/aicore.js`; `POST /api/ai/policy`. Test: `node policytest.js`.
- **Xem trực tiếp HTML, SVG, sơ đồ Mermaid, thành phần React**: khối mã trong câu trả lời có thanh **Xem trước / Lưu thành artifact / Sao chép**; artifact thêm loại `mermaid`, `react`. Bản xem chạy trong iframe `sandbox="allow-scripts"` (không cùng nguồn gốc với Studio, không đọc được khoá hay dữ liệu). Mermaid 11.4.1 và React 18.3.1 + Babel tải từ CDN (cần mạng; mất mạng thì hiện mã gốc kèm lời báo). Mã: `public/artview.js`. Test: `node artviewtest.js` (đặt `ARTVIEW_CDN_DIR` tới thư mục gói npm đã giải nén để thử Mermaid/React thật).
- **Trí nhớ về bạn** (học ý tưởng LobeChat và Claude): những điều lâu dài về người dùng, chung cho mọi cuộc trò chuyện, chia nhóm Về bạn / Sở thích & cách làm / Đang làm / Điều cần nhớ. Thư ký (model trên máy) tự rút sau mỗi 3 câu hỏi; trợ lý ghi khi được nhờ "nhớ giúp" (lệnh `user_memory`); người dùng xem, sửa, ghim, quên ở **Ngữ cảnh → Trí nhớ về bạn → quản lý**. Mỗi lượt chỉ gửi kèm điều ghim và điều khớp câu hỏi. Không lưu mật khẩu, khoá, OTP, số thẻ. Lưu ở `socin-studio/memory.json`. Mã: `public/memcore.js`, `socinmemory.js` (`/api/memory/*`). Test: `node memtest.js`.
- **Nhóm agent** (học ý tưởng LibreChat/LobeChat): menu **Agent → Nhóm agent**, 4 chế độ: **Lần lượt** (dây chuyền), **Song song** (rồi tổng hợp), **Làm – duyệt** (làm lại theo góp ý tới khi đạt, tối đa N vòng), **Tranh luận** (phản biện nhiều vòng rồi chốt). Người tổng hợp / duyệt là một agent hoặc model chung. Lệnh lớn của các agent chạy song song xếp hàng hỏi từng cái. Trong chat: `list_agent_groups`, `ask_agent_group`, `create_agent_group`. Lưu ở `socin-studio/agent-groups.json`. Mã: `public/groupcore.js`, `execGroup` trong `socinflow.js`. Test: `node grouptest.js`.
- Ảnh đợt 2: [docs/socin-studio/dot-2/](docs/socin-studio/dot-2/).
- Dữ liệu ở `<workspace>/socin-studio/` (cuộc trò chuyện, dự án, cấu hình model, máy chủ MCP, cổng MCP). Mã: `socinai.js` (sổ lệnh, model, cổng MCP), `mcpclient.js`, `mcp-stdio.js`, `public/aicore.js` (lõi dùng chung), `public/chat.*`. Phía Socin: PR repo social (`POST /api/integration/creator/ai/agent`, `/plugins`, `/me`). Test: `node socinaitest.js`.

## Dự án, luồng, định kỳ (ngữ cảnh kiểu Claude)
- **Dự án** có Hướng dẫn, Trí nhớ (AI tự ghi, bạn sửa được), Tệp (PDF, Word, PowerPoint, trang web; cắt đoạn cha-con, nhúng trên máy bằng Ollama, tìm kiếm lai từ khoá + ngữ nghĩa, trích nguồn), Artifacts (tài liệu, trang HTML, mã có phiên bản, xem trước, so khác biệt, khôi phục). Chat, luồng, Socin Code và Agent đều nạp ngữ cảnh gọn này (2.400 ký tự cho Qwen 4B).
- **Luồng:** việc lớn chạy song song ở server, trạng thái đang làm / chờ bạn / xong / lỗi, kết quả báo về khung chính, tin nhắn mới tự nhận diện thuộc luồng nào.
- **Định kỳ:** hằng ngày, hằng tuần, mỗi giờ, mỗi N phút, cron cho một yêu cầu, flow hoặc agent; mỗi lần chạy là một luồng.
- **Agent trong chat:** `create_agent` tạo bằng lời, `@tên agent` để gọi, trợ lý tự gọi `ask_agent`.
- **Nhập từ AI khác:** Dự án → 📥 Nhập từ AI khác, đọc file xuất của Claude, ChatGPT, Gemini (Takeout) hoặc dán tay; xem trước, chọn mục, ẩn khoá/mật khẩu, rồi thành dự án Socin (hướng dẫn, tệp, trí nhớ, luồng). Test: `node importtest.js`.
- Chi tiết thiết kế: [docs/socin-studio/ngu-canh-du-an.md](docs/socin-studio/ngu-canh-du-an.md). Test: `node projtest.js`.

## Socin Code (lập trình kiểu Claude Code)

Mở ở thanh trái Socin Studio → **Socin Code** (`/code.html`). Chọn một thư mục dự án (hoặc clone repo GitHub), rồi giao việc bằng lời: agent đọc mã, tìm, sửa file, chạy lệnh terminal, dùng git, ghi kế hoạch.

- Lệnh của agent: `list_files`, `read_file`, `search`, `edit_file`, `write_file`, `run_command`, `git_status`, `git_diff`, `git_log`, `git_commit`, `todo_write` (`socincode.js`).
- Ba chế độ: **Kế hoạch** (chỉ đọc, đề xuất), **Hỏi trước** (mặc định: sửa file và chạy lệnh đều hiện diff/lệnh để duyệt), **Tự sửa file** (tự sửa, chạy lệnh vẫn hỏi). Lệnh chỉ đọc (`git status`, `ls`, `cat`...) tự chạy. Server kiểm tra quyền lần nữa, không tin trình duyệt.
- Mỗi lần sửa có diff và nút **Hoàn tác**; bảng bên: Thay đổi (git diff), Kế hoạch, File, Ngữ cảnh.
- An toàn: không ra ngoài thư mục dự án (kể cả qua symlink), không ghi vào `.git`, không đọc `.env`/khoá gửi cho AI, API chỉ nhận JSON từ trang local.
- Ghi nhớ dự án: tự đọc `SOCIN.md` (hoặc `AGENTS.md`, `CLAUDE.md`); `/init` để agent tạo. Lệnh nhanh: `/explain`, `/review`, `/test`, `/commit`, `/clear`, `/diff`; `@file` chèn file; `!lệnh` chạy lệnh không cần model.
- Model: dùng chung nút Model của Studio (AI Socin hoặc Ollama trên máy, lời nhắc riêng cho lập trình). Dữ liệu ở `<workspace>/socin-studio/code*.json`, bản lưu hoàn tác ở `code-snaps/`.
- Test: `node codetest.js`.

### Điều phối 3 tầng (Điều phối → Thợ → Kiểm định)
- **Tầng 1 Điều phối**: agent Socin Code (Claude) lập kế hoạch, chia gói không chồng file, giao bằng `delegate_task`. Ở chế độ Kế hoạch vẫn đọc được mã và CSDL.
- **Tầng 2 Thợ**: jcode/Codex chạy trong **worktree git riêng** (nhánh `socin/tho-<id>` ở `<workspace>/socin-studio/worktrees/`), thư mục dự án không đổi cho tới khi gộp. `scope` (vd `["src/ui"]`) là phạm vi được sửa: file sửa ngoài phạm vi bị trả lại trước khi commit vào nhánh của thợ. `tasks` (tối đa 4 gói, phạm vi không chồng nhau) cho các thợ chạy **song song**. `node_modules`/`.venv` của dự án được nối sang worktree (không commit).
- **Phạm vi của thư mục**: bảng **Thợ** → *Phạm vi được sửa* (mỗi dòng một thư mục/file). Agent chính sửa ngoài phạm vi bị chặn ở máy chủ; thợ không ghi `scope` thì dùng phạm vi này.
- **Kiểm định trước khi gộp**: `list_workers` (id → diff), chạy test, rồi `apply_worker` (`apply` áp diff vào thư mục dự án, chưa commit; chồng với thay đổi đang có thì không đụng gì và báo; `discard` xoá worktree + nhánh). Gộp luôn hỏi người dùng, kể cả chế độ Tự sửa file. Bảng **Thợ** có nút Xem diff / Gộp / Bỏ.
- **CSDL chỉ đọc**: `db_query` chạy một câu SELECT/WITH/EXPLAIN/SHOW/PRAGMA đọc trên SQLite (`sqlite3 -readonly`, không có thì `node:sqlite` chỉ đọc) hoặc Postgres (`psql`, `BEGIN READ ONLY` + `default_transaction_read_only=on`, mật khẩu qua biến môi trường). Câu ghi, nhiều câu, CTE xoá, `SELECT INTO`, hàm đọc file bị chặn trước khi chạy; tối đa 200 dòng; luôn hỏi người dùng. Gắn CSDL ở bảng **Thợ** → *CSDL chỉ đọc* (lưu `socin-studio/code-db.json` mode 600). Nên dùng tài khoản DB chỉ có quyền đọc.
- **Kiểm định PR tự động**: Socin CI soát diff mỗi PR và báo dấu kiểm riêng **Socin Kiểm định**, xem [docs/socin-studio/socin-ci.md](docs/socin-studio/socin-ci.md#kiểm-định-pr-tầng-3).
- Mã: `public/tiercore.js` (phạm vi, SQL chỉ đọc, soát diff, hàm thuần), `socinworktree.js`, `delegate` trong `socinroles.js`, `db_query`/`list_workers`/`apply_worker` trong `socincode.js`, `review` trong `socinci.js`. Test: `node tiertest.js`, `node citest.js`.

### Vai trò model: Claude điều phối, model trên máy làm thư ký, lõi khác làm thợ phụ
- **Điều phối** (mặc định AI Socin, tức Claude do admin cài; dự phòng Gemini rồi model trên máy): hiểu yêu cầu, sửa mã nhiều bước, quyết định giao việc.
- **Thư ký** (Ollama trên máy, miễn phí): tóm tắt phần lịch sử cũ trước khi gửi cho Điều phối (đỡ token, màn hình vẫn giữ đủ lịch sử), ghi **nhật ký dự án** (xong / dở / rủi ro) ở `<workspace>/socin-studio/journal/` để đọc được cả khi mất mạng.
- **Thợ phụ**: Gemini (khoá Google AI Studio riêng, có gói miễn phí), [jcode](https://github.com/1jehuang/jcode) (MIT), [Codex](https://github.com/openai/codex) (Apache-2.0, cần đăng nhập ChatGPT hoặc khoá API của chính người dùng), model trên máy. Điều phối gọi lệnh `delegate_task` để giao việc trọn gói; luôn hỏi người dùng trước. jcode/Codex tự sửa file trong thư mục dự án (`jcode run --json`, `codex exec -o`), xong báo file đổi theo git; Gemini/model trên máy chỉ trả mã đề xuất.
- **Mất mạng:** kiểm tra mạng 15 giây một lần và ngay khi AI Socin rớt; mọi vai chuyển sang model trên máy, jcode tự dùng Ollama, Codex chỉ chạy nếu bật `--oss`. Có mạng lại thì quay về như cũ.
- Cài đặt ở nút **Model** trong Socin Code → **Vai trò model** (chọn lõi cho từng vai, khoá Gemini, sổ token 7 ngày). Dữ liệu: `roles.json`, `roles-keys.json` (mode 600), `roles-usage.json`. Mã: `public/rolecore.js` (hàm thuần), `socinroles.js` (`/api/roles/*`). Test: `node rolestest.js`.
- **Dự phòng khi lõi lỗi:** lõi vừa lỗi được cho **tạm nghỉ** để lượt sau dùng ngay lõi kế (mất kết nối/quá tải 1 phút tăng dần tới 15 phút, hết hạn mức 10 phút, khoá sai/chưa đăng nhập 30 phút; lỗi do yêu cầu không tính). Có mạng lại thì lõi đám mây nghỉ vì mất kết nối được thử lại ngay. Khung **Vai trò model** hiện lõi đang nghỉ, 5 lần chuyển gần nhất (`roles-switches.json`, giữ 50) và nút **Thử lại ngay**. Khung chat chuyển sang model trên máy cả khi AI Socin hết hạn mức (429) hoặc quá tải (5xx); AI Socin đã tự chuyển nhà cung cấp phía máy chủ (social ≥ 0.189.0) thì nhãn lõi hiện model dự phòng. Mã: `failClass`, `noteFail`, `byHealth` trong `public/rolecore.js`, `socinroles.js`. Test: `node rolestest.js`.

### Tìm và học từ bên ngoài (Socin Studio)
- **Tìm web tự động:** AI tự gọi `web_search` khi câu hỏi cần thông tin mới (tin tức, giá, tỷ giá, phiên bản, sự kiện gần đây), không cần bật từng lần; ngữ cảnh có dòng ngày giờ để model biết lúc nào kiến thức đã cũ. Nguồn **Tự động** (mặc định): máy chủ Socin trước nếu đã đăng nhập và admin bật Socin → Cài đặt → 🔎 Tìm web (Brave, Tavily, SearXNG; cần Socin 0.174.0), không được thì tìm ngay trên máy (`websearch.js`, mặc định DuckDuckGo bản HTML không cần khoá; hoặc khoá Brave/Tavily riêng, SearXNG tự host). Đổi ở nút **Model → Tìm web** (Tự động / Chỉ qua Socin / Chỉ trên máy, nút Thử tìm); cấu hình `websearch.json` mode 600, không dùng `.env`. Model nhỏ trên máy luôn có `web_search` và `web_read` trong 40 lệnh. Lệnh `web_read` tải trang công khai về máy này và đọc thành chữ (link GitHub tự đổi sang bản chữ thô, chặn địa chỉ nội bộ, trang dài đọc tiếp bằng `start`). Câu trả lời ghi nguồn `[1](địa chỉ)`, dưới câu trả lời có dòng chip **🌐 Nguồn**. Dùng được trong chat, chat máy trạm, Agent và Flow (cùng sổ lệnh).
- **Học thêm có duyệt:** nút **📚 Đề xuất lưu** dưới câu trả lời nhờ AI soạn đề xuất tri thức kèm `sources` (trang đã đọc). Lệnh `knowledge_propose` luôn hiện thẻ xin phép; đề xuất vào hàng chờ, admin Socin duyệt thì mở PR lên GitHub. AI không tự lưu.
- **Nhập agent/skill từ link:** menu Agent → ô **Nhập từ link** (SKILL.md hoặc thư mục skill trên GitHub, gist, trang mẫu prompt). Socin đọc frontmatter (`name`, `description`, `allowed-tools`), chỉ giữ lệnh Socin có thật (WebSearch → `web_search`, Read → `files_list`…), báo lệnh bị bỏ, nhờ AI chọn thêm lệnh khi skill không ghi, cảnh báo nội dung lạ (bảo bỏ qua hướng dẫn, đòi khoá, chạy script tải về; khi đó ép quyền Chỉ xem). Ra bản nháp, bấm **Lưu agent** mới lưu; nút **📚 Gửi vào thư viện skill** gửi vào kho tri thức chờ duyệt. Trong chat có lệnh `import_agent_from_link` (chỉ trả bản nháp, đồng ý thì `create_agent`).
- Mã: `socinlearn.js`, `websearch.js`, lệnh trong `socinai.js` và `socinflow.js`. Test: `node learntest.js`, `node websearchtest.js`. Ảnh: `docs/socin-studio/hoc-ben-ngoai/`.

### Kiểm tra SEO không cần khoá API (Socin Studio)
- Ba lệnh chỉ đọc, chạy trên máy, không cần đăng nhập Socin hay khoá Google: `seo_page_check` (kiểm tra một trang: tiêu đề, mô tả, H1, canonical, noindex, HTTPS, ảnh thiếu alt, liên kết, địa chỉ, Open Graph, JSON-LD), `seo_schema` (dựng JSON-LD LocalBusiness/Organization/Product/Article/FAQPage/BreadcrumbList/WebSite, báo trường thiếu), `seo_sitemap` (robots.txt, sitemap index, .gz, bot AI bị chặn, URL lạc tên miền).
- Mã đo và trả số liệu, model chỉ giải thích, nên model trên máy (Qwen 4B) dùng được; audit cả website, lên kế hoạch thì để Claude. Skill hướng dẫn nằm trong kho tri thức Socin (`skills/content/seo-*.md`, repo social).
- Ngưỡng và danh sách kiểm tra chuyển ý từ [claude-seo](https://github.com/AgriciDaniel/claude-seo) (MIT, ghi chú bản quyền ở đầu `socinseo.js`), viết lại bằng JavaScript không thư viện ngoài. Không chạy JavaScript của trang; chặn địa chỉ nội bộ.
- Mã: `socinseo.js`, lệnh trong `socinai.js`. Test: `node seotest.js`.

## Trình duyệt (tiện ích Socin cho Chrome/Edge)

Mở thanh trái → **Trình duyệt** (`/browser.html`). Tiện ích `extension/socin-browser` (Manifest V3) giống Claude in Chrome: giao việc bằng lời, Socin AI đọc trang, bấm, gõ, điền form, chuyển trang, lấy dữ liệu (bảng, danh sách) ra CSV hoặc gửi vào Studio thành artifact.

- **Cài:** `chrome://extensions` → Chế độ nhà phát triển → Tải tiện ích đã giải nén → chọn `extension/socin-browser`. Ghép với Studio bằng mã 6 ký tự (Trình duyệt → Tạo mã ghép), hoặc đăng nhập Socin trực tiếp trong tiện ích.
- **Studio gọi trình duyệt:** trợ lý chat, Agent, Flow và AI khác qua cổng MCP có lệnh `browser_task` (việc nhiều bước, trả chữ + CSV), `browser_read`, `browser_extract`, `browser_open`, `browser_tabs`, `browser_click`, `browser_type`, `browser_fill`, `browser_status`. Tiện ích giữ một yêu cầu chờ việc (long-poll) tới Studio, không mở cổng.
- **An toàn:** xin phép từng trang; gửi form, đăng, mua, thanh toán, xoá, chuyển tiền luôn hỏi trước (kể cả việc Agent/Flow giao); Facebook, Messenger, Instagram, Threads, LinkedIn, Zalo chỉ đọc và soạn sẵn ("Chép + mở nhóm" để tự đăng); không đọc/điền mật khẩu, OTP, số thẻ; chữ trong trang là dữ liệu, không phải lệnh; viền + nút Dừng trên trang. Studio chỉ nhận Origin `chrome-extension://` ở các đường `/api/browser/` dành riêng và bắt buộc khoá `sbx_…` (lưu bản băm, mode 600).
- Mã: `socinbrowser.js`, `public/browser.html`, `public/browserui.js`, `extension/socin-browser/` (chi tiết trong README của tiện ích). Tự đăng ký tài khoản: hồ sơ tự điền, CAPTCHA để người dùng tự bấm, mail xác minh qua IMAP (`socinmail.js`). Test: `node browsertest.js`, `node signuptest.js`, `node extension/socin-browser/test/e2e.js` (Chromium thật).

## S Terminal (terminal ngay trong Studio)

Thanh trái → **Công cụ → S Terminal** (`/terminal.html`), thay app "Terminal Socin" riêng trên Mac (mục cũ trong config.json tự chuyển sang trang mới).
- Nhiều phiên (thẻ, bấm đúp để đổi tên), mỗi phiên nhớ thư mục; `cd` trong lệnh được giữ cho lệnh sau. ↑↓ xem lệnh cũ, Ctrl+C dừng, Ctrl+L xoá màn hình.
- Lệnh đang chờ nhập (y/n, câu hỏi) thì gõ chữ rồi Enter để gửi vào lệnh. Nút **Dừng** dừng cả nhóm tiến trình.
- **Lệnh nhanh** bên phải sửa được (mỗi dòng `Nhóm | Tên | lệnh`), lưu ở `<workspace>/socin-studio/terminal.json`.
- AI: `terminal_run` chạy lệnh ở phiên "Socin AI", **luôn hỏi trước từng lệnh** (không có "Luôn cho phép"), không chạy sudo, có giới hạn thời gian; `terminal_read` đọc output gần đây. Hai lệnh này không mở qua cổng MCP. Plugin `plugins/terminal`.
- Mỗi lệnh chạy riêng bằng shell của máy (zsh/bash, đăng nhập), không cần gói native; không hợp với chương trình toàn màn hình (vim, top) hay lệnh hỏi mật khẩu.
- Mã: `socinterminal.js`, `public/terminal.html`, `public/terminalui.js`. Test: `node termtest.js`.

## Điều khiển ứng dụng máy tính (agent-desktop)

Tuỳ chọn, mặc định **tắt**. Bật ở **Plugin & kết nối → Điều khiển ứng dụng máy tính**. Studio gọi [agent-desktop](https://github.com/vercel-labs/agent-desktop) (Vercel Labs, Apache-2.0, miễn phí, chạy offline) để đọc và thao tác ứng dụng trên máy qua cây trợ năng của hệ điều hành (macOS AX, Windows UI Automation, Linux AT-SPI), không chụp màn hình. agent-desktop không có model: model của Studio (Claude điều phối hoặc Ollama) quyết định.

- **Cài:** nút "Cài agent-desktop" chạy `npm install agent-desktop@1` vào `<workspace>/socin-studio/agent-desktop` (không cần quyền admin), hoặc tự cài `npm i -g agent-desktop` / `brew install agent-desktop`. macOS: cấp quyền Trợ năng (Accessibility) cho Socin Studio (nút "Cấp quyền").
- **Lệnh:** đọc `desktop_status`, `desktop_apps`, `desktop_windows`, `desktop_snapshot` (chạy ngay); thao tác `desktop_click`, `desktop_type`, `desktop_press`, `desktop_scroll`, `desktop_launch` hỏi người dùng **mỗi lần**, không có "Luôn cho phép". Dùng được trong chat, luồng, Agent, Flow, Máy trạm; tắt thì model không thấy lệnh.
- **An toàn:** không điều khiển Facebook/Messenger (cả cửa sổ có tên Facebook), trình duyệt và Zalo (việc web dùng tiện ích trình duyệt Socin), trình quản lý mật khẩu, Keychain; không gõ vào ô mật khẩu/OTP/số thẻ; chữ gõ đi qua stdin; ref chỉ nhận từ lần chụp của Studio; không gửi phím tắt nguy hiểm (`--force`). Cổng MCP của S Hub cho AI bên ngoài không liệt kê và không chạy lệnh `desktop_*`.
- Mã: `socindesktop.js` (`/api/desktop/*`), khung trong `public/chat.js`. Cấu hình `desktop.json` (mode 600). Test: `node desktoptest.js` (`AGENT_DESKTOP_BIN=… node desktoptest.js` để thử thêm bản thật).

## Máy trạm (chat với Studio này từ máy khác)

Mở thanh trái → **Máy trạm** (`/station.html`). Máy này thành máy trạm: từ laptop, điện thoại, trình duyệt khác, đăng nhập Socin (app.socin.org/station) rồi chat với Studio ở đây, giống Claude Code Remote.

- **Kết nối ra ngoài, không mở cổng:** Studio giữ một luồng SSE tới Socin để nhận việc và POST kết quả lên; mất mạng tự nối lại (lùi dần tới 60 giây, phát hiện treo sau 75 giây).
- **Chạy ở máy trạm:** vòng lặp model ↔ lệnh (AI Socin hoặc Ollama ở máy này), lệnh S Hub/Socin/MCP, Flow, Agent, Socin Code (chọn thư mục dự án đã thêm trong Socin Code). File và kết quả đầy đủ ở lại máy này; Socin chỉ nhận chữ trả lời và tóm tắt lệnh.
- **Ghép cặp một lần:** đã đăng nhập Socin thì bấm **Bật máy trạm**; chưa thì tạo mã ở Socin → Máy trạm và nhập vào đây. Khoá máy trạm (`sts_…`) lưu ở `<workspace>/socin-studio/station.json` (mode 600), tách khỏi khoá S Creator. **Gỡ ghép cặp** thu hồi khoá trên Socin.
- **An toàn:** đặt quyền tối đa cho máy khác (Chỉ xem / Xem và thao tác / Đầy đủ), bật/tắt Socin Code cho máy khác. Lệnh `files`/`paid`, sửa file, chạy lệnh, commit luôn gửi thẻ **Cho phép** về máy đang chat (15 phút không trả lời thì từ chối). Trang Máy trạm có nhật ký việc được giao và nút Dừng.
- Mã: `station.js`, `public/station.html`, `public/stationui.js`. Phía Socin: repo social `src/station/` (0.168.0). Test: `node stationtest.js`.
- **Nguồn AI cho cổng API AI của Socin** (tắt sẵn): tích **Cho Socin dùng model trên máy này làm nguồn AI**, chọn model cho dùng và số yêu cầu cùng lúc (1–4). Dự án khác gọi `app.socin.org/api/integration/ai/v1` (chuẩn OpenAI, khoá Socin cấp); Socin chuyển yêu cầu chat/nhúng xuống qua kết nối máy trạm, máy này gọi Ollama `/v1/chat/completions` hoặc `/v1/embeddings` rồi gửi kết quả lên. Không kèm lệnh, file hay dự án nào của máy. Quá số lượt cùng lúc thì báo bận để Socin chuyển dự phòng. Phía Socin: repo social 0.189.0 (Quản trị → AI & điều phối → Cổng API AI). Test trong `node stationtest.js`.

### Flow và Agent (Socin Studio)
- Menu **Flow**: thiết kế luồng công việc kéo thả, khối tròn nối đường chấm. Bước: Bắt đầu (chạy tay hoặc hằng ngày lúc HH:MM), Hỏi AI, Agent, Lệnh / app (mọi lệnh S Hub, Socin, MCP), Điều kiện (chứa chữ hoặc hỏi AI Có/Không), Chờ duyệt, Kết quả. Bấm ＋ cạnh một bước để thêm và nối bước tiếp. Biến `{{input}}` và `{{Tên bước}}`. Có 3 mẫu và nút "AI thiết kế" từ mô tả.
- Menu **Agent**: tên, vai trò, hướng dẫn, model (Tự động / AI Socin / Trên máy), mức quyền, lệnh được phép, dự án làm ngữ cảnh, flow được chạy. "AI tạo agent" từ mô tả nhu cầu. Kéo agent và kết nối (S Hub, Socin, máy chủ MCP) từ cột trái lên flow; thả kết nối lên bước Agent để cho agent dùng.
- An toàn: lệnh thay đổi lớn (`files`, `paid`) trong flow hay agent luôn dừng chờ bấm Cho phép; bước Chờ duyệt dừng chờ Duyệt / Từ chối. Quyền của flow/agent không vượt mức đã đặt.
- Trợ lý chat (và AI khác qua cổng MCP) có thêm lệnh `list_flows`, `run_flow`, `list_agents`, `ask_agent`.
- Dữ liệu ở `<workspace>/socin-studio/flows/`, `agents.json`, `runs.json`. Mã: `socinflow.js`, `public/flowcore.js`, `public/flowui.*`. Test: `node flowtest.js`.

## App cài đặt (macOS, Windows, Linux)

Socin Studio có bản app cài được trên nhiều máy, không cần Node hay `start.command`: chạy server nền, biểu tượng khay/menu bar, tự khởi động cùng máy, tự cập nhật từ GitHub Releases (có bản mới thì báo, bấm **Cập nhật** là tự tải và cài), máy trạm và đăng nhập Socin như bản thường. Tải ở [Releases](https://github.com/samuelmastercheef/shub/releases/latest). Phát hành bản mới: đẩy tag `vX.Y.Z`. Mã ở `desktop/`, hướng dẫn build/ký/tải: [docs/socin-studio/app-may-tinh.md](docs/socin-studio/app-may-tinh.md).

## Chạy
1. Cần Node 18+ và git.
2. `cp config.example.json config.json`, điền `githubToken` (hoặc chạy `gh auth login`).
3. Bấm `start.command` (Mac) hoặc `start-windows.cmd` (Windows), mở http://127.0.0.1:4777

## Giao diện
- Menu chính chỉ có **Tổng quan** và các **danh mục**; bấm vào danh mục mới hiện bảng công cụ thuộc nhóm đó (tên, mô tả, trạng thái, nút Mở). Đang ở trong công cụ thì có đường dẫn `Tổng quan › Danh mục` và nút quay lại.
  - 🚀 Dựng & kiểm thử: Socin CI, S Test Hub, S Build Hub
  - 🖥 Máy chủ & thiết bị: S VPS, S Remote, S Zoom worker
  - 🧠 Mã nguồn & AI: S GitHub, S Claude, Kho file
  - 🎮 Game & 3D: S Game
  - 🎬 Nội dung: S Creator
  - 💰 Ví & thanh toán: S Xpub, Gom tiền BEP20
  - 💻 Ứng dụng trên Mac: các app `type: "launch"` (S Chat, S VPN, S Clean)
  - 📦 Khác: công cụ tự thêm trong config.json chưa thuộc nhóm nào (chỉ hiện khi có)
  Sửa nhóm ở mảng `CATS` đầu phần script của `public/index.html`.
- Ô **Tìm công cụ** (phím `/` hoặc ⌘K) tìm theo tên, mô tả, danh mục, gõ không dấu cũng được. Mục **Dùng gần đây** nhớ 4 công cụ mở gần nhất (lưu trong trình duyệt).
- Tổng quan gồm 3 phần:
  - **Lối tắt nhanh**: mọi tính năng xếp theo danh mục, bấm là vào thẳng (ví dụ "Kiểm thử repo", "Điều khiển Windows", "Tạo xpub").
  - **Kết nối & cấu hình chung**: đăng nhập **Socin** ngay tại đây (địa chỉ + khoá S Creator, tạo ở Socin → menu Khoá S Creator), dùng chung cho S Creator, S Zoom worker, S Remote; trạng thái GitHub; công cụ cần có trên máy (Node, git, gh, Playwright, ffmpeg, Claude) và thư mục làm việc; dịch vụ nền (Zoom worker, Build Hub, số server VPS).
  - **Tổng quan**: số lần kiểm thử, lỗi, server VPS, tài khoản MXH trên Socin, kiểm thử gần đây.
- S Build Hub: tự dò app đang chạy trên máy theo tiêu đề trang "Build Hub" và nhúng vào đây. Chưa chạy thì S Hub tự khởi động: nó tìm chỗ cài theo thứ tự thư mục đã chọn trên giao diện → `buildHubDir` trong config.json → các chỗ hay đặt (`~/SPrimeBuilds/build-hub`, `~/sprime-build-hub`, `~/sbuildapp`…) → `S Build Hub.app` trong Applications. Không tìm thấy thì màn S Build Hub có ô để dán thư mục (hoặc file `.app`), S Hub nhớ cho lần sau. Nhật ký khởi động ở `<workspace>/buildhub.log`. Vẫn có thể tự điền `url` và `startCommand` trong config.json. Test: `node buildhubtest.js`.
- Socin CI: CI riêng thay GitHub Actions cho mọi repo, một token, báo xanh/đỏ lên GitHub. Xem [docs/socin-studio/socin-ci.md](docs/socin-studio/socin-ci.md).
- S Test Hub: tích hợp sẵn (lint, build, test, bảo mật, giao diện).
- App khác: bấm là mở app trên máy bằng lệnh `command` trong config.json (sửa tên app cho đúng).

Test giao diện đầy đủ cần: `npm i playwright && npx playwright install chromium`.
Chỉ nghe ở 127.0.0.1. Kết quả lưu ở ~/TestHubWorkspace/reports/.

## S VPS (quản lý VPS)
- Thêm server (IP, user, đường dẫn SSH key). Máy này phải ssh được vào VPS bằng key.
- **Cài Docker** (VPS mới): thẻ Docker tự kiểm tra Docker Engine + Compose plugin, RAM/swap, quyền root. Thiếu thì bấm **Cài Docker + Compose** (hỏi xác nhận trước): Ubuntu/Debian cài từ kho apt chính thức của Docker (kho chưa hỗ trợ bản OS thì dùng gói docker.io + docker-compose-v2), distro khác dùng get.docker.com; tuỳ chọn thêm 2 GB swap, bật dịch vụ, chạy thử hello-world. Không gỡ gì đang có. Tổng quan cũng báo khi VPS chưa có Docker. Tự kiểm tra: `node dockerinstalltest.js`.
- Thêm dự án: repo GitHub, nhánh, thư mục, cách chạy (PM2 / Docker Compose / systemd).
- Repo private: bấm "Deploy key", thêm khóa vào GitHub (Settings → Deploy keys, chỉ đọc).
- "Cài lần đầu / Cập nhật ngay": VPS tự clone/pull, cài thư viện, build, khởi động lại. Build lỗi thì mã tự về bản cũ.
- "Bật tự cập nhật": cài cron trên VPS, kiểm tra commit mới mỗi N phút, chạy được cả khi Mac tắt.
- Dọn rác tự động: cron hằng ngày + kiểm tra mỗi giờ (ổ >=85% dọn khẩn). Không xóa Docker volume.
- Có thể gửi kết quả qua Telegram (điền bot token + chat ID khi sửa server).
- Tự kiểm tra: `node vpstest.js` (dùng VPS giả cục bộ).

### Backup, Docker, Hệ thống (S VPS)
- **Backup:** chọn thư mục (trống = thư mục các dự án), loại trừ, dump MySQL/PostgreSQL/lệnh tùy chỉnh, Docker volume.
  Lưu trên VPS ở ~/.shub/backups (nén, checksum, tự kiểm tra đọc được). Giữ phiên bản: N bản gần nhất + 1 bản/tuần + 1 bản/tháng, bản ghim không bị xóa.
  Có: xem nội dung, kiểm tra toàn vẹn, tải về Mac (kiểm tra checksum), giải nén thử, khôi phục đè (tự backup an toàn trước), ghim, xóa.
  Backup tự động bằng cron trên VPS; tuỳ chọn tự đồng bộ bản mới về Mac mỗi 30 phút khi S Hub đang mở. Mỗi bản ghi lại commit của từng dự án.
- **Docker:** container (gom theo compose project), restart/dừng/chạy/xóa/log/chi tiết, CPU-RAM, compose cập nhật image + chạy lại, image, volume, dọn an toàn (không xóa volume).
- **Tiến trình & hệ thống:** PM2 (restart/dừng/chạy/log), dịch vụ systemd lỗi, cổng đang mở, phân tích dung lượng ổ đĩa, cron.

## Giao diện & brand
Brand Socin: teal `#0B7F8F`, vàng `#FFB020`, nền tối `#06111C`, font Be Vietnam Pro, tự theo chế độ sáng/tối của máy.
Logo ở `public/brand/` (`icon.svg`, `logo.svg`, `icon-1024.png`). Màu và kiểu nút nằm trong `public/brand.css`.
Trang Tổng quan theo quy trình: Kiểm thử → Dựng app → Triển khai. Cổng bận thì S Hub tự thử cổng kế tiếp.


## Mới: S GitHub, Kho file, S Claude

- **S GitHub** (`/github.html`): liệt kê repo trên tài khoản (cần `githubToken` hoặc `gh auth login`; scope `repo`, thêm `delete_repo` nếu muốn xóa). Tab Repo (lọc, sắp xếp, phân trang, chuyển Public/Private, chi tiết, tải ZIP, lưu trữ, xóa), Tạo repo (cá nhân/tổ chức, README, .gitignore, giấy phép), Thống kê (biểu đồ). Chuyển sang Public và xóa đều bắt gõ lại tên để xác nhận.
- **Kho file** (`/files.html`): mọi file tải về nằm trong `~/TestHubWorkspace/downloads/<danh mục>` (backup VPS, báo cáo, mã nguồn, build, ...). Tạo/xóa danh mục, chuyển file, ghi chú, tìm kiếm, sắp xếp, phân trang, mở trong Finder, thống kê. Nguồn ngoài chỉ đọc (mặc định `~/SPrimeBuilds/_out`) cấu hình bằng `fileSources` trong config.json.
- **S Claude** (`/claude.html`): workflow agent (nhập JSON từ Flow Claude, xem sơ đồ, xuất spec Markdown, chạy bằng `claude -p`), dọn cache/log do Claude sinh ra (theo số ngày, không đụng cấu hình), danh mục tài liệu/agent/skill, plugin, MCP (token được che), artifacts, dự án.
- S Test Hub có tab Kết quả / Nhật ký / Lịch sử (phân trang, lọc) / Thống kê.

Cập nhật trên Mac: `cd ~/shub && git pull && ./start.command`. Test: `node newtest.js`.

## S Creator
Tạo content, ảnh, video từ concept theo bước: Concept → Ý tưởng → Kịch bản → Ảnh → Video → Lịch đăng. AI viết ý tưởng/kịch bản dùng chung bộ chọn model của Socin Studio, mặc định **ưu tiên trên máy** (Ollama → AI Socin khi máy chưa có model → Claude Code), đổi ở tab Kết nối; có thể chọn model trên máy riêng để viết (vd Qwen3.5 9B cho máy 16 GB, chưa tải thì dùng model của Studio); giọng đọc dùng CIT Voice Studio (cổng 8001, tự quay về `say` của macOS nếu CIT tắt), ảnh dựng bằng Playwright (thẻ thương hiệu), tải lên hoặc server ảnh tương thích A1111; video ghép bằng ffmpeg (`brew install ffmpeg`). Lịch đăng đẩy bài nháp sang Socin qua khoá API, xem `docs/creator-socin.md`. Trợ lý Socin AI, agent và Flow gọi được S Creator qua các lệnh `creator_projects`, `creator_project`, `creator_create`, `creator_ideas`, `creator_script`, `creator_render` (chỉ dùng công cụ trên máy: ffmpeg, Draw Things/thẻ ảnh, CIT) và `creator_schedule` (hỏi trước; TikTok/Threads tạo bài nháp trên Socin, kênh khác xuất gói để người tự đăng). Test: `node creatortest.js`, `node creatoraitest.js`.


## S Xpub (nạp USDT BEP20/TRC20 cho S Prime CopyTrade Pay)

Tạo cụm 12/24 từ hoặc nhập cụm có sẵn, tính **xpub** và địa chỉ nạp. Nằm trong nhóm "Dựng & kiểm thử", có nút tắt ở bước "Dựng app" trang chủ.

- **Mạng**: BEP20/ERC20 (EVM, `m/44'/60'/0'/0`, khớp tool `tools/gen-xpub` của repo `sprime-xauusd-server`) hoặc TRC20 (Tron, `m/44'/195'/0'/0`, địa chỉ `T…`).
- **Passphrase** (từ thứ 13/25) tuỳ chọn; có cảnh báo vì xpub sẽ khác hẳn.
- **Địa chỉ thứ i**: chọn vị trí bắt đầu và số lượng (1–1000), đối chiếu một địa chỉ bất kỳ đang thấy trên Admin.
- **Tra từ xpub**: dán xpub (không cần cụm từ) để xem địa chỉ nạp thứ i, EVM hoặc Tron.
- **QR, in, xuất file**: QR cho xpub và từng địa chỉ (tự cài, không thư viện), in giấy (tuỳ chọn in kèm cụm từ để sao lưu, passphrase không bao giờ in), tải CSV/TXT chỉ chứa xpub và địa chỉ.

An toàn: mọi phép tính chạy **trong trang web trên máy bạn**, không có route nào ở server nhận cụm từ; trang đặt CSP `connect-src 'none'` nên trình duyệt chặn mọi kết nối ra ngoài, không dùng localStorage; đóng hoặc tải lại trang là mất sạch. Không dùng thư viện ngoài (BIP39, BIP32, secp256k1, Keccak, RIPEMD-160, QR tự cài). Từ chối xprv/khoá riêng. Không dán cụm từ vào chat hay CI.

### Gom tiền BEP20 (`/sweep.html`, trang riêng, cần mạng)

Gom USDT BEP20 từ các địa chỉ nạp về ví chính. Tách hẳn khỏi trang offline: CSP chỉ cho kết nối tới 3 RPC BNB Smart Chain (`bsc-dataseed.bnbchain.org`, `bsc-dataseed1.binance.org`, `bsc-rpc.publicnode.com`).

1. **Quét** chỉ cần xpub: đọc số dư USDT và BNB, lập kế hoạch (địa chỉ nào gom, địa chỉ nào cần nạp gas, ví phí cần bao nhiêu BNB).
2. **Ký**: nhập cụm từ ví nạp (phải khớp xpub đã quét, không khớp là dừng) và ví phí (khoá riêng hoặc cụm từ, chỉ cần khi có địa chỉ thiếu gas).
3. **Gửi**: phải tích xác nhận và gõ `GOM`. Nạp gas từ ví phí, chờ xác nhận, rồi chuyển toàn bộ USDT của từng địa chỉ về ví chính, chờ từng giao dịch xác nhận. Có nút dừng. Khoá bị xoá khỏi trang sau khi gửi.

Ký giao dịch tự cài (EIP-155 legacy, RFC 6979, low-s), đã đối chiếu byte-by-byte với ethers v6. Thứ duy nhất rời máy là địa chỉ ví và giao dịch đã ký. Chưa hỗ trợ gom TRC20.

Test: `node xpubtest.js` (cần `playwright` cho phần giao diện; cài thêm `jsqr` để kiểm tra giải mã QR).

## S Zoom worker (Zoom giữ phòng của Socin)
Chạy `zoom-worker` của Socin ngay trên máy này, không cần `.env`. Nằm trong nhóm "Máy chủ".

1. **Liên kết theo tài khoản Socin (khuyên dùng):** nếu S Creator đã kết nối Socin bằng khoá S Creator của **admin hệ thống**, mỗi lần bật worker S Hub tự hỏi Socin (`POST /api/integration/creator/zoom-worker`, cần Socin 0.154.0+) để lấy khoá worker hiện tại. Khoá này chỉ nằm trong bộ nhớ, không ghi xuống đĩa. Nếu admin tạo khoá worker mới, worker bị từ chối (401) và S Hub tự lấy lại khoá rồi khởi động lại (tối đa 1 lần mỗi 5 phút).
2. **Dự phòng:** dán khoá worker (Socin → Cài đặt → 🎥 Zoom → Tạo khoá worker). Khoá lưu ở `~/TestHubWorkspace/zoom/settings.json` (mode 600) và không bao giờ trả về trình duyệt.
3. **Cài / cập nhật worker:** S Hub tải riêng thư mục `zoom-worker/` của repo `social` (sparse clone; repo private dùng `githubToken` hoặc `gh auth login`, token đi qua biến môi trường của git, không nằm trong URL), chạy `npm install` và tải Chromium (hoặc điền đường dẫn Chrome có sẵn).
4. **Bật / Tắt / Khởi động lại**, trạng thái (đang chờ phiên, đang giữ phòng, lỗi kết nối kèm cách sửa) và nhật ký trực tiếp (khoá luôn bị che). Tự bật lại khi worker dừng bất ngờ (tối đa 5 lần / 10 phút); tuỳ chọn tự bật khi mở S Hub. Tắt S Hub thì worker cũng tắt.

Mỗi bot là một Chrome riêng (~400–700 MB RAM). Chỉ dùng cho họp của chính tài khoản Zoom doanh nghiệp. Test: `node zoomtest.js` (repo, npm và Socin đều giả).

## S Remote (điều khiển máy Windows từ Mac này)
Nằm trong nhóm máy chủ, cạnh S Zoom worker. Dùng chung kết nối Socin của **S Creator** (khoá của admin hoặc chủ doanh nghiệp), cần Socin 0.161.0 trở lên.
- Danh sách máy Windows giống menu **Điều khiển từ xa** trong admin Socin, kèm trạng thái. Bấm **Kết nối** là mở RustDesk vào thẳng máy (qua Tailscale hoặc ID RustDesk).
- **Thêm máy Windows** → nhận **bộ cài một chạm** (file `.cmd`, lưu sẵn vào Kho file `downloads/remote/`). Chép sang máy Windows, bấm đúp, bấm Yes, đặt mật khẩu trong cửa sổ là xong.
- Mục **Mac này**: kiểm tra và cài RustDesk, Tailscale bằng Homebrew.
- Mật khẩu RustDesk không đi qua S Hub hay Socin. Test: `node remotetest.js`.

## S Game (công cụ làm game, nhân vật 3D, video 3D chibi vinyl)

Mở S Hub là tự kiểm tra máy (Mac hoặc Windows) có đủ công cụ theo dự án game cổ tích chưa: cửa sổ dòng lệnh in số công cụ thiếu, thẻ **Máy này** ở Tổng quan hiện "Công cụ làm game: Thiếu N". Vào **Game & 3D → S Game** để xem từng mục và bấm cài.

| Nhóm | Công cụ | Mac | Windows |
|---|---|---|---|
| Nền tảng | Homebrew / winget, git, Python 3.11, uv | brew | winget |
| Làm game | Godot 4; tuỳ chọn: export templates, JDK 17, Android SDK, Xcode | `--cask godot` | `GodotEngine.GodotEngine` |
| Nhân vật 3D | Blender, Draw Things (Mac) / ComfyUI (Windows, cài tay), thư viện Python 3D (trimesh, pyrender, faster-whisper), AI dựng 3D Hunyuan3D-2mini + TripoSR | `--cask blender`, `--cask draw-things` | `BlenderFoundation.Blender` |
| Video | ffmpeg, CIT Voice Studio (cài tay, kiểm tra cổng 8001) | `ffmpeg` | `Gyan.FFmpeg` |

- **Cài tất cả còn thiếu** bỏ qua mục *tuỳ chọn* (xuất bản Android, iOS) và mục nặng (AI dựng 3D ~5 GB, Android SDK): các mục đó bấm cài riêng. Công cụ cần trước (uv, git) được tự cài trước.
- Môi trường Python cài vào `~/SGame/py` và `~/SGame/ai3d` (đổi bằng `"sgame": { "dir": "..." }` trong config.json). Nếu `~/Downloads/ClaudeCode/thu-3d` đã có môi trường thì dùng luôn; Godot portable ở `~/Downloads/ClaudeCode/cong-cu/Godot.app` cũng được nhận (đổi bằng `"sgame": { "apps": ["..."] }`).
- Homebrew cần cài tay một lần (S Game hiện lệnh để chép). Trên Windows, winget có sẵn trong Windows 10/11 (App Installer).
- Thêm công cụ: thêm một mục vào danh sách trong hàm `tools()` của `sgame.js`. Test: `node sgametest.js` (brew, winget, uv đều giả).

### Đất cổ tích (trong S Game)

Kho tài nguyên của dự án game cổ tích, gom dưới một giao diện: **Game & 3D → Đất cổ tích** (hoặc nút "Đất cổ tích" ở đầu trang S Game).
S Hub đọc thẳng thư mục dự án trên máy (mặc định `~/Downloads/ClaudeCode`, đổi bằng `"sgame": { "cotichDir": "..." }`), không chép, không sửa file. Bấm **Quét lại** sau khi có file mới.

- **Tổng quan**: % tiến độ 12 tướng, số thẻ, game, lịch đăng YouTube, video, file mới cập nhật.
- **Tiến độ**: bảng từng tướng × 6 bước (Ảnh 2D, Bộ thẻ, Mô hình 3D, Gắn xương, Vào game Godot, Video giới thiệu), tính từ file có thật; ghi chú lấy từ `thu-3d/tien-do*.md`.
- **Nhân vật**: thẻ 12 tướng; bấm vào xem mô hình 3D xoay được, hoạt cảnh (đứng, đi, chạy, đánh, xoay 360°), bộ thẻ, hệ, vai, nội tại và 3 chiêu (đọc từ `hero_data.gd` của Trăm Trứng).
- **Game & giao diện**: Trăm Trứng Phiêu Lưu, Gióng: Giữ Làng, bộ hình Trăm Trứng; nút Chơi thử / Mở trong Godot (chạy file `.command` có sẵn), README, hình giao diện app.
- **Kênh & content**: kênh @datcotich (bộ nhận diện, mô tả, danh sách phát, lịch đăng từ `lich-dang.csv` kèm trạng thái), các tập Làng cổ tích, bối cảnh, video giới thiệu, caption.
- **Video**: mọi video đã xuất (bỏ bản nháp, bản cũ `.vN`), lọc theo loại. **Tài liệu**: mọi file `.md`.

Thêm tướng hay game mới: sửa mảng `HEROES`, `STEPS`, `GAMES` đầu `cotich.js`. Test: `node cotichtest.js`.
