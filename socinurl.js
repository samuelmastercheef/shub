'use strict';
// Chuẩn hoá địa chỉ Socin: bỏ khoảng trắng, đường dẫn và "/" cuối; tên miền cũ (social.sprime.net, kể cả gõ nhầm) → https://app.socin.org.
const SOCIN_URL = 'https://app.socin.org';
function socinBase(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  if (!/^[a-z]+:\/\//i.test(s)) s = 'https://' + s;
  const m = s.match(/^(https?):\/\/([^/?#\s]+)/i);
  if (!m) return s.replace(/\/+$/, '');
  const host = m[2].toLowerCase();
  if (/(^|\.)sprimet?\.net(:\d+)?$/.test(host) || host === 'socin.org' || host === 'www.socin.org') return SOCIN_URL;
  return `${m[1].toLowerCase()}://${host}`;
}
module.exports = { socinBase, SOCIN_URL };
