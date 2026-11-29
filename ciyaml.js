// Socin CI: đọc YAML (đủ cho file workflow GitHub Actions) và tính biểu thức ${{ }}.
// Không dùng thư viện ngoài. Hỗ trợ: map, list, chuỗi trích dẫn, khối | và >, {..} [..] trên một hoặc nhiều dòng.

// ---------- YAML ----------
function stripComment(s) {
  let q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) { if (q === "'" && s[i + 1] === "'") { i++; continue; } q = ''; } else if (q === '"' && c === '\\') i++; continue; }
    if (c === '"' || c === "'") { if (i === 0 || /[\s:\[{,-]/.test(s[i - 1])) q = c; continue; }
    if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).replace(/\s+$/, '');
  }
  return s.replace(/\s+$/, '');
}
function scalar(s) {
  s = s.trim();
  if (s === '' || s === '~' || s === 'null' || s === 'Null' || s === 'NULL') return null;
  if (s[0] === "'" && s.endsWith("'") && s.length > 1) return s.slice(1, -1).replace(/''/g, "'");
  if (s[0] === '"' && s.endsWith('"') && s.length > 1) { try { return JSON.parse(s.replace(/\\'/g, "'").replace(/\t/g, '\\t')); } catch { return s.slice(1, -1); } }
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  if (/^[-+]?\d+$/.test(s) && s.length < 16) return Number(s);
  if (/^[-+]?(\d+\.\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return Number(s);
  return s;
}
function parseFlow(src) {
  let i = 0;
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  function value() {
    ws();
    const c = src[i];
    if (c === '{') {
      i++; const o = {};
      for (;;) {
        ws(); if (src[i] === '}') { i++; return o; } if (i >= src.length) throw new Error('YAML: thiếu }');
        const k = String(value(true)); ws();
        let v = null; if (src[i] === ':') { i++; v = value(); }
        o[k] = v; ws(); if (src[i] === ',') i++;
      }
    }
    if (c === '[') {
      i++; const a = [];
      for (;;) {
        ws(); if (src[i] === ']') { i++; return a; } if (i >= src.length) throw new Error('YAML: thiếu ]');
        a.push(value()); ws(); if (src[i] === ',') i++;
      }
    }
    if (c === '"' || c === "'") {
      const st = i; i++;
      while (i < src.length) { if (src[i] === '\\' && c === '"') { i += 2; continue; } if (src[i] === c) { if (c === "'" && src[i + 1] === "'") { i += 2; continue; } break; } i++; }
      i++; return scalar(src.slice(st, i));
    }
    const st = i;
    while (i < src.length && !/[,\]}]/.test(src[i]) && !(src[i] === ':' && /[\s,\]}]/.test(src[i + 1] || ' '))) i++;
    return scalar(src.slice(st, i));
  }
  const v = value(); return v;
}
const balanced = (s) => {
  let d = 0, q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = ''; else if (c === '\\' && q === '"') i++; continue; }
    if (c === '"' || c === "'") q = c; else if (c === '{' || c === '[') d++; else if (c === '}' || c === ']') d--;
  }
  return d <= 0;
};
const KEY = /^((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s'"{\[#\-?][^#]*?|-[^\s][^#]*?|\?[^\s][^#]*?))\s*:(?:\s+|$)/;

function parseYaml(src) {
  const L = String(src).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\t/g, '  ').split('\n');
  let i = 0;
  const ind = (s) => s.match(/^ */)[0].length;
  const blank = (s) => /^\s*(#.*)?$/.test(s) || /^(---|\.\.\.)\s*$/.test(s);
  const next = () => { while (i < L.length && blank(L[i])) i++; return i < L.length ? i : -1; };
  const isItem = (t) => t === '-' || t.startsWith('- ');

  function blockScalar(head, parentInd) {
    const fold = head[0] === '>'; const chomp = /-/.test(head) ? '-' : /\+/.test(head) ? '+' : '';
    const ex = head.match(/\d/);
    const out = []; let bi = ex ? parentInd + Number(ex[0]) : -1;
    while (i < L.length) {
      const s = L[i];
      if (/^\s*$/.test(s)) { out.push(''); i++; continue; }
      const n = ind(s);
      if (bi < 0) { if (n <= parentInd) break; bi = n; }
      if (n < bi) break;
      out.push(s.slice(bi)); i++;
    }
    let trail = 0; while (out.length && out[out.length - 1] === '') { out.pop(); trail++; }
    let txt;
    if (fold) {
      txt = ''; for (let k = 0; k < out.length; k++) { const a = out[k]; if (k === 0) { txt = a; continue; } const prev = out[k - 1]; txt += (a === '' || prev === '' || /^\s/.test(a) || /^\s/.test(prev)) ? '\n' + a : ' ' + a; }
    } else txt = out.join('\n');
    if (chomp === '-') return txt;
    if (chomp === '+') return txt + '\n'.repeat(trail + 1);
    return out.length ? txt + '\n' : '';
  }
  function inlineValue(rest, myInd) {
    // giá trị sau "key:" hoặc "- " trên cùng dòng
    if (/^[|>][-+0-9]*$/.test(rest)) return blockScalar(rest, myInd);
    if (rest[0] === '{' || rest[0] === '[') {
      let s = rest;
      while (!balanced(s) && i < L.length) { s += ' ' + stripComment(L[i].trim()); i++; }
      return parseFlow(s);
    }
    if (rest[0] === '&' || rest[0] === '*' || rest.startsWith('!!')) rest = rest.replace(/^(&\S+|!!\S+)\s*/, '');
    // chuỗi thường kéo dài nhiều dòng (dòng sau thụt sâu hơn, không phải key/item)
    let s = rest;
    if (!(s[0] === '"' || s[0] === "'")) {
      while (i < L.length && !blank(L[i]) && ind(L[i]) > myInd && !KEY.test(L[i].trim()) && !isItem(L[i].trim())) { s += ' ' + stripComment(L[i].trim()); i++; }
    } else {
      while (i < L.length && !(new RegExp(s[0] === '"' ? '"\\s*$' : "'\\s*$").test(s) && s.length > 1) && i < L.length) { s += ' ' + L[i].trim(); i++; }
    }
    return scalar(s);
  }
  function block(n) {
    const k = next(); if (k < 0) return null;
    const t = L[k].slice(n);
    return isItem(t) ? seq(n) : map(n);
  }
  function map(n) {
    const o = {};
    for (;;) {
      const k = next(); if (k < 0 || ind(L[k]) !== n) break;
      const t = stripComment(L[k].slice(n));
      if (isItem(t)) break;
      const m = t.match(KEY);
      if (!m) throw new Error(`YAML dòng ${k + 1}: không hiểu "${t.slice(0, 60)}"`);
      const key = String(scalar(m[1]));
      const rest = t.slice(m[0].length).trim();
      i = k + 1;
      if (rest === '' || /^[&!][^\s]*$/.test(rest)) {
        const j = next();
        if (j >= 0 && ind(L[j]) > n) o[key] = block(ind(L[j]));
        else if (j >= 0 && ind(L[j]) === n && isItem(L[j].slice(n))) o[key] = seq(n);
        else o[key] = null;
      } else o[key] = inlineValue(rest, n);
    }
    return o;
  }
  function seq(n) {
    const a = [];
    for (;;) {
      const k = next(); if (k < 0 || ind(L[k]) !== n) break;
      const t = L[k].slice(n);
      if (!isItem(t)) break;
      const content = t.slice(1).replace(/^ +/, '');
      const col = n + (t.length - t.slice(1).replace(/^ +/, '').length);
      if (stripComment(content) === '') {
        i = k + 1; const j = next();
        a.push(j >= 0 && ind(L[j]) > n ? block(ind(L[j])) : null);
      } else if (KEY.test(stripComment(content)) || isItem(content)) {
        L[k] = ' '.repeat(col) + content; i = k;
        a.push(isItem(content) ? seq(col) : map(col));
      } else { i = k + 1; a.push(inlineValue(stripComment(content), n)); }
    }
    return a;
  }
  const k = next(); if (k < 0) return null;
  return block(ind(L[k]));
}

// ---------- Biểu thức ${{ }} ----------
function tokenize(s) {
  const out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "'") { let v = ''; i++; while (i < s.length) { if (s[i] === "'") { if (s[i + 1] === "'") { v += "'"; i += 2; continue; } break; } v += s[i++]; } i++; out.push({ t: 'str', v }); continue; }
    const two = s.slice(i, i + 2);
    if (['==', '!=', '&&', '||', '<=', '>='].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('!<>(),[]'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if (c === '.' && out.length && out[out.length - 1].t === 'op' && out[out.length - 1].v === ']') { i++; continue; }
    const m = s.slice(i).match(/^(-?\d+(\.\d+)?|0x[0-9a-f]+)/i);
    if (m && !/[A-Za-z_]/.test(s[i + m[0].length] || '')) { out.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
    const id = s.slice(i).match(/^[A-Za-z_][\w-]*(\.[\w*-]+)*/);
    if (id) { out.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    throw new Error('Biểu thức lạ: ' + s);
  }
  return out;
}
const isNum = (v) => typeof v === 'number';
function toNum(v) { if (v === null || v === undefined) return 0; if (typeof v === 'boolean') return v ? 1 : 0; if (typeof v === 'string') return v.trim() === '' ? 0 : Number(v); if (isNum(v)) return v; return NaN; }
function eq(a, b) {
  if (a === undefined) a = null; if (b === undefined) b = null;
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  if (typeof a === typeof b && (typeof a !== 'object' || a === null)) return a === b;
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) return a === b;
  const x = toNum(a), y = toNum(b); return !Number.isNaN(x) && x === y;
}
const truthy = (v) => !(v === false || v === 0 || v === '' || v === null || v === undefined || Number.isNaN(v));
function getPath(obj, parts) {
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return null;
    if (p === '*') { cur = Array.isArray(cur) ? cur : Object.values(cur); continue; }
    if (Object.prototype.hasOwnProperty.call(cur, p)) { cur = cur[p]; continue; }
    const k = Object.keys(cur).find((x) => x.toLowerCase() === String(p).toLowerCase());
    cur = k === undefined ? null : cur[k];
  }
  return cur === undefined ? null : cur;
}
const toStr = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function evaluate(expr, ctx) {
  const tk = tokenize(String(expr)); let p = 0;
  const peek = () => tk[p]; const isOp = (v) => tk[p] && tk[p].t === 'op' && tk[p].v === v;
  function or() { let l = and(); while (isOp('||')) { p++; const r = and(); l = truthy(l) ? l : r; } return l; }
  function and() { let l = cmp(); while (isOp('&&')) { p++; const r = cmp(); l = truthy(l) ? r : l; } return l; }
  function cmp() {
    let l = unary();
    while (tk[p] && tk[p].t === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(tk[p].v)) {
      const op = tk[p++].v; const r = unary();
      if (op === '==') l = eq(l, r); else if (op === '!=') l = !eq(l, r);
      else { const x = typeof l === 'string' && typeof r === 'string' ? l.toLowerCase() : toNum(l), y = typeof l === 'string' && typeof r === 'string' ? r.toLowerCase() : toNum(r); l = op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y; }
    }
    return l;
  }
  function unary() { if (isOp('!')) { p++; return !truthy(unary()); } return post(primary()); }
  function post(v) { while (isOp('[')) { p++; const k = or(); if (!isOp(']')) throw new Error('Thiếu ]'); p++; v = getPath(v, [toStr(k)]); } return v; }
  function primary() {
    const t = peek(); if (!t) throw new Error('Biểu thức thiếu vế: ' + expr);
    if (isOp('(')) { p++; const v = or(); if (!isOp(')')) throw new Error('Thiếu )'); p++; return v; }
    p++;
    if (t.t === 'str' || t.t === 'num') return t.v;
    if (t.t === 'id') {
      if (t.v === 'true') return true; if (t.v === 'false') return false; if (t.v === 'null') return null;
      if (isOp('(')) {
        p++; const args = [];
        while (!isOp(')')) { args.push(or()); if (isOp(',')) p++; else if (!isOp(')')) throw new Error('Thiếu ) sau đối số'); }
        p++; return call(t.v, args);
      }
      return getPath(ctx, t.v.split('.'));
    }
    throw new Error('Không hiểu "' + t.v + '" trong: ' + expr);
  }
  function call(name, a) {
    const n = name.toLowerCase(); const s = (v) => toStr(v).toLowerCase();
    if (n === 'startswith') return s(a[0]).startsWith(s(a[1]));
    if (n === 'endswith') return s(a[0]).endsWith(s(a[1]));
    if (n === 'contains') return Array.isArray(a[0]) ? a[0].some((x) => eq(x, a[1])) : s(a[0]).includes(s(a[1]));
    if (n === 'format') return toStr(a[0]).replace(/\{(\d+)\}/g, (m, k) => toStr(a[Number(k) + 1]));
    if (n === 'join') return Array.isArray(a[0]) ? a[0].map(toStr).join(a.length > 1 ? toStr(a[1]) : ',') : toStr(a[0]);
    if (n === 'tojson') return JSON.stringify(a[0], null, 2);
    if (n === 'fromjson') { try { return JSON.parse(toStr(a[0])); } catch { return null; } }
    if (n === 'hashfiles') return '';
    if (n === 'success') return (ctx.job && ctx.job.status) !== 'failure' && (ctx.job && ctx.job.status) !== 'cancelled';
    if (n === 'failure') return (ctx.job && ctx.job.status) === 'failure';
    if (n === 'always') return true;
    if (n === 'cancelled') return (ctx.job && ctx.job.status) === 'cancelled';
    throw new Error('Hàm chưa hỗ trợ: ' + name + '()');
  }
  const v = or(); if (p < tk.length) throw new Error('Thừa phần cuối trong biểu thức: ' + expr);
  return v;
}
// Điều kiện "if:" (có hoặc không bọc ${{ }}); không có hàm trạng thái thì ngầm thêm success() như GitHub
function evalIf(cond, ctx) {
  if (cond === undefined || cond === null || cond === '') return truthy(evaluate('success()', ctx));
  if (typeof cond === 'boolean') return cond && truthy(evaluate('success()', ctx));
  let e = String(cond).trim(); const m = e.match(/^\$\{\{([\s\S]*)\}\}$/); if (m) e = m[1];
  const v = truthy(evaluate(e, ctx));
  return /\b(success|failure|always|cancelled)\s*\(/i.test(e) ? v : v && truthy(evaluate('success()', ctx));
}
const interp = (s, ctx) => (typeof s === 'string' ? s.replace(/\$\{\{([\s\S]*?)\}\}/g, (m, e) => toStr(evaluate(e, ctx))) : s);

// Lọc nhánh kiểu GitHub: * không qua "/", ** qua mọi thứ, ! để loại
function globMatch(pats, name) {
  if (!pats) return true;
  const list = Array.isArray(pats) ? pats : [pats];
  let hit = false;
  for (const raw of list) {
    const neg = String(raw).startsWith('!'); const pat = neg ? String(raw).slice(1) : String(raw);
    const re = new RegExp('^' + pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '.').replace(/\u0000/g, '.*') + '$');
    if (re.test(name)) hit = !neg;
  }
  return hit;
}

module.exports = { parseYaml, evaluate, evalIf, interp, globMatch, truthy, toStr };
