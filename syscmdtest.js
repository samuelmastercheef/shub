// Test syscmd.js: tìm chương trình trong PATH bằng JS (không qua shell), token gh và cổng đang nghe gọi thẳng chương trình với tham số mảng.
const fs = require('fs'); const os = require('os'); const path = require('path');
const S = require('./syscmd.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); if (c) console.log('ok  ', m); };

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'syscmd-'));
const bin = path.join(T, 'bin'); fs.mkdirSync(bin);
const tool = path.join(bin, 'socin-fake-tool'); fs.writeFileSync(tool, '#!/bin/sh\necho hi\n'); fs.chmodSync(tool, 0o755);
fs.writeFileSync(path.join(bin, 'not-exec'), 'x'); fs.chmodSync(path.join(bin, 'not-exec'), 0o644);
if (process.platform !== 'win32') {
  ok(S.whichBin('socin-fake-tool', { PATH: ['/nonexistent', bin].join(':') }) === tool, 'tìm thấy chương trình trong PATH');
  ok(S.whichBin('not-exec', { PATH: bin }) === '', 'bỏ tệp không có quyền chạy');
  ok(S.whichBin(tool, { PATH: '' }) === tool, 'đường dẫn đầy đủ: kiểm thẳng tệp');
}
ok(S.whichBin('khong-co-dau', { PATH: bin }) === '', 'không có thì trả rỗng');
ok(S.whichBin('x; touch /tmp/socin-pwned', { PATH: bin }) === '' && !fs.existsSync('/tmp/socin-pwned'), 'tên lạ không chạy lệnh nào (không qua shell)');
ok(S.whichBin('', { PATH: bin }) === '' && S.whichBin('a\nb', { PATH: bin }) === '', 'tên rỗng hoặc có xuống dòng bị từ chối');
const seen = [];
ok(S.whichBin('gh', { platform: 'win32', PATH: 'C:\\A;C:\\Tools', PATHEXT: '.EXE;.CMD', exists: (p) => (seen.push(p), p === 'C:\\Tools\\gh.exe') }) === 'C:\\Tools\\gh.exe', 'Windows: thử đuôi PATHEXT, tách PATH bằng ;');

let call = null;
ok(S.ghToken({ run: (b, a, o) => ((call = { b, a, o }), { status: 0, stdout: 'gho_abc\n' }) }) === 'gho_abc' && call.b === 'gh' && call.a.join(' ') === 'auth token' && !call.o.shell, 'gh auth token: gọi thẳng gh, không shell');
ok(S.ghToken({ run: () => ({ status: 1, stdout: '' }) }) === '', 'gh chưa đăng nhập → rỗng');

const lsof = `COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME
node    111 me   23u  IPv4 0x1      0t0  TCP 127.0.0.1:4777 (LISTEN)
node    112 me   24u  IPv6 0x2      0t0  TCP *:3000 (LISTEN)
nginx   113 me   6u   IPv6 0x3      0t0  TCP [::1]:8080 (LISTEN)
node    114 me   25u  IPv4 0x4      0t0  TCP *:3000 (LISTEN)
`;
ok(JSON.stringify(S.listenPorts(lsof)) === '[3000,4777,8080]', 'đọc cổng từ lsof: bỏ trùng, sắp xếp, cả IPv6');
ok(S.listenPorts('') .length === 0 && S.listenPorts(undefined).length === 0, 'lsof rỗng/không có → không cổng');
ok(JSON.stringify(S.scanListenPorts({ run: (b, a, o) => ((call = { b, a, o }), { status: 0, stdout: lsof }) })) === '[3000,4777,8080]' && call.b === 'lsof' && !call.o.shell, 'quét cổng gọi thẳng lsof, không shell');

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
