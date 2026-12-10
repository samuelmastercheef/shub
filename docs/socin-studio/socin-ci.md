# Socin CI: CI riêng thay GitHub Actions

Socin CI chạy ngay trong Socin Studio trên máy của bạn (Mac). Nó tự hỏi GitHub xem có commit mới không, kéo đúng commit đó về, chạy test rồi báo dấu kiểm **Socin CI** xanh/đỏ lên commit và PR. Không dùng phút GitHub Actions, không cần runner tự host, không cần VPS.

![Socin CI](socin-ci/1-socin-ci.png)

## Bật lần đầu

1. Có token GitHub một lần: dán ở **S GitHub** (quyền `repo`) hoặc chạy `gh auth login`. Token này dùng cho **mọi repo** của tài khoản và các tổ chức bạn là thành viên. Không phải tạo khoá hay đăng ký runner ở từng repo.
2. Mở **Ứng dụng → Dựng & kiểm thử → Socin CI**, bấm **Bật theo dõi**.
3. Lần hỏi đầu chỉ ghi mốc commit hiện tại. Từ commit hoặc PR mới tiếp theo, Socin CI tự chạy. Muốn chạy ngay một repo thì bấm **▶ Chạy**.

Có tài khoản GitHub khác: mục **Tài khoản GitHub → Thêm tài khoản GitHub khác**, dán token của tài khoản đó. Token cổ điển cần quyền `repo`; token chi tiết cần All repositories với Contents: Read, Commit statuses: Read and write, Pull requests: Read.

## Chạy khi nào

- Commit mới trên nhánh mặc định (bật "mọi nhánh" trong Cài đặt nếu muốn).
- PR đang mở (cả PR nháp) khi có commit mới. PR từ fork của người lạ mặc định **không** chạy vì mã lạ sẽ chạy thẳng trên máy bạn.
- Commit mới thay commit cũ cùng nhánh/PR: lượt cũ bị dừng, chạy lượt mới.

Băng thông: mỗi lần hỏi dùng ETag, khi không có gì mới GitHub trả 304 (vài trăm byte, không tính vào giới hạn gọi API). Mã nguồn kéo thẳng từ GitHub về Mac, không đi qua VPS.

## Chạy lệnh gì

Theo thứ tự, gặp cái nào trước thì dùng:

1. **Lệnh riêng** nhập ở nút ⚙ của repo (mỗi dòng một lệnh).
2. File **`.socin-ci.yml`** (hoặc `.socin-ci.json`) trong repo:
   ```yaml
   env:
     NODE_ENV: test
   steps:
     - npm ci
     - npm run typecheck
     - name: Test
       run: npm test
   ```
   Có thể dùng `on:` và `jobs:` giống workflow GitHub.
3. **Workflow có sẵn** trong `.github/workflows`: Socin CI đọc file, chọn workflow chạy cho push/pull_request (hiểu `branches`, `paths`), chạy các bước `run:` theo `needs`, `if`, `env`, `matrix`, `working-directory`, `continue-on-error`, `GITHUB_ENV`, `GITHUB_PATH`, `GITHUB_OUTPUT`, `vars.X`, `secrets.X`.
   - `actions/checkout`, `setup-node/go…` coi như có sẵn (dùng công cụ cài trên máy).
   - `pnpm/action-setup` (hoặc repo có `pnpm-lock.yaml` / `packageManager: pnpm@…`): máy thiếu pnpm hoặc khác bản thì Socin CI gọi đúng bản qua `npx pnpm@<bản>`, không cần cài tay.
   - `actions/setup-python`: Socin CI tạo môi trường Python riêng cho từng repo (`~/TestHubWorkspace/ci/py/`), nên `python`, `pip install` chạy được cả khi Python của Homebrew chặn cài gói. Máy không có đúng bản Python thì dùng bản có sẵn và ghi chú trong nhật ký.
   - `dtolnay/rust-toolchain` / `actions-rs/toolchain`: máy có rustup thì Socin CI cài đúng toolchain, `components`, `targets` workflow ghi. Máy chưa cài Rust thì bước này báo đỏ kèm lệnh cài (`curl https://sh.rustup.rs -sSf | sh -s -- -y`), không để tới bước `cargo` mới lỗi "command not found". `~/.cargo/bin` luôn có trong PATH.
   - `setup-go/java/dotnet`, Bun, Flutter, Ruby, Deno, uv: dùng bản cài sẵn trên máy; máy chưa có thì báo rõ thiếu gì.
   - Action khác (cache, upload-artifact, docker…) bỏ qua, ghi rõ trong nhật ký.
   - Job `runs-on: windows-*` bỏ qua trên Mac. Lệnh `apt-get` bỏ qua trên Mac (cài sẵn bằng Homebrew).
   - Job cho runner tự host khác máy (vd `runs-on: [self-hosted, linux]` khi máy là Mac) bỏ qua. Job `ubuntu-*` vẫn chạy thử trên Mac.
   - **Bước phát hành/triển khai mặc định không chạy**: tên bước có release/publish/deploy/phát hành/đăng lên…, hoặc lệnh `gh release`, `npm publish`, `docker push`, `git push`, `scp`, `fastlane`… Lệnh của repo cũng không dùng được đăng nhập GitHub có sẵn trên máy (gh CLI, git credential). Muốn cho chạy: ⚙ repo → **Cho chạy bước phát hành**.
   - Job có `services:` (Postgres…) thì cài sẵn dịch vụ đó trên máy.
