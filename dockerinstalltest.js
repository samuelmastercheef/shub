// Tự kiểm tra cài Docker trên VPS (vps-docker.js): chạy script thật bằng bash cục bộ với apt-get/docker/curl giả,
// /etc giả qua ROOTFS. Không đụng hệ thống thật.
const { spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const D = require('./vps-docker');

let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const SRV = { name: 'Test', tgToken: '', tgChat: '' };

// Lệnh hệ thống thật nhưng bỏ docker/sudo... thật của máy chạy test, để mô phỏng VPS trống
const SYS = fs.mkdtempSync(path.join(os.tmpdir(), 'dksys-'));
const HIDE = /^(docker.*|sudo|apt-get|apt|dpkg|systemctl|free|fallocate|mkswap|swapon|usermod|curl|id)$/;
for (const d of ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
  let names = []; try { names = fs.readdirSync(d); } catch {}
  for (const n of names) { if (HIDE.test(n) || fs.existsSync(path.join(SYS, n))) continue; try { fs.symlinkSync(path.join(d, n), path.join(SYS, n)); } catch {} }
}
if (!fs.existsSync(path.join(SYS, 'id'))) fs.symlinkSync(fs.existsSync('/usr/bin/id') ? '/usr/bin/id' : '/bin/id', path.join(SYS, 'id'));

function world({ os: osr = 'ubuntu', docker = false, compose = false, officialFails = false, user = 'root', sudo = true } = {}) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-'));
  const bin = path.join(t, 'bin'), root = path.join(t, 'root'), st = path.join(t, 'state');
  [bin, st, path.join(root, 'etc/apt/sources.list.d')].forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const rel = {
    ubuntu: 'ID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"\nVERSION_CODENAME=noble\nUBUNTU_CODENAME=noble\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n',
    rocky: 'ID="rocky"\nID_LIKE="rhel centos fedora"\nVERSION_ID="9.4"\nPRETTY_NAME="Rocky Linux 9.4"\n',
  }[osr];
  fs.writeFileSync(path.join(root, 'etc/os-release'), rel);
  fs.writeFileSync(path.join(root, 'etc/fstab'), '');
  const w = (n, s) => fs.writeFileSync(path.join(bin, n), '#!/bin/bash\n' + s, { mode: 0o755 });
  if (docker) fs.writeFileSync(path.join(st, 'docker'), '');
  if (compose) fs.writeFileSync(path.join(st, 'compose'), '');
  w('docker', `[ -f ${st}/docker ] || { echo "docker: not found" >&2; exit 127; }
case "$1" in --version) echo "Docker version 27.3.1, build ce12230";; info) exit 0;; run) echo hello;;
 compose) [ -f ${st}/compose ] || exit 1; [ "$3" = "--short" ] && echo 2.29.7 || echo "Docker Compose version v2.29.7";; *) exit 0;; esac\n`);
  // "command -v docker" phải thấy docker chỉ khi đã cài
  w('apt-get', `echo "apt-get $*" >> ${st}/apt.log
if [[ " $* " == *" update "* ]] && [ "${officialFails ? 1 : 0}" = "1" ] && [ -f ${root}/etc/apt/sources.list.d/docker.list ]; then echo "E: no Release file"; exit 100; fi
for p in "$@"; do case "$p" in docker-ce|docker.io) touch ${st}/docker;; docker-compose-plugin|docker-compose-v2) touch ${st}/compose;; esac; done; exit 0\n`);
  w('curl', `while [ $# -gt 0 ]; do [ "$1" = "-o" ] && { echo key > "$2"; shift; }; shift; done; exit 0\n`);
  w('dpkg', `[ "$1" = "--print-architecture" ] && echo amd64 && exit 0; exit 1\n`);
  w('systemctl', `echo "systemctl $*" >> ${st}/apt.log\n`);
  w('free', `echo "              total used free"; echo "Mem:           1987  500 1000"; echo "Swap:             0    0    0"\n`);
  for (const c of ['fallocate', 'mkswap', 'swapon']) w(c, `echo "${c} $*" >> ${st}/apt.log; [ "${c}" = fallocate ] && touch "\${@: -1}"; exit 0\n`);
  w('usermod', `echo "usermod $*" >> ${st}/apt.log\n`);
  if (user !== 'root') {
    w('id', `case "$1" in -u) echo 1000;; -un) echo ${user};; -nG) echo ${user};; *) echo uid=1000;; esac\n`);
    w('sudo', sudo ? `[ "$1" = "-n" ] && shift; [ "$1" = "true" ] && exit 0; exec "$@"\n` : 'exit 1\n');
  }
  const run = (script) => {
    // docker giả luôn nằm trong bin; ẩn nó khỏi "command -v" khi chưa cài bằng cách tạo PATH riêng
    const realBin = path.join(t, 'pathbin'); fs.rmSync(realBin, { recursive: true, force: true }); fs.mkdirSync(realBin);
    const wrap = `
for f in ${bin}/*; do n=$(basename "$f"); [ "$n" = docker ] && continue; ln -sf "$f" ${realBin}/$n; done
[ -f ${st}/docker ] && ln -sf ${bin}/docker ${realBin}/docker
hash -r
`;
    // docker xuất hiện sau khi apt-get cài: apt-get giả cũng tạo link
    fs.appendFileSync(path.join(bin, 'apt-get'), '');
    const apt = fs.readFileSync(path.join(bin, 'apt-get'), 'utf8').replace('exit 0\n', `[ -f ${st}/docker ] && ln -sf ${bin}/docker ${realBin}/docker; exit 0\n`);
    fs.writeFileSync(path.join(bin, 'apt-get'), apt);
    const r = spawnSync('bash', ['-c', wrap + script], { env: { PATH: realBin + ':' + SYS, HOME: t, ROOTFS: root }, encoding: 'utf8', timeout: 30000 });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), log: fs.existsSync(path.join(st, 'apt.log')) ? fs.readFileSync(path.join(st, 'apt.log'), 'utf8') : '', root };
  };
  return run;
}

