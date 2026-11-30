# S Creator ↔ Socin

S Creator đẩy bài **nháp** sang Socin (app.socin.org) qua khoá API riêng.

1. Socin → Nội dung & Đăng bài → **Khoá S Creator** → Tạo khoá (hiện một lần).
2. S Hub → S Creator → Kết nối: nhập địa chỉ Socin (https) và dán khoá.

## API (Bearer `spcr_…`)
- `GET  {base}/api/integration/creator/accounts` → `{accounts:[{id,platform,display_name,status}]}` (TikTok, Threads của chủ khoá)
- `POST {base}/api/integration/creator/posts` body `{platform,account_id,title,caption,run_at,external_ref,video_name,video_mime,video_size}` → `201 {id,status:"draft"}`; gửi lại cùng `external_ref` → `200 {duplicate:true}`.

## Giới hạn
- Bài luôn là nháp: vào Socin gửi duyệt/duyệt như bài tay.
- Video **không** gửi lên Socin; TikTok chỉ lưu tên/loại/dung lượng, video tải thẳng lên TikTok từ trình duyệt.
- Mã phía Socin: PR samuelmastercheef/social#213 (cần merge và deploy).

## Kênh đăng qua API (YouTube trên máy + đồng bộ 2 bên)
S Creator → Kết nối → thẻ **Kênh đăng qua API** (mã: `creatorch.js`, `public/creator-ch.js`, test `creatorchtest.js`).

- **YouTube trên máy (tự cài)**: nhập Client ID + Client secret của OAuth client Google (loại Web), thêm địa chỉ chuyển hướng `http://localhost:<cổng S Hub>/api/cr/ch/yt/callback` (thẻ hiện sẵn), bấm **Nối kênh YouTube**. Chọn kênh "· trên máy" ở bước Concept: tới giờ S Creator tải video thẳng lên YouTube (quyền riêng tư theo thẻ, mặc định Riêng tư). Secret và token lưu ở `creator/channels.json` quyền 600, không trả về trình duyệt.
- **Kênh trên Socin**: chọn kênh "· Socin". YouTube qua Socin được gửi duyệt luôn; người duyệt trên Socin; duyệt xong S Creator xin phiên tải từ Socin và tải video từ máy (Socin không nhận video). Vòng hẹn giờ tự kiểm 5 phút một lần khi có bài đang chờ.
- **Đồng bộ 2 bên với Socin**: kéo danh sách kênh + app YouTube của Socin về; đẩy kênh YouTube nối trên máy lên Socin (chỉ khi dùng cùng Client ID với Socin; Socin chưa có app thì chủ doanh nghiệp đẩy luôn app); kéo trạng thái bài đã gửi về lịch đăng; tải video các bài YouTube đã duyệt.
- Facebook, Zalo: vẫn xuất gói (AI soạn, người bấm).

API Socin thêm (Bearer `spcr_…`, social 0.180.0): `GET /channels`, `POST /youtube/import`, `GET /posts?refs=`, `POST /posts` với `platform:"youtube"`, `POST /youtube/:id/start-upload|uploaded|upload-failed`. Socin bản cũ chưa có `/channels` thì S Creator tự dùng `/accounts`.