4. **Tự nhận**: `package.json` có script typecheck/lint/build/test, `pytest`, `go test`.

Mã mỗi repo giữ ở `~/TestHubWorkspace/ci/repos/<chủ>__<repo>` (kéo lại đúng commit mỗi lượt). Khoá git còn sót khi git bị ngắt giữa chừng (`shallow.lock`, `index.lock`…) được tự xoá trước khi kéo mã. Hai lượt của cùng repo không chạy cùng lúc, kể cả khi lỡ mở hai Socin Studio dùng chung thư mục làm việc: lượt sau báo rõ "Một Socin Studio khác đang chạy repo này". Lỗi kéo mã được báo đúng nguyên nhân: khoá git, mạng, token thiếu quyền hay ổ đầy.

Biến `vars.X` và khoá `secrets.X` nhập ở nút ⚙ của repo. Khoá lưu trong `~/TestHubWorkspace/ci/secrets.json` (mode 600), không bao giờ hiện lại và được che `***` trong nhật ký. Token GitHub **không** đưa vào lệnh chạy.

Ví dụ repo `social`: workflow `ci.yml` có job `check` (máy GitHub, `if: vars.CI_RUNNER == 'github'`) và `check-mac` (`if: vars.CI_RUNNER != 'github'`). Socin CI không có `CI_RUNNER` nên tự chọn `check-mac`, đúng như runner tự host trước đây.

![Cài đặt repo](socin-ci/3-cai-dat-repo.png)

## Chuyển hẳn từ GitHub Actions

1. Chạy thử vài commit, thấy dấu **Socin CI** trên PR.
2. Tắt Actions ở repo: Settings → Actions → General → Disable actions. Repo dùng runner tự host thì gỡ ở Settings → Actions → Runners.
3. Branch protection bắt buộc kiểm tra cũ thì đổi sang tên **Socin CI** (đổi được tên này trong Cài đặt).

## Socin AI

- `ci_status`: trạng thái, repo đang theo dõi, các lượt gần đây.
- `ci_run`: chạy ngay một repo (nhánh hoặc PR).

Máy phải bật và Socin Studio phải mở thì Socin CI mới chạy. Máy tắt thì commit mới sẽ được chạy khi mở lại (chỉ commit mới nhất của mỗi nhánh/PR).

## Kiểm định PR (tầng 3)

Chạy xong mỗi PR, Socin CI cho agent **Kiểm định** soát diff của PR (so với nhánh gốc) rồi báo một dấu kiểm riêng **Socin Kiểm định** lên commit. Kiểm định chỉ đọc: không sửa mã, không merge.

Chặn (đỏ) khi diff có:
- khoá/token viết thẳng (GitHub, OpenAI/Anthropic, Google, AWS, Slack, Telegram, Facebook, khoá riêng, chuỗi kết nối có mật khẩu, `password = "..."`);
- file bí mật (`.env`, `*.pem`, `*.key`, `credentials.json`...);
- dấu xung đột merge (`<<<<<<<`, `>>>>>>>`);
- file ngoài phạm vi khai trong `.socin-ci.yml`.

Cảnh báo (không chặn): `.skip`/`.only` trong test, `eval`/chạy lệnh ghép chuỗi, file thêm quá nhiều dòng.

**AI duyệt**: nếu bật, vai Điều phối của Socin Studio (Claude qua AI Socin, dự phòng Gemini/model trên máy) đọc diff và kết luận ĐẠT / CHƯA ĐẠT. Mặc định ý kiến AI chỉ để tham khảo; muốn AI chặn thì đặt `ai_block: true`. Lưu ý: bật AI duyệt nghĩa là diff của PR được gửi tới model đó.

Cài đặt ở màn Socin CI → **Kiểm định PR**: bật/tắt, nhờ AI duyệt, đăng tóm tắt thành bình luận trên PR. Từng repo trong `.socin-ci.yml`:

```yaml
review:
  enabled: true        # false = không kiểm định repo này
  scope: [src/ui, test] # file ngoài các thư mục này bị chặn
  ai: true             # nhờ AI duyệt
  ai_block: false      # true = AI kết luận CHƯA ĐẠT thì đỏ
  max_file_lines: 3000
```

Muốn chặn merge thật: GitHub → repo → Settings → Branches → quy tắc của nhánh chính → *Require status checks* → chọn **Socin Kiểm định** (và **Socin CI**).
