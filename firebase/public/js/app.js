/* 起動・認証・レイアウト・ルーティング */
import { S, connect, ensureUserDoc, watchMe, startData, resetState, onChange, isAdmin, canApprove, role, errMsg } from "./store.js";
import { $, $$, esc, icon, toast, initials, confirmDialog } from "./ui.js";
import { ROLES } from "./domain.js";
import * as V from "./views/index.js";
import { setRefresher } from "./views/kit.js";

/* ---------- ルート定義 ---------- */
const ROUTES = {
  dashboard: { view: V.dashboard, admin: true },
  claims: { view: V.claimsAdmin, admin: true },
  transport: { view: V.claimsAdmin, admin: true, params: { kind: "transport" } },
  approvals: { view: V.approvals, approver: true },
  payments: { view: V.payments, admin: true },
  analytics: { view: V.analytics, admin: true },
  members: { view: V.members, admin: true },
  departments: { view: V.departments, admin: true },
  notices: { view: V.notices, admin: true },
  settings: { view: V.settings, admin: true },
  home: { view: V.home },
  new: { view: V.claimForm },
  edit: { view: V.claimForm },
  history: { view: V.history },
  schedule: { view: V.schedule },
  notifications: { view: V.notifications },
  me: { view: V.me },
  claim: { view: V.claimDetail },
};
function nav() {
  const unread = S.notifications.filter(n => !n.read).length;
  const pending = canApprove() ? V.pendingForMe().length : 0;
  const admin = isAdmin();
  const item = (r, ic, label, badge) => `<a href="#/${r}" data-r="${r}">${icon(ic)}<span>${label}</span>${badge ? `<span class="badge count">${badge > 99 ? "99+" : badge}</span>` : ""}</a>`;
  const mine = `${item("home", "home", "ホーム")}${item("new", "plus", "新規経費申請")}${item("new/transport", "train", "交通費申請")}${item("history", "history", "申請履歴")}${item("schedule", "calendarClock", "精算予定")}${item("notifications", "bell", "通知", unread)}${item("me", "user", "マイページ")}`;
  if (admin) return `<div class="nav-label">管理</div>${item("dashboard", "dashboard", "ダッシュボード")}${item("claims", "file", "経費申請管理")}${item("transport", "train", "交通費管理")}${item("approvals", "approve", "承認待ち", pending)}${item("payments", "wallet", "支払・精算管理")}${item("analytics", "chart", "経費分析")}
    <div class="nav-label">組織・設定</div>${item("members", "users", "従業員管理")}${item("departments", "building", "事業部管理")}${item("notices", "megaphone", "お知らせ")}${item("settings", "settings", "システム設定")}
    <div class="nav-label">自分の経費</div>${mine}`;
  if (canApprove()) return `<div class="nav-label">承認</div>${item("approvals", "approve", "承認待ち", pending)}<div class="nav-label">自分の経費</div>${mine}`;
  return mine;
}
function bottomNav() {
  const unread = S.notifications.filter(n => !n.read).length;
  const pending = canApprove() ? V.pendingForMe().length : 0;
  const a = (r, ic, label, badge) => `<a href="#/${r}" data-r="${r}">${icon(ic)}<span>${label}</span>${badge ? `<span class="badge count">${badge}</span>` : ""}</a>`;
  const fab = `<a href="#/new" data-r="new" class="primary"><span class="fab">${icon("plus")}</span><span>申請</span></a>`;
  if (isAdmin()) return a("dashboard", "dashboard", "ホーム") + a("approvals", "approve", "承認", pending) + fab + a("payments", "wallet", "支払") + `<a href="#" data-action="open-nav">${icon("menu")}<span>メニュー</span></a>`;
  if (canApprove()) return a("home", "home", "ホーム") + a("approvals", "approve", "承認", pending) + fab + a("history", "history", "履歴") + a("notifications", "bell", "通知", unread);
  return a("home", "home", "ホーム") + a("history", "history", "履歴") + fab + a("schedule", "calendarClock", "精算予定") + a("notifications", "bell", "通知", unread);
}

