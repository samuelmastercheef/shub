// Bản Mac chưa có chứng chỉ Developer ID: ký ad-hoc với định danh org.socin.studio.
// Rút kinh nghiệm S Draw (SDrawAi #13): electron-builder đổi tên tệp chạy và Info.plist nên chữ ký Electron gốc hỏng,
// macOS sẽ báo "Malware Blocked" nếu không ký lại. Hook này PHẢI nằm trong "build.afterPack" (package.json), không ở gốc.
// Luôn ký ad-hoc trước: nếu electron-builder tìm thấy chứng chỉ thật (CSC_LINK / CSC_NAME / Keychain) thì nó ký đè
// sau bước này; nếu không thấy, nó bỏ qua bước ký và app vẫn có chữ ký ad-hoc hợp lệ thay vì chữ ký Electron đã hỏng.
const { execFileSync } = require('node:child_process')
const path = require('node:path')

exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', context.packager.appInfo.id, app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' })
}
