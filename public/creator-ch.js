// S Creator · thẻ "Kênh đăng qua API" ở tab Kết nối: YouTube cài trên máy + nút Đồng bộ 2 bên với Socin. Máy chủ: creatorch.js.
(() => {
  const PN = { tiktok: 'TikTok', threads: 'Threads', youtube: 'YouTube' };
  const ago = (t) => { if (!t) return 'chưa'; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'vừa xong' : m < 60 ? m + ' phút trước' : new Date(t).toLocaleString('vi-VN'); };
  let REP = null;
  async function render() {
    const box = $('ch_card'); if (!box) return;
    let S; try { S = await api('/api/cr/ch/state'); } catch (e) { box.innerHTML = '<h2>Kênh đăng qua API</h2><div class="err">' + E(e.message) + '</div>'; return; }
    const y = S.youtube, so = S.socin, sy = (so && so.youtube) || null;
    const accs = (so && so.accounts) || [];
    const same = sy && sy.enabled && y.clientId && sy.client_id === y.clientId;
    const rep = REP || (S.lastSync && S.lastSync.report) || [];
    box.innerHTML = `<h2>Kênh đăng qua API</h2>
<p class="mut" style="font-size:12.5px;margin-top:0">Kênh có API (YouTube, TikTok, Threads) đăng thẳng, không cần xuất gói. Dùng kênh đã nối trên Socin, hoặc tự cài YouTube ngay trên máy này. Facebook và Zalo vẫn xuất gói để người bấm đăng.</p>
<div class="row"><button class="cta" id="ch_sync" ${S.linked ? '' : 'disabled'}>🔄 Đồng bộ 2 bên với Socin</button><label style="display:flex;gap:6px;align-items:center;margin:0;font-weight:400"><input type="checkbox" id="ch_push" checked> đẩy kênh YouTube trên máy lên Socin</label>
<span class="mut" style="font-size:12.5px">${S.linked ? 'Lần cuối: ' + ago(S.lastSync && S.lastSync.at) : 'Chưa đăng nhập Socin (đăng nhập ở Socin Studio hoặc dán token bên dưới)'}</span></div>
${rep.length ? `<div style="font-size:12.5px;margin-bottom:10px">${rep.map((x) => '<div>• ' + E(x) + '</div>').join('')}</div>` : ''}
<div class="grid2"><div>
<b>Trên Socin</b> <span class="mut" style="font-size:12px">(khoá, token ở lại Socin)</span>
${so ? (accs.length ? accs.map((a) => `<div style="font-size:13px">• ${E(PN[a.platform] || a.platform)}: ${E(a.display_name || a.id)} <span class="badge ${a.status === 'online' ? 'pub' : 'arc'}">${E(a.status || '')}</span></div>`).join('') : '<div class="mut" style="font-size:13px">Chưa có kênh nào.</div>')
      + `<div class="mut" style="font-size:12.5px;margin-top:6px">YouTube trên Socin: ${sy && sy.enabled ? 'đã có app Google' + (sy.source === 'tenant' ? ' của doanh nghiệp' : ' của máy chủ') + ` · tối đa ${E(sy.per_day)} video/ngày mỗi kênh` : 'chưa có app Google'}</div>`
      + `<div style="font-size:12.5px;margin-top:4px">Nối thêm trên Socin: ${[['YouTube', sy && sy.connect_url], ['TikTok', so.links && so.links.tiktok], ['Threads', so.links && so.links.threads]].filter((x) => x[1]).map((x) => `<a href="${E(x[1])}" target="_blank" rel="noopener">${x[0]}</a>`).join(' · ')}</div>`
    : '<div class="mut" style="font-size:13px">Bấm Đồng bộ để lấy danh sách kênh từ Socin.</div>'}
</div><div>
<b>YouTube trên máy này</b> <span class="mut" style="font-size:12px">(tự cài, tải video thẳng từ máy)</span>
${sy && sy.enabled ? `<div class="mut" style="font-size:12.5px">Socin dùng Client ID <code>${E(sy.client_id)}</code>. Dùng cùng Client ID này thì kênh nối ở đây đẩy lên Socin được. ${y.clientId ? (same ? '<span class="badge pub">trùng</span>' : '<span class="badge arc">khác</span>') : ''}</div>` : ''}
<label>Client ID<input id="ch_cid" value="${E(y.clientId)}" placeholder="…apps.googleusercontent.com"></label>
<label><span>Client secret ${y.hasApp ? '<span class="badge pub">đã lưu</span>' : ''}</span><input id="ch_sec" type="password" placeholder="${y.hasApp ? '••••••• (để trống = giữ nguyên)' : 'GOCSPX-…'}"></label>
<label>Quyền riêng tư khi đăng<select id="ch_prv">${[['private', 'Riêng tư (kiểm rồi tự bật công khai)'], ['unlisted', 'Không công khai'], ['public', 'Công khai']].map(([v, n]) => `<option value="${v}" ${y.privacy === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
<div class="mut" style="font-size:12px">Trong Google Cloud → OAuth client (loại Web), thêm địa chỉ chuyển hướng: <code>${E(y.redirectUri)}</code></div>
<div class="row" style="margin-top:8px"><button class="ghost" id="ch_save">Lưu app</button><button class="cta" id="ch_conn" ${y.hasApp ? '' : 'disabled'}>➕ Nối kênh YouTube</button></div>
${y.channels.map((c) => `<div style="font-size:13px">• ${E(c.title)} ${c.onSocin ? '<span class="badge pub">đã có trên Socin</span>' : '<span class="badge prv">chỉ trên máy</span>'} <button class="ghost s ch_rm" data-id="${E(c.channelId)}">Gỡ</button></div>`).join('') || '<div class="mut" style="font-size:13px">Chưa nối kênh nào.</div>'}
</div></div>`;
    const reloadAcc = async () => { try { ACC = (await api('/api/cr/socin/accounts')).accounts; } catch {} };
    $('ch_sync').onclick = async function () { this.disabled = true; this.textContent = 'Đang đồng bộ…'; try { const r = await api('/api/cr/ch/sync', { push: $('ch_push').checked }); REP = r.report.length ? r.report : ['Đã đồng bộ, không có gì mới']; say(`Đã đồng bộ: ${r.updated} bài cập nhật trạng thái, ${r.uploaded} video tải lên`); await reloadAcc(); } catch (e) { say(e.message, 1); } render(); };
    $('ch_save').onclick = async () => { try { await api('/api/cr/ch/yt/app', { clientId: $('ch_cid').value.trim(), clientSecret: $('ch_sec').value.trim() || undefined, privacy: $('ch_prv').value }); say('Đã lưu'); render(); } catch (e) { say(e.message, 1); } };
    $('ch_prv').onchange = async () => { try { await api('/api/cr/ch/yt/app', { privacy: $('ch_prv').value }); say('Đã lưu'); } catch (e) { say(e.message, 1); } };
    $('ch_conn').onclick = async () => {
      try { const r = await api('/api/cr/ch/yt/connect', {}); window.open(r.url, '_blank', 'noopener'); say('Đăng nhập Google ở cửa sổ mới, bấm Cho phép, rồi quay lại đây'); const t0 = (await api('/api/cr/ch/state')).youtube.channels.length; let n = 0; const iv = setInterval(async () => { n++; try { const s = await api('/api/cr/ch/state'); if (s.youtube.channels.length !== t0 || n > 60) { clearInterval(iv); await reloadAcc(); render(); } } catch { clearInterval(iv); } }, 3000); } catch (e) { say(e.message, 1); }
    };
    document.querySelectorAll('.ch_rm').forEach((b) => b.onclick = async () => { if (!confirm('Gỡ kênh này khỏi S Creator trên máy? (không ảnh hưởng kênh trên Socin)')) return; try { await api('/api/cr/ch/yt/remove', { channelId: b.dataset.id }); await reloadAcc(); render(); } catch (e) { say(e.message, 1); } });
  }
  const orig = LOAD.cn;
  LOAD.cn = async () => { await orig(); if (!$('ch_card')) $('tp_cn').insertAdjacentHTML('afterbegin', '<div class="card" id="ch_card"><h2>Kênh đăng qua API</h2><div class="mut">Đang tải…</div></div>'); render(); };
})();