/* ---------- ルーティング ---------- */
let current = null; // {name, params, view}
function parseHash() {
  const h = (location.hash || "").replace(/^#\/?/, "");
  const [path, qs] = h.split("?");
  const parts = path.split("/").filter(Boolean);
  const q = Object.fromEntries(new URLSearchParams(qs || ""));
  let name = parts[0] || (isAdmin() ? "dashboard" : "home");
  const params = { ...q };
  if (name === "new" && parts[1] === "transport") params.kind = "transport";
  if ((name === "claim" || name === "edit") && parts[1]) params.id = parts[1];
  if (!ROUTES[name]) name = isAdmin() ? "dashboard" : "home";
  const r = ROUTES[name];
  if ((r.admin && !isAdmin()) || (r.approver && !canApprove())) name = "home";
  return { name, params: { ...(ROUTES[name].params || {}), ...params }, path };
}
function route() {
  if (!S.me || S.me.status !== "active") return;
  const { name, params, path } = parseHash();
  const view = ROUTES[name].view;
  if (current && current.view.leave) current.view.leave();
  current = { name, params, view, path };
  document.body.classList.remove("has-summary");
  $(".shell")?.classList.remove("nav-open");
  renderFrame();
  renderView(true);
  window.scrollTo(0, 0);
}
function activeKey() {
  if (!current) return "";
  if (current.name === "new") return current.params.kind === "transport" ? "new/transport" : "new";
  if (current.name === "claim" || current.name === "edit") return current.params.from || (isAdmin() ? "claims" : "history");
  return current.name;
}
function renderFrame() {
  const root = $("#app");
  if (!$(".shell", root)) {
    root.innerHTML = `<div class="shell">
      <aside class="sidebar" aria-label="メインメニュー">
        <a class="brand" href="#/"><span class="brand-mark">A</span><span class="brand-name"><b id="coName"></b><small>経費精算</small></span></a>
        <nav class="nav" id="nav"></nav>
        <div class="sidebar-foot" id="sideFoot"></div>
      </aside>
      <div class="main">
        <header class="topbar">
          <button class="icon-btn mobile-only" data-action="open-nav" aria-label="メニューを開く">${icon("menu")}</button>
          <div class="crumb" id="crumb"></div><h1 id="pageTitle"></h1>
          <span class="spacer"></span>
          <a class="icon-btn" href="#/notifications" aria-label="通知" id="bell">${icon("bell")}</a>
          <button class="user-chip" id="userChip" aria-haspopup="menu"></button>
        </header>
        <main class="content" id="view" tabindex="-1"></main>
      </div>
      <nav class="bottom-nav" id="bottomNav" aria-label="主要メニュー"></nav>
    </div>`;
    root.addEventListener("click", onGlobalClick);
  }
  $("#coName").textContent = S.settings.company || "経費精算";
  $("#nav").innerHTML = nav();
  $("#bottomNav").innerHTML = bottomNav();
  const key = activeKey();
  $$("#nav a, #bottomNav a").forEach(a => a.dataset.r === key ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  const unread = S.notifications.filter(n => !n.read).length;
  $("#bell").innerHTML = icon("bell") + (unread ? `<span class="dot">${unread > 99 ? "99+" : unread}</span>` : "");
  $("#userChip").innerHTML = `<span class="avatar">${esc(initials(S.me?.name))}</span><span class="meta"><b>${esc(S.me?.name)}</b><small>${esc(ROLES[role()]?.label || "")}</small></span>${icon("chevronDown", "sm")}`;
  $("#sideFoot").textContent = `${S.me?.email || ""}`;
}
let renderTimer = 0;
function renderView(force) {
  if (!current) return;
  const v = current.view;
  if (!force && v.live === false) { v.refresh && v.refresh(current.params); return; }
  const el = $("#view");
  const t = v.title ? v.title(current.params) : "";
  $("#pageTitle").textContent = t;
  document.title = `${t ? t + " | " : ""}${S.settings.company || ""} 経費精算`;
  $("#crumb").innerHTML = v.crumb ? v.crumb(current.params) : "";
  // 入力中の要素のフォーカスとカーソル位置を保つ
  const ae = document.activeElement, aid = ae && el.contains(ae) && ae.id;
  let sel = null; try { if (aid && ae.selectionStart != null) sel = [ae.selectionStart, ae.selectionEnd]; } catch (e) { }
  el.className = "content" + (v.narrow ? " narrow" : "");
  try { el.innerHTML = v.render(current.params); v.mount && v.mount(el, current.params); }
  catch (e) { console.error(e); el.innerHTML = `<div class="card">${V.errorBox("画面を表示できませんでした。再読み込みしてください。")}</div>`; }
  if (aid) { const n = document.getElementById(aid); if (n) { n.focus(); try { sel && n.setSelectionRange(sel[0], sel[1]); } catch (e) { } } }
}
setRefresher(() => renderView(true));
onChange(() => { if (!S.me || S.me.status !== "active" || !$(".shell")) return; renderFrame(); clearTimeout(renderTimer); renderTimer = setTimeout(() => renderView(false), 0); });
window.addEventListener("hashchange", route);
export const go = h => { if (location.hash === h) route(); else location.hash = h; };

function onGlobalClick(e) {
  const a = e.target.closest("[data-action]");
  if (a?.dataset.action === "open-nav") { e.preventDefault(); $(".shell").classList.toggle("nav-open"); return; }
  if (a?.dataset.action === "reload") { location.reload(); return; }
  if (e.target.closest(".shell.nav-open") && !e.target.closest(".sidebar")) $(".shell").classList.remove("nav-open");
  if (e.target.closest("#userChip")) { openUserMenu(); return; }
}
function openUserMenu() {
  const old = $("#userMenu"); if (old) { old.remove(); return; }
  const chip = $("#userChip").getBoundingClientRect();
  const m = document.createElement("div");
  m.id = "userMenu"; m.className = "menu"; m.setAttribute("role", "menu");
  m.style.top = (chip.bottom + 6 + window.scrollY) + "px"; m.style.right = (window.innerWidth - chip.right) + "px";
  m.innerHTML = `<div class="who">${esc(S.me?.email)}</div><a href="#/me" role="menuitem">${icon("user")}マイページ</a><a href="#/notifications" role="menuitem">${icon("bell")}通知</a><div class="sep"></div><button role="menuitem" data-logout>${icon("logout")}ログアウト</button>`;
  document.body.appendChild(m);
  const close = ev => { if (!m.contains(ev.target) && !ev.target.closest("#userChip")) { m.remove(); document.removeEventListener("click", close, true); } };
  setTimeout(() => document.addEventListener("click", close, true));
  m.addEventListener("click", async ev => {
    if (ev.target.closest("a")) m.remove();
    if (ev.target.closest("[data-logout]")) { m.remove(); if (await confirmDialog("ログアウトしますか？", "", { ok: "ログアウト" })) S.fb.signOut(S.auth); }
  });
}

/* ---------- 認証画面 ---------- */
const AUTH_ERR = {
  "auth/invalid-credential": "メールアドレスかパスワードが違います。", "auth/wrong-password": "メールアドレスかパスワードが違います。",
  "auth/user-not-found": "メールアドレスかパスワードが違います。", "auth/invalid-email": "メールアドレスの形式が正しくありません。",
  "auth/email-already-in-use": "このメールアドレスはすでに登録されています。ログインするか、パスワードを再設定してください。",
  "auth/weak-password": "パスワードは8文字以上にしてください。", "auth/too-many-requests": "試行回数が多すぎます。しばらく待ってからお試しください。",
  "auth/network-request-failed": "通信できませんでした。通信状況を確認してください。", "auth/user-disabled": "このアカウントは利用できません。",
};
let pendingName = "";
function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { } }
function authScreen(mode, msg = "", bad = false) {
  current = null;
  const co = S.settings.company || "";
  const m = msg ? `<div class="alert ${bad ? "danger" : "success"}" role="${bad ? "alert" : "status"}">${icon(bad ? "alertCircle" : "checkCircle")}<div class="grow">${esc(msg)}</div></div>` : "";
  const forms = {
    login: `<div><h2>ログイン</h2><p>会社のメールアドレスでログインしてください。</p></div>${m}
      <form class="form" id="authForm" novalidate>
        <div class="field"><label for="aEmail">メールアドレス</label><input type="email" id="aEmail" autocomplete="username" required></div>
        <div class="field"><label for="aPass">パスワード</label><input type="password" id="aPass" autocomplete="current-password" required></div>
        <button class="btn primary lg block" type="submit">ログイン</button></form>
      <div class="auth-links"><button data-auth="signup">はじめての方は会員登録</button><button data-auth="reset">パスワードを忘れた方</button></div>`,
    signup: `<div><h2>会員登録</h2><p>登録後、管理者があなたのアカウントを有効にすると利用できるようになります。</p></div>${m}
      <form class="form" id="authForm" novalidate>
        <div class="field"><label for="aName">氏名</label><input type="text" id="aName" maxlength="40" autocomplete="name" placeholder="山田 太郎" required></div>
        <div class="field"><label for="aEmail">メールアドレス</label><input type="email" id="aEmail" autocomplete="email" required></div>
        <div class="field"><label for="aPass">パスワード</label><input type="password" id="aPass" autocomplete="new-password" minlength="8" required><span class="hint">8文字以上</span></div>
        <div class="field"><label for="aPass2">パスワード（確認）</label><input type="password" id="aPass2" autocomplete="new-password" required></div>
        <button class="btn primary lg block" type="submit">登録する</button></form>
      <div class="auth-links"><button data-auth="login">登録済みの方はログイン</button></div>`,
    reset: `<div><h2>パスワードの再設定</h2><p>登録したメールアドレスに、再設定用のリンクを送ります。</p></div>${m}
      <form class="form" id="authForm" novalidate><div class="field"><label for="aEmail">メールアドレス</label><input type="email" id="aEmail" autocomplete="email" required></div>
      <button class="btn primary lg block" type="submit">再設定メールを送る</button></form>
      <div class="auth-links"><button data-auth="login">ログインに戻る</button></div>`,
    pending: `<div><h2>アカウントの承認待ちです</h2><p>${esc(S.me?.name || "")}さんの会員登録を受け付けました。管理者が所属事業部と権限を設定して有効にすると、この画面は自動で切り替わります。</p></div>${m}
      <div class="alert info">${icon("info")}<div class="grow">しばらくたっても切り替わらない場合は、社内の管理者（経理担当）に連絡してください。</div></div>
      <div class="auth-links"><button data-auth="logout">ログアウト</button></div>`,
    verify: `<div><h2>メールアドレスを確認してください</h2><p><b>${esc(S.authUser?.email || "")}</b> に確認用のメールを送りました。メール内のリンクを開いてから、下のボタンを押してください。</p></div>${m}
      <div class="alert info">${icon("mail")}<div class="grow">届くまで数分かかることがあります。見当たらない場合は<b>迷惑メール</b>フォルダも確認してください（Gmail は「迷惑メール」「プロモーション」「すべてのメール」も）。差出人は <b>noreply@${esc((window.FIREBASE_CONFIG?.projectId || "") + ".firebaseapp.com")}</b>、件名は「メールアドレスの確認」などです。再送は1分以上あけてください。</div></div>
      <button class="btn primary lg block" data-auth="verified">確認が済んだので続ける</button>
      <div class="auth-links"><button data-auth="resend">確認メールを再送する</button><button data-auth="logout">ログアウト</button></div>`,
    denied: `<div><h2>このメールアドレスでは登録できません</h2><p>会社で許可されたメールアドレス（会社のドメイン）で登録してください。わからない場合は社内の管理者に確認してください。</p></div>${m}
      <div class="auth-links"><button data-auth="logout">ログアウト</button></div>`,
    disabled: `<div><h2>このアカウントは無効です</h2><p>管理者によってアカウントが無効にされています。心当たりがない場合は社内の管理者に連絡してください。</p></div>${m}
      <div class="auth-links"><button data-auth="logout">ログアウト</button></div>`,
    config: `<div><h2>初期設定が必要です</h2><p>Firebase の接続設定（firebase-config.js）が見つかりません。README の「初回の準備」に従って設定してください。</p></div>`,
    error: `<div><h2>接続できませんでした</h2><p>${esc(msg)}</p></div><button class="btn primary" data-action="reload">再読み込み</button>`,
  };
  $("#app").innerHTML = `<div class="auth-wrap">
    <section class="auth-side"><div><div class="brand" style="padding:0 0 32px"><span class="brand-mark">A</span><span class="brand-name"><b>${esc(co || "Aperta")}</b><small>経費精算</small></span></div>
      <h1>経費の申請から精算まで、<br>ひとつの流れで。</h1><p>スマートフォンで領収書を撮って申請。承認、支払予定、精算完了までを記録に残します。</p>
      <ul><li>${icon("camera")}<span>領収書はカメラで撮影してそのまま添付</span></li><li>${icon("approve")}<span>承認と支払を分けて管理し、二重精算を防止</span></li><li>${icon("shield")}<span>操作履歴と訂正の記録を自動で保存</span></li></ul></div>
      <small>© ${new Date().getFullYear()} ${esc(co || "")}</small></section>
    <section class="auth-main"><div class="auth-card">${forms[mode]}</div></section></div>`;
  document.title = "経費精算";
  $$("[data-auth]").forEach(b => b.onclick = async () => {
    const a = b.dataset.auth;
    if (a === "logout") return S.fb.signOut(S.auth);
    if (a === "resend") {
      const KEY = "aperta.verifySentAt", last = Number(safeGet(KEY) || 0), wait = Math.ceil((last + 60000 - Date.now()) / 1000);
      if (wait > 0) return authScreen("verify", `確認メールは送信済みです。再送するには ${wait} 秒お待ちください。`, true);
      b.disabled = true;
      try { await S.fb.sendEmailVerification(S.auth.currentUser); safeSet(KEY, Date.now()); authScreen("verify", "確認メールを再送しました。数分たっても届かない場合は迷惑メールフォルダを確認してください。"); }
      catch (e) { console.error("sendEmailVerification", e); authScreen("verify", e?.code === "auth/too-many-requests" ? "短時間に何度も送信したため、一時的に送信が止められています。最後に届いたメールのリンクを開くか、しばらく（30分ほど）待ってから再送してください。" : (AUTH_ERR[e?.code] || `再送できませんでした（${e?.code || "不明なエラー"}）。しばらくしてからお試しください。`), true); }
      return;
    }
    if (a === "verified") {
      b.disabled = true;
      try { await S.auth.currentUser.reload(); await S.auth.currentUser.getIdToken(true); } catch (e) { }
      if (!S.auth.currentUser?.emailVerified) return authScreen("verify", "まだ確認が済んでいません。メール内のリンクを開いてから、もう一度押してください。", true);
      return onAuth(S.auth.currentUser);
    }
    authScreen(a);
  });
  const f = $("#authForm"); if (f) f.onsubmit = e => { e.preventDefault(); submitAuth(mode); };
  $$("[data-action=reload]").forEach(b => b.onclick = () => location.reload());
  const first = $("#app input"); first && first.focus();
}
async function submitAuth(mode) {
  const btn = $("#authForm button[type=submit]");
  const email = $("#aEmail")?.value.trim() || "", pass = $("#aPass")?.value || "";
  const fb = S.fb;
  btn.disabled = true; btn.innerHTML = `<span class="spin"></span>処理中…`;
  try {
    if (mode === "login") {
      if (!email || !pass) throw { code: "x", message: "メールアドレスとパスワードを入力してください。" };
      await fb.signInWithEmailAndPassword(S.auth, email, pass);
    } else if (mode === "signup") {
      const name = $("#aName").value.trim();
      if (!name) throw { code: "x", message: "氏名を入力してください。" };
      if (pass.length < 8) throw { code: "x", message: "パスワードは8文字以上にしてください。" };
      if (pass !== $("#aPass2").value) throw { code: "x", message: "確認用のパスワードが一致しません。" };
      pendingName = name.slice(0, 40);
      const cred = await fb.createUserWithEmailAndPassword(S.auth, email, pass);
      try { await fb.updateProfile(cred.user, { displayName: pendingName }); } catch (e) { }
      try { await fb.sendEmailVerification(cred.user); safeSet("aperta.verifySentAt", Date.now()); } catch (e) { console.error("sendEmailVerification", e); }
    } else if (mode === "reset") {
      if (!email) throw { code: "x", message: "メールアドレスを入力してください。" };
      try { await fb.sendPasswordResetEmail(S.auth, email); } catch (e) { if (e?.code !== "auth/user-not-found") throw e; }
      authScreen("login", "再設定用のメールを送りました（登録されているアドレスの場合）。メールのリンクから新しいパスワードを設定してください。");
    }
  } catch (e) {
    authScreen(mode, e.code === "x" ? e.message : (AUTH_ERR[e?.code] || "うまくいきませんでした。もう一度お試しください。"), true);
  }
}

/* ---------- 起動 ---------- */
let meUnsub = null;
async function onAuth(u) {
  if (meUnsub) { meUnsub(); meUnsub = null; }
  resetState(); current = null;
  S.authUser = u; S.uid = u ? u.uid : null;
  if (!u) { pendingName = ""; authScreen("login"); return; }
  $("#app").innerHTML = `<div class="boot"><span class="brand-mark">A</span></div>`;
  // メールアドレスの確認が済むまで会員情報は作らない（サーバー側のルールでも確認済みを必須にしている）
  if (!u.emailVerified) { authScreen("verify"); return; }
  try { await ensureUserDoc(u, pendingName); }
  catch (e) {
    console.error(e);
    if (e?.code === "permission-denied") { authScreen("denied"); return; }
    authScreen("login", "会員情報を作成できませんでした。もう一度ログインしてください。", true); return;
  }
  meUnsub = watchMe(u.uid, me => {
    if (!me) { authScreen("pending"); return; }
    if (me.status === "pending") { authScreen("pending"); return; }
    if (me.status === "disabled") { authScreen("disabled"); return; }
    startData();
    $("#app").innerHTML = "";
    route();
  });
}
async function boot() {
  try { await connect(); }
  catch (e) { authScreen(e.code === "config" ? "config" : "error", "Firebase に接続できませんでした。通信状況を確認してください。"); return; }
  S.fb.onAuthStateChanged(S.auth, onAuth);
}
/* ホーム画面に追加（PWA）。ローカルのエミュレータ利用時は登録しない */
if ("serviceWorker" in navigator && !window.FIREBASE_CONFIG?.useEmulator) navigator.serviceWorker.register("sw.js").catch(() => { });
window.addEventListener("unhandledrejection", e => { console.error(e.reason); });
boot();
export { errMsg, toast };
