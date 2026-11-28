# App Socin Studio cho máy tính

Socin Studio (máy trạm) đóng gói thành app cài được trên nhiều máy: **macOS** (chip Apple M và Intel), **Windows**, **Linux**. Không cần cài Node.js, không cần mở Terminal hay `start.command`.

Mã nằm trong thư mục [`desktop/`](../../desktop) (Electron). Server Socin Studio (`server.js` và các module) được chép nguyên vào bản cài ở `Resources/server`, chạy bằng chính Node có sẵn trong Electron.

## App làm gì

- **Chạy nền:** mở app là server Socin Studio chạy ở `127.0.0.1:4777` (bận thì 4778…). Đóng cửa sổ là ẩn xuống khay, server và máy trạm vẫn chạy. Muốn tắt hẳn: biểu tượng khay → **Thoát Socin Studio**.
- **Biểu tượng khay / menu bar:** Mở Socin Studio; trạng thái server và máy trạm (đã nối Socin / đang nối lại / chưa ghép cặp); Bật/Tạm tắt máy trạm; Ghép cặp máy trạm; Đăng nhập Socin; Kiểm tra cập nhật; Mở cùng máy tính; Thư mục dữ liệu; Nhật ký server.
- **Tự khởi động cùng máy:** bật sẵn ở lần chạy đầu, khởi động ẩn (chỉ hiện biểu tượng khay). Tắt bằng mục **Mở cùng máy tính** trên khay. macOS/Windows dùng mục khởi động của hệ thống, Linux dùng `~/.config/autostart/socin-studio.desktop`.
- **Tự cập nhật từ GitHub:** app kiểm tra Release mới nhất của repo `samuelmastercheef/shub` sau 15 giây và mỗi 4 giờ. Có bản mới thì hiện thông báo hệ thống, dải báo trên trang Studio và mục trên khay. Bấm **Cập nhật** → app tải bản mới (có % tiến độ) → bấm **Khởi động lại** là cài xong, máy trạm tự nối lại. Bấm **Để sau** thì không nhắc lại bản đó nữa (vẫn còn trên khay); bản đã tải mà chưa khởi động lại sẽ tự cài khi thoát app.
- **Máy trạm và tài khoản:** ghép cặp với app.socin.org / studio.socin.org và đăng nhập tài khoản Socin y như bản chạy bằng `start.command` (màn **Máy trạm** và hộp **Đăng nhập tài khoản Socin**). Khoá máy trạm lưu trong thư mục làm việc như cũ.
- **Không chạy hai bản:** nếu đã có Socin Studio chạy sẵn (ví dụ mở bằng `start.command`) ở cổng đó, app dùng luôn bản đó thay vì mở server thứ hai, để không có hai máy trạm tranh một khoá. Bản kia tắt thì app tự chạy server riêng.

## Dữ liệu nằm ở đâu

| | macOS | Windows | Linux |
|---|---|---|---|
| Cấu hình app (`config.json`, `desktop.json`, `logs/server.log`) | `~/Library/Application Support/Socin Studio` | `%APPDATA%\Socin Studio` | `~/.config/Socin Studio` |
| Dữ liệu Studio (trò chuyện, dự án, máy trạm, báo cáo) | `~/TestHubWorkspace` | `%USERPROFILE%\TestHubWorkspace` | `~/TestHubWorkspace` |

Thư mục làm việc dùng chung với bản `start.command`, nên chuyển sang app không mất cuộc trò chuyện, dự án hay ghép cặp máy trạm. Muốn dùng `githubToken`, cổng hay thư mục khác thì sửa `config.json` trong thư mục cấu hình app (biểu tượng khay → **Thư mục dữ liệu**), rồi Thoát và mở lại app.

App mở từ Finder/Dock vẫn thấy `git`, `gh`, `brew`, `ollama`, `node`… vì app lấy PATH từ shell đăng nhập của bạn và thêm `/opt/homebrew/bin`, `/usr/local/bin`. Kiểm thử repo (S Test Hub) vẫn cần Node và git cài trên máy.

## Tải bản cài

Vào **Releases** của repo shub: https://github.com/samuelmastercheef/shub/releases/latest

| Máy | Tệp |
|---|---|
| Mac chip Apple (M1–M4) | `Socin-Studio-<bản>-mac-arm64.dmg` |
| Mac Intel | `Socin-Studio-<bản>-mac-x64.dmg` |
| Windows 10/11 | `Socin-Studio-<bản>-win-x64.exe` |
| Linux | `Socin-Studio-<bản>-linux-x86_64.AppImage` (tự cập nhật) hoặc `.deb` |

Bản build tay (chưa phát hành) nằm ở tab **Actions** → lần chạy **App Socin Studio** → mục **Artifacts** (`socin-studio-mac`, `-windows`, `-linux`).

