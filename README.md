# 練功簿

個人健身紀錄 PWA。純靜態檔案，沒有後端，不需要建置。

## 部署到 GitHub Pages
1. 建一個 public repo（例如 `gym-log`），把這個資料夾的內容推到 `main`
2. Settings → Pages → Deploy from a branch → `main` / `(root)`
3. 手機 Chrome 開 `https://<帳號>.github.io/gym-log/` → 選單 → 安裝應用程式

## 檔案
| 檔案 | 內容 |
|---|---|
| `data.js` | 器械清單與動作要領（要改要領就改這裡） |
| `app.js` / `app.css` | 介面與資料存取（IndexedDB） |
| `inbody.js` | InBody 照片辨識與數值驗算 |
| `sw.js` | 離線快取。**改任何檔案後要把 `V` 的版本號 +1** |
| `vendor/` | Tesseract.js 與英數辨識模型（Apache-2.0） |

紀錄只存在手機的瀏覽器裡，repo 內沒有個人資料。備份檔（`gym-log-*.json`）不要 commit。
