/* 画面共通：申請の抽出・一覧の部品 */
import { S, userName, userOf, deptName, actor, today, hasNewComments } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, fmtDate, fmtTs, toMs, statusBadge, money, stateBox, loadingBox, th, sortRows, avatar } from "../ui.js";

export const go = h => { location.hash = h; };
export const allClaims = () => [...S.claims.values()];
export const myClaims = () => allClaims().filter(c => c.owner === S.uid);
/* 自分が承認できる承認待ち */
export const pendingForMe = () => allClaims().filter(c => D.canTransition("approve", c, actor(), S.settings) || (c.status === "submitted" && c.owner !== S.uid && D.canTransition("return", c, actor(), S.settings)));
export const submittedDate = c => { const ms = toMs(c.submittedAt); return ms ? D.ymd(new Date(ms)) : null; };
export const ageDays = (t) => { const ms = toMs(t); return ms ? Math.floor((Date.now() - ms) / 86400000) : 0; };
export function isLongPending(c) {
  const n = S.settings.longPendingDays || 5;
  if (c.status === "submitted") return ageDays(c.submittedAt) >= n;
  if (c.status === "approved") return ageDays(c.approvedAt) >= n;
  if (c.status === "scheduled") return c.scheduledPayDate && c.scheduledPayDate < today();
  return false;
}
/* 支払予定日の見込み：確定していればその日、未確定なら規定の支払日 */
export function expectedPayDate(c) {
  if (c.scheduledPayDate) return { date: c.scheduledPayDate, fixed: true };
  const sd = submittedDate(c) || today();
  return { date: D.standardPayDate(sd, S.settings), fixed: false };
}
export const claimTitle = c => c.title || (c.kind === "transport"
  ? (c.lines?.[0] ? `${c.lines[0].from || ""} → ${c.lines[0].to || ""}` : "交通費") + (c.lineCount > 1 ? ` ほか${c.lineCount - 1}件` : "")
  : (c.lines?.[0]?.purpose || c.lines?.[0]?.payee || "経費") + (c.lineCount > 1 ? ` ほか${c.lineCount - 1}件` : ""));
export const kindLabel = c => c.kind === "transport" ? (c.transportType === "commute" ? "通勤交通費" : "業務交通費") : "経費";
export const periodLabel = c => !c.firstDate ? "—" : c.firstDate === c.lastDate ? fmtDate(c.firstDate) : `${fmtDate(c.firstDate)}〜${fmtDate(c.lastDate)}`;
export function matchText(c, q) {
  if (!q) return true;
  const hay = [c.no, c.title, c.ownerName, userName(c.owner), deptName(c.departmentId), c.note, ...(c.lines || []).flatMap(l => [l.payee, l.purpose, l.from, l.to, l.category])].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}
export const SORTERS = {
  no: c => c.no || "", owner: c => userName(c.owner), dept: c => deptName(c.departmentId), date: c => c.lastDate || "",
  total: c => c.total | 0, status: c => D.FLOW.indexOf(c.status), submitted: c => toMs(c.submittedAt) || toMs(c.updatedAt), pay: c => c.scheduledPayDate || "",
};

