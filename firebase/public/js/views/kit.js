/* 画面で共通に使う道具の窓口 */
export * from "../ui.js";
import { downloadText } from "../ui.js";
import { csvJoin } from "../domain.js";
let refresher = () => { };
export const setRefresher = f => { refresher = f; };
/* 現在の画面だけを描き直す（スクロール位置・入力中のフォーカスを保つ） */
export const refresh = () => refresher();
export const csvDownload = (filename, rows) => downloadText(filename, csvJoin(rows));
