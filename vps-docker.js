// S VPS: kiểm tra và cài Docker Engine + Docker Compose plugin lên VPS mới.
// Ubuntu/Debian: kho apt chính thức của Docker (docs.docker.com/engine/install/ubuntu).
// Distro khác: script chính thức get.docker.com. Chỉ cài khi còn thiếu, không gỡ gì đang chạy.
const { exportsOf, PRE } = require('./vps-common');

// ROOTFS chỉ dùng khi tự kiểm tra (trỏ /etc sang thư mục giả); trên VPS thật để trống.
const CHECK = PRE + `
R="\${ROOTFS:-}"
( . "$R/etc/os-release" 2>/dev/null; echo "OS_ID=$ID"; echo "OS_LIKE=$ID_LIKE"; echo "OS_VER=$VERSION_ID"; echo "OS_CODENAME=\${UBUNTU_CODENAME:-$VERSION_CODENAME}"; echo "OS_NAME=$PRETTY_NAME" )
echo "ARCH=$(uname -m)"
echo "USER=$(id -un)"
[ "$(id -u)" = "0" ] && echo "ROOT=1" || echo "ROOT=0"
echo "SUDO=$([ "$SUDO" = "NONE" ] && echo none || echo ok)"
if command -v apt-get >/dev/null 2>&1; then echo "PKG=apt"; elif command -v dnf >/dev/null 2>&1; then echo "PKG=dnf"; elif command -v yum >/dev/null 2>&1; then echo "PKG=yum"; else echo "PKG="; fi
if command -v docker >/dev/null 2>&1; then
  echo "DOCKER_V=$(docker --version 2>/dev/null | sed -E 's/^Docker version ([^,]+).*/\\1/')"
  if DK info >/dev/null 2>&1; then echo "DOCKER_ACTIVE=1"; else echo "DOCKER_ACTIVE=0"; fi
  echo "COMPOSE_V=$(DK compose version --short 2>/dev/null | head -1)"
  id -nG 2>/dev/null | tr ' ' '\\n' | grep -qx docker && echo "INGROUP=1" || echo "INGROUP=0"
else echo "DOCKER_V="; echo "COMPOSE_V="; fi
command -v docker-compose >/dev/null 2>&1 && echo "COMPOSE_LEGACY=$(docker-compose version --short 2>/dev/null | head -1)"
free -m 2>/dev/null | awk '/Mem:/{print "MEM_MB="$2} /Swap:/{print "SWAP_MB="$2}'
`;