// 1. Ubuntu mới, chưa có Docker -> kho apt chính thức
let r = world()(D.installScript(SRV, { swap: true }));
if (process.env.DBG) console.log(r.out, r.log);
ok(r.code === 0 && /✅ Docker sẵn sàng/.test(r.out), 'Ubuntu chưa có Docker: cài xong');
ok(/install .*docker-ce .*docker-compose-plugin/.test(r.log), 'cài docker-ce + compose plugin từ kho Docker');
const list = fs.readFileSync(path.join(r.root, 'etc/apt/sources.list.d/docker.list'), 'utf8');
ok(/arch=amd64 signed-by=\/etc\/apt\/keyrings\/docker\.asc\] https:\/\/download\.docker\.com\/linux\/ubuntu noble stable/.test(list), 'docker.list đúng kho ubuntu noble');
ok(/DPkg::Lock::Timeout/.test(r.log), 'apt chờ khóa dpkg (VPS mới hay đang tự cập nhật)');
ok(/fallocate -l 2G/.test(r.log) && /swapon/.test(r.log) && /\/swapfile none swap/.test(fs.readFileSync(path.join(r.root, 'etc/fstab'), 'utf8')), 'thêm 2 GB swap + ghi fstab');
ok(/systemctl enable --now docker/.test(r.log), 'bật dịch vụ docker');

// 2. Kho Docker chưa hỗ trợ bản OS -> gói của Ubuntu
r = world({ officialFails: true })(D.installScript(SRV));
ok(r.code === 0 && /dùng gói của hệ điều hành/.test(r.out) && /install docker\.io/.test(r.log) && /docker-compose-v2/.test(r.log), 'kho Docker lỗi: chuyển sang docker.io + docker-compose-v2');
ok(!fs.existsSync(path.join(r.root, 'etc/apt/sources.list.d/docker.list')), 'gỡ docker.list hỏng');
ok(!/fallocate/.test(r.log), 'không thêm swap khi không chọn');

// 3. Đã có Docker + Compose -> không cài lại
r = world({ docker: true, compose: true })(D.installScript(SRV));
ok(r.code === 0 && /đã có sẵn, không cài lại/.test(r.out) && !/install/.test(r.log), 'đã có Docker: không cài lại');

// 4. Có Docker (docker-ce) nhưng thiếu Compose -> chỉ cài plugin
r = world({ docker: true })(D.installScript(SRV));
ok(r.code === 0 && /chỉ cài thêm Compose plugin/.test(r.out) && !/docker-ce /.test(r.log), 'thiếu Compose: chỉ cài compose plugin');

// 5. Không có quyền root
r = world({ user: 'bob', sudo: false })(D.installScript(SRV));
ok(r.code === 71 && /không có quyền root/.test(r.out) && !/install/.test(r.log), 'không có quyền root: dừng, không chạy apt');

// 6. Tài khoản sudo -> thêm vào nhóm docker
r = world({ user: 'bob' })(D.installScript(SRV));
ok(r.code === 0 && /usermod -aG docker bob/.test(r.log), 'tài khoản sudo: thêm vào nhóm docker');

// 7. Distro khác -> get.docker.com
r = world({ os: 'rocky' })(D.installScript(SRV));
ok(/get\.docker\.com/.test(r.out), 'Rocky Linux: dùng get.docker.com');

// 8. Kiểm tra (CHECK) + tóm tắt
let c = world()(D.CHECK); let s = D.summarize(D.parseKV(c.out));
ok(s.osId === 'ubuntu' && s.codename === 'noble' && !s.docker && !s.ready && s.method === 'apt' && s.needSwap && s.canRoot, 'kiểm tra VPS trống: chưa có Docker, nên thêm swap');
c = world({ docker: true, compose: true })(D.CHECK); s = D.summarize(D.parseKV(c.out));
ok(s.docker === '27.3.1' && s.compose === '2.29.7' && s.ready, 'kiểm tra VPS đã có Docker 27.3.1 + Compose 2.29.7');
c = world({ user: 'bob', sudo: false })(D.CHECK); s = D.summarize(D.parseKV(c.out));
ok(!s.canRoot && s.user === 'bob', 'kiểm tra: phát hiện không có quyền root');

const syn = spawnSync('bash', ['-n', '-c', D.installScript(SRV, { swap: true })], { encoding: 'utf8' });
ok(syn.status === 0, 'script cài đúng cú pháp bash');
console.log(fails ? 'DOCKERINSTALLTEST FAIL' : 'DOCKERINSTALLTEST OK'); process.exit(fails ? 1 : 0);