/* 申請一覧（デスクトップは表、スマホは行リスト） */
export function claimTable(list, { sort = { key: "submitted", dir: "desc" }, select = null, showOwner = true, from = "", empty = "該当する申請はありません", emptyBody = "", loading = false, columns = {} } = {}) {
  if (loading) return loadingBox(5);
  if (!list.length) return stateBox({ icon: "inbox", title: empty, body: emptyBody });
  const rows = sortRows(list, sort.key, sort.dir, SORTERS);
  const q = from ? `?from=${from}` : "";
  const sel = select ? new Set(select.selected) : null;
  const selectable = c => select && select.can(c);
  const allSel = select && rows.filter(selectable).length > 0 && rows.filter(selectable).every(c => sel.has(c.id));
  const desktop = `<div class="table-wrap only-desktop"><table class="tbl"><thead><tr>
    ${select ? `<th class="w-check"><input type="checkbox" data-selall aria-label="すべて選択"${allSel ? " checked" : ""}></th>` : ""}
    ${th("申請番号", "no", sort)}${showOwner ? th("申請者", "owner", sort) : ""}${th("事業部", "dept", sort)}<th>内容</th>${th("利用日", "date", sort)}
    ${columns.pay ? th("支払予定日", "pay", sort) : th("申請日", "submitted", sort)}${th("金額", "total", sort, "r")}${th("状態", "status", sort)}</tr></thead><tbody>
    ${rows.map(c => `<tr class="click${sel && sel.has(c.id) ? " sel" : ""}" data-href="#/claim/${esc(c.id)}${q}">
      ${select ? `<td class="w-check">${selectable(c) ? `<input type="checkbox" data-sel="${esc(c.id)}" aria-label="${esc(c.no)}を選択"${sel.has(c.id) ? " checked" : ""}>` : ""}</td>` : ""}
      <td class="num small">${esc(c.no)}</td>
      ${showOwner ? `<td class="nw"><span class="who">${avatar({ ...userOf(c.owner), name: userName(c.owner) !== "—" ? userName(c.owner) : c.ownerName }, "sm")}${esc(userName(c.owner) !== "—" ? userName(c.owner) : c.ownerName)}</span></td>` : ""}
      <td class="small nw" title="${esc(deptName(c.departmentId))}">${esc(deptName(c.departmentId).replace(/（.*?）/, ""))}</td>
      <td><div class="cell-main"><b>${esc(claimTitle(c))}</b><span>${kindLabel(c)}・${c.lineCount || 0}明細${flags(c)}</span></div></td>
      <td class="num small">${periodLabel(c)}</td>
      <td class="num small">${columns.pay ? (c.scheduledPayDate ? fmtDate(c.scheduledPayDate, { wd: true }) : "—") : fmtDate(toMs(c.submittedAt) ? new Date(toMs(c.submittedAt)) : null)}</td>
      <td class="r">${money(c.total)}</td><td>${statusBadge(c.status)}</td></tr>`).join("")}
    </tbody></table></div>`;
  const mobile = `<div class="list only-mobile">${rows.map(c => `<a class="list-item" href="#/claim/${esc(c.id)}${q}">
      ${select && selectable(c) ? `<input type="checkbox" data-sel="${esc(c.id)}" aria-label="${esc(c.no)}を選択"${sel.has(c.id) ? " checked" : ""}>` : `<span class="li-icon">${icon(c.kind === "transport" ? "train" : "receipt")}</span>`}
      <span class="li-main"><b>${esc(claimTitle(c))}</b><span>${showOwner ? esc(userName(c.owner)) + "・" : ""}${periodLabel(c)}・${esc(deptName(c.departmentId))}</span>${c.commentCount ? `<span>${commentTag(c)}</span>` : ""}</span>
      <span class="li-side">${money(c.total)}${statusBadge(c.status)}</span></a>`).join("")}</div>`;
  return desktop + mobile;
}
export function commentTag(c) {
  if (!c.commentCount) return "";
  const nw = hasNewComments(c);
  return `<span class="tag${nw ? " new" : ""}" title="コメント${c.commentCount}件${nw ? "（新着あり）" : ""}">${icon("message", "sm")}${c.commentCount}${nw ? " 新着" : ""}</span>`;
}
function flags(c) {
  const f = [];
  const ct = commentTag(c); if (ct) f.push(ct);
  if (isLongPending(c)) f.push(`<span class="tag warn">長期未処理</span>`);
  if (c.status === "scheduled" && c.adhoc) f.push(`<span class="tag">臨時精算</span>`);
  return f.length ? " " + f.join(" ") : "";
}
/* 一覧のクリック・並び替え・選択を結び付ける */
export function bindTable(root, { sort, onSort, select, onSelect }) {
  root.querySelectorAll("tr[data-href]").forEach(tr => tr.addEventListener("click", e => { if (e.target.closest("input,button,a")) return; location.hash = tr.dataset.href; }));
  root.querySelectorAll("[data-sort]").forEach(b => b.onclick = () => { const k = b.dataset.sort; onSort(sort.key === k ? { key: k, dir: sort.dir === "asc" ? "desc" : "asc" } : { key: k, dir: k === "owner" || k === "dept" || k === "no" ? "asc" : "desc" }); });
  root.querySelectorAll("[data-sel]").forEach(cb => {
    cb.addEventListener("click", e => e.stopPropagation());
    cb.onchange = () => { const s = new Set(select.selected); cb.checked ? s.add(cb.dataset.sel) : s.delete(cb.dataset.sel); onSelect([...s]); };
  });
  const all = root.querySelector("[data-selall]");
  if (all) all.onchange = () => onSelect(all.checked ? select.visible : []);
}
export const errorBox = msg => stateBox({ icon: "alertCircle", title: "問題が発生しました", body: esc(msg), action: `<button class="btn sm" data-action="reload">${icon("refresh", "sm")}再読み込み</button>` });
export const sumTotal = list => D.sumInt(list, c => c.total);
export { fmtTs };