function installScript(s, { swap = false, group = true } = {}) {
  return exportsOf({ WANT_SWAP: swap ? '1' : '0', WANT_GROUP: group ? '1' : '0', TG_TOKEN: s.tgToken || '', TG_CHAT: s.tgChat || '', SRV: s.name || '' }) + PRE + `
set -o pipefail
R="\${ROOTFS:-}"
die() { echo "❌ $1"; exit "\${2:-70}"; }
[ "$SUDO" = "NONE" ] && die "Tài khoản $(id -un) không có quyền root (cần đăng nhập root hoặc sudo không hỏi mật khẩu)" 71
. "$R/etc/os-release" 2>/dev/null || die "Không đọc được /etc/os-release" 72
CODENAME="\${UBUNTU_CODENAME:-$VERSION_CODENAME}"
echo "== VPS: $PRETTY_NAME ($(uname -m)), tài khoản $(id -un)"
APT="env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 -y -q"

# ---- Swap cho VPS RAM nhỏ (build image hay hết RAM)
if [ "$WANT_SWAP" = "1" ]; then
  if [ "$(free -m | awk '/Swap:/{print $2}')" -gt 0 ] 2>/dev/null; then echo "== Swap: đã có, bỏ qua"
  elif [ -e "$R/swapfile" ]; then echo "== Swap: /swapfile đã tồn tại, bỏ qua"
  else
    echo "== Thêm 2 GB swap (/swapfile)"
    { asroot fallocate -l 2G "$R/swapfile" || asroot dd if=/dev/zero of="$R/swapfile" bs=1M count=2048 status=none; } \\
      && asroot chmod 600 "$R/swapfile" && asroot mkswap "$R/swapfile" >/dev/null && asroot swapon "$R/swapfile" \\
      && { grep -q '^/swapfile ' "$R/etc/fstab" 2>/dev/null || echo '/swapfile none swap sw 0 0' | asroot tee -a "$R/etc/fstab" >/dev/null; } \\
      && echo "  ✓ swap 2 GB đã bật" || echo "  ! không thêm được swap (tiếp tục cài Docker)"
  fi
fi

HAVE_DOCKER=0; command -v docker >/dev/null 2>&1 && HAVE_DOCKER=1
HAVE_COMPOSE=0; [ "$HAVE_DOCKER" = "1" ] && DK compose version >/dev/null 2>&1 && HAVE_COMPOSE=1

case "$ID $ID_LIKE" in
  *ubuntu*|*debian*) FAMILY=deb ;;
  *) FAMILY=other ;;
esac
DID="$ID"; case "$ID" in ubuntu|debian|raspbian) ;; *) [[ " $ID_LIKE " == *" ubuntu "* ]] && DID=ubuntu || DID=debian ;; esac

if [ "$HAVE_DOCKER" = "1" ] && [ "$HAVE_COMPOSE" = "1" ]; then
  echo "== Docker $(docker --version | sed -E 's/^Docker version ([^,]+).*/\\1/') và Compose $(DK compose version --short 2>/dev/null) đã có sẵn, không cài lại"
elif [ "$FAMILY" = "deb" ]; then
  if [ "$HAVE_DOCKER" = "0" ] || ! dpkg -s docker.io >/dev/null 2>&1; then
    echo "== Thêm kho apt chính thức của Docker ($DID $CODENAME)"
    asroot $APT update || die "apt-get update lỗi"
    asroot $APT install ca-certificates curl || die "Không cài được ca-certificates/curl"
    asroot install -m 0755 -d "$R/etc/apt/keyrings"
    asroot curl -fsSL "https://download.docker.com/linux/$DID/gpg" -o "$R/etc/apt/keyrings/docker.asc" || die "Không tải được khóa GPG của Docker (kiểm tra mạng của VPS)"
    asroot chmod a+r "$R/etc/apt/keyrings/docker.asc"
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$DID $CODENAME stable" | asroot tee "$R/etc/apt/sources.list.d/docker.list" >/dev/null
    OFFICIAL=1
    asroot $APT update || OFFICIAL=0
    if [ "$OFFICIAL" = "1" ]; then
      if [ "$HAVE_DOCKER" = "0" ]; then
        echo "== Cài docker-ce, containerd, buildx, compose plugin"
        asroot $APT install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin || OFFICIAL=0
      else
        echo "== Docker đã có, chỉ cài thêm Compose plugin"
        asroot $APT install docker-compose-plugin || OFFICIAL=0
      fi
    fi
    if [ "$OFFICIAL" = "0" ]; then
      echo "! Kho Docker chưa hỗ trợ $DID $CODENAME, dùng gói của hệ điều hành"
      asroot rm -f "$R/etc/apt/sources.list.d/docker.list"; asroot $APT update >/dev/null
      if [ "$HAVE_DOCKER" = "0" ]; then asroot $APT install docker.io || die "Cài docker.io lỗi"; fi
      asroot $APT install docker-compose-v2 || asroot $APT install docker-compose-plugin || die "Không cài được Docker Compose"
    fi
  else
    echo "== Docker (gói docker.io của hệ điều hành) đã có, cài thêm docker-compose-v2"
    asroot $APT update && asroot $APT install docker-compose-v2 || die "Không cài được docker-compose-v2"
  fi
else
  [ "$HAVE_DOCKER" = "1" ] && die "Docker đã có nhưng thiếu Compose plugin; distro $ID chưa được hỗ trợ cài tự động, cài gói docker-compose-plugin bằng tay" 73
  echo "== $ID: dùng script chính thức get.docker.com"
  T=$(mktemp); curl -fsSL https://get.docker.com -o "$T" || die "Không tải được get.docker.com"
  asroot sh "$T" || { rm -f "$T"; die "Script cài Docker lỗi"; }; rm -f "$T"
fi

echo "== Bật dịch vụ Docker khi khởi động"
command -v systemctl >/dev/null 2>&1 && asroot systemctl enable --now docker >/dev/null 2>&1 || true
if [ "$WANT_GROUP" = "1" ] && [ "$(id -u)" != "0" ]; then
  asroot usermod -aG docker "$(id -un)" && echo "  ✓ thêm $(id -un) vào nhóm docker (có hiệu lực từ lần đăng nhập SSH sau)"
fi

echo "== Kiểm tra"
command -v docker >/dev/null 2>&1 || die "Không thấy lệnh docker sau khi cài"
DK info >/dev/null 2>&1 || die "Docker đã cài nhưng dịch vụ chưa chạy (systemctl status docker)"
DK compose version >/dev/null 2>&1 || die "Thiếu Docker Compose plugin"
echo "  ✓ $(docker --version)"
echo "  ✓ Docker Compose $(DK compose version --short 2>/dev/null)"
if DK run --rm hello-world >/dev/null 2>&1; then echo "  ✓ chạy thử container hello-world được"; else echo "  ! chưa chạy thử được hello-world (có thể do mạng tới Docker Hub)"; fi
echo "✅ Docker sẵn sàng. Giờ có thể thêm dự án kiểu Docker Compose và bấm Cài lần đầu."
notify "🐳 [$SRV] Đã cài Docker + Compose"
`;
}

const parseKV = (out) => { const o = {}; String(out).split('\n').forEach((l) => { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) o[m[1]] = m[2].trim(); }); return o; };

function summarize(kv) {
  const mem = Number(kv.MEM_MB) || 0, swap = Number(kv.SWAP_MB) || 0;
  const family = /ubuntu|debian/.test(`${kv.OS_ID} ${kv.OS_LIKE}`) ? 'deb' : (kv.OS_ID ? 'other' : '');
  return {
    os: kv.OS_NAME || kv.OS_ID || '', osId: kv.OS_ID || '', codename: kv.OS_CODENAME || '', arch: kv.ARCH || '', user: kv.USER || '',
    root: kv.ROOT === '1', canRoot: kv.ROOT === '1' || kv.SUDO === 'ok',
    docker: kv.DOCKER_V || '', dockerActive: kv.DOCKER_ACTIVE === '1', compose: kv.COMPOSE_V || '', composeLegacy: kv.COMPOSE_LEGACY || '',
    inGroup: kv.INGROUP === '1', memMB: mem, swapMB: swap,
    method: family === 'deb' ? 'apt' : family ? 'get.docker.com' : '',
    needSwap: mem > 0 && mem < 4000 && swap === 0,
    ready: !!kv.DOCKER_V && !!kv.COMPOSE_V && kv.DOCKER_ACTIVE === '1',
  };
}

module.exports = { CHECK, installScript, parseKV, summarize };
