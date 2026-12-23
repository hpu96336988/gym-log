# Gym Log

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
| `inbody.js` | InBody 270 照片辨識：版面對齊、字模比對、數值驗算 |
| `inbody270.png` | 對齊用的版面參考圖（只有固定印刷文字，數值與個資已塗掉） |
| `digits270.png` | 報告字型的 0–9 字模 |
| `sw.js` | 離線快取。**改任何檔案後要把 `V` 的版本號 +1** |

紀錄存在手機的瀏覽器裡，這個 repo 內沒有個人資料。備份檔（`gym-log-*.json`）不要 commit。

## GitHub 自動備份
在 app 設定頁連接另一個 **private** repo。可以和其他專案共用，這個 app 只讀寫自己的資料夾（預設 `gym-log/`）。使用 fine-grained token，只授權該 repo 的 Contents: Read and write。