**Lần đầu mở khi chưa ký số:**
- Mac (bản ký ad-hoc): chuột phải vào app → **Open** → **Open**. Nếu vẫn bị chặn: System Settings → Privacy & Security → **Open Anyway**. Không có lỗi "Malware Blocked" như S Draw 3.11 vì bản này được ký lại sau khi đóng gói (xem phần Ký bên dưới); nếu gặp thì đừng vượt, báo lại.
- Windows: SmartScreen báo "Windows protected your PC" → **More info** → **Run anyway**.
- Linux AppImage: `chmod +x Socin-Studio-*.AppImage` rồi chạy.

## Phát hành bản mới (để các máy tự cập nhật)

1. Sửa mã như bình thường, merge vào `main`.
2. Tăng phiên bản và đẩy tag (tag là phiên bản, phải lớn hơn bản đang cài):
   ```bash
   git checkout main && git pull
   git tag v1.0.1 && git push origin v1.0.1
   ```
3. Workflow **App Socin Studio** (`.github/workflows/desktop.yml`) tự chạy: test → tạo Release nháp → build Mac, Windows, Linux và tải lên → đủ cả ba mới công khai Release.
4. Các máy đã cài thấy bản mới trong vòng 4 giờ (hoặc bấm **Kiểm tra cập nhật** trên khay).

Phiên bản lấy từ tag (`v1.0.1` → `1.0.1`); không cần sửa `desktop/package.json`. Chỉ chạy build mà không phát hành: tab Actions → **App Socin Studio** → **Run workflow** (chọn `self-hosted` nếu muốn build Mac trên MacBook tự host thay vì máy GitHub).

## Ký số

### macOS

- **Chưa có chứng chỉ (mặc định):** `desktop/scripts/after-pack.cjs` ký ad-hoc với định danh `org.socin.studio`. Hook này nằm trong `build.afterPack` của `desktop/package.json` (bài học S Draw: đặt ở gốc package.json thì không chạy, chữ ký Electron gốc hỏng → "Malware Blocked"). CI mount từng DMG, kiểm `codesign --verify --deep --strict`, kiểm đủ hai kiến trúc và có `server.js`. Bản ad-hoc **không tự cập nhật được trên Mac** (macOS chỉ cho cài đè bản có chữ ký Developer ID): app vẫn báo có bản mới, nút đổi thành **Tải bản cài** mở trang Release.
- **Có Apple Developer ID (khuyên dùng để Mac tự cập nhật):** thêm vào repo shub → Settings → Secrets and variables → Actions:
  - `MAC_CERT_P12`: chứng chỉ "Developer ID Application" xuất ra `.p12`, mã hoá base64 (`base64 -i cert.p12 | pbcopy`).
  - `MAC_CERT_PASSWORD`: mật khẩu file `.p12`.
  - `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` (tạo ở appleid.apple.com), `APPLE_TEAM_ID`: để notarize.
  Có các secret này thì workflow tự ký Developer ID, bật hardened runtime (`build/entitlements.mac.plist`) và notarize.
- **Tự build và ký trên Mac của bạn** (ví dụ bằng S Build Hub):
  ```bash
  cd desktop && npm ci
  # ký ad-hoc
  CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist:mac
  # hoặc ký Developer ID có trong Keychain + notarize
  CSC_NAME="Developer ID Application: Tên (TEAMID)" APPLE_ID=... APPLE_APP_SPECIFIC_PASSWORD=... APPLE_TEAM_ID=... npm run dist:mac
  ```
  Bản cài ở `desktop/dist/`. Nếu S Build Hub ghi đè `afterPack` bằng lệnh rỗng thì phải ký bằng chứng chỉ thật, không thì app bị chặn.

### Windows

Chưa ký thì vẫn cài được (SmartScreen cảnh báo). Có chứng chỉ code signing (`.pfx`): thêm secret `WIN_CERT_PFX` (base64) và `WIN_CERT_PASSWORD`.

## Chạy thử từ mã nguồn

```bash
cd desktop
npm install
npm start          # mở app, dùng server.js ở thư mục cha
npm test           # test phần lõi app (không cần màn hình)
npm run dist:linux # build AppImage + deb (dist/)
```

## Kiểm thử đã làm

- `desktop/desktoptest.js` (32 kiểm tra): config bản cài, PATH, tự khởi động Linux, giới hạn chạy lại server, dải báo cập nhật, nhận ra Studio chạy sẵn, server báo cổng qua IPC, đọc trạng thái máy trạm.
- Chạy app thật (Electron 38, Linux, xvfb): mở Studio, đóng cửa sổ vẫn chạy nền, Thoát thì server tắt theo.
- Bản AppImage 1.0.0 đóng gói: tìm thấy bản 1.1.0 trên nguồn cập nhật thử → hiện dải báo → bấm Cập nhật → tải xong → Khởi động lại thay đúng tệp AppImage bằng 1.1.0.
- Chưa thử trên Mac và Windows thật: cần chạy workflow (hoặc build trên Mac) rồi cài thử.
