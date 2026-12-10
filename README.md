# ME Studio — PCB Mechanical Enclosure Designer

讓電子電路板自動生成適合自己的機構外殼。純前端、完全在瀏覽器本地運作（不上傳任何 PCB 資料）。

匯入 3D Placement JSON（Version 3）→ 重建 PCB 與正反面元件 → 自動生成上下外殼、PCB 螺絲柱、連接器開孔 → Mechanical DRC → 匯出 STL / 儲存 `.me.json` 專案。

## 直接開啟（免安裝）

**雙擊 `ME-Studio.html`** 即可執行（JS、CSS、WASM 幾何核心與範例資料都已內嵌在這一個檔案）。
注意：資料夾內的 `index.html` 是 Vite 原始碼入口，**不能**直接雙擊開啟。
修改程式後用 `npm run build:standalone` 重新產生 `ME-Studio.html`。

## 快速開始（開發）

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # Vitest：48 個測試（含第一版驗收數值）
npm run build      # 輸出 dist/（靜態檔，可直接部署）
npm run preview    # 本機預覽 dist/
```

需求：Node 20+。`dist/` 需經 HTTP 伺服器開啟（WASM 與 ES module 不能用 `file://` 直接開）。

開啟後可：**Import Placement JSON**、**Open ME Project**、或 **Load synthetic sample**（去識別化合成資料，重現驗收表數值），也可直接把檔案拖進視窗。

## 部署

- **GitHub Pages**：`.github/workflows/deploy.yml` 已設定（push 到 `main` → 跑測試 → build → 部署）。Repo Settings → Pages → Source 選 *GitHub Actions*。
- **Netlify**：`netlify.toml` 已設定（build `npm run build`、publish `dist`、`.wasm` MIME）。
- `vite.config.ts` 使用 `base: './'`，子路徑部署也可用。

## 資料隱私

- JSON 解析、CSG、DRC 全在瀏覽器內完成；自動存檔只寫入本機 IndexedDB。
- `index.html` 設有 CSP（`connect-src 'self'`），程式不會對外部主機發送請求。
- `.gitignore` 已排除 `5G UAV Communication Platform*.json`、`*.private.json`、`private/`。真實專案 JSON 請勿提交到公開 repo；公開範例只用 `examples/placement-v3-sample.json`（合成資料，由 `scripts/make-sample.mjs` 產生）。

## 架構（Render Engine 與 Geometry Engine 分離）

```
src/
  models/types.ts            資料模型（從第一版即支援多 PCB Assembly）
  adapters/                  SchemaValidator（不可信輸入、NaN/負值/原型污染防護）
                             CoordinateAdapter（原點/錨點/旋轉/鏡射，可設定）
                             PlacementAdapter（placements.componentId ↔ components.id）
  engines/  (純幾何，不依賴 Three.js)
    GeometryEngine           Manifold WASM CSG kernel 包裝
    EnclosureEngine          Assembly Bounding Box、Auto/Manual 尺寸公式
    BuildPipeline            上下蓋、唇邊、螺絲柱、Boss、開孔、散熱孔、散熱器、PCB 鑽孔
    StandoffEngine / CutoutEngine / HeatsinkEngine / KeepOutEngine
    CollisionGeometry        AABB broad phase + OBB/圓柱 SAT narrow phase
    CollisionEngine          DRC 規則 R01–R16、Auto Fix（皆可 Undo）
    ThermalEngine / MaterialEngine / ExportEngine（STL + 網格驗證）
  viewer/                    Three.js：SceneManager、SceneContent、Selection、Measurement、PartVisuals
  core/                      ProjectManager（.me.json 存讀、清洗）、HistoryManager、Persistence
  ui/                        Toolbar、ProjectExplorer、Property Panel、各分頁、Status Bar
```

座標：單位 mm；世界座標 X = PCB 長、Y = PCB 寬、Z 向上，PCB 底面 Z = 0。

## 座標慣例（依 STRATUM 實際資料比對）

以 STRATUM 匯出的真實 JSON 與 STRATUM 畫面逐一比對後採用：

- 原點在板子左上角、Y 向下。
- `placement.x/y` = **旋轉後外框**的左上角：90°／270° 元件的長寬互換（例：40×8、90° 的 B2B 連接器位於 X 4–12、Y 9–49）。
- 背面元件與正面共用俯視 XY 座標（不鏡射）。
- 介面連接器的旋轉 = 開口方向（0° 上／後面、90° 右、180° 下／前面、270° 左），用於自動開孔面與 SMA 螺紋方向。
- 舊版專案若仍使用舊預設（未旋轉方框左上角），開啟時會自動升級並提示；使用者已勾選確認的慣例不會被更動。
- PCB 分頁仍可切換其他慣例；確認後請勾選「我已對照原始 Placement 工具確認此座標慣例」。

## 第一版驗收結果（合成樣本，自動化測試）

| 項目 | 結果 |
|---|---|
| Placement / 電子元件 / Top / Bottom / 螺絲孔 | 23 / 19 / 18 / 1 / 4 |
| 螺絲規格 / 孔徑 / Pad | M2 / 2.2 / 4.5 mm |
| Top / Bottom 最高元件 | 2.4 mm / 9 mm（Screw Hole 不計入） |
| 外殼（無散熱器） | 88 × 88 × 24 mm，Standoff 13 mm |
| I.MX95 + LA1234 加 10 mm 散熱器 | Top envelope 11.5 mm，高度 33.1 mm |
| 已知名目功耗 | 35 W（其餘維持 Unknown） |
| SMA 90° 旋轉包絡 | X 73.65–78.15（STRATUM 規則） |
| STL | 封閉、manifold、法向量朝外、體積 > 0 |
| 儲存再開啟 | 原始 Placement JSON 位元組一致 |

## 已實作（Phase 1–6 主體）

匯入驗證、PCB 重建（真實鑽孔）、簡化封裝模型（BGA 焊球使用 InstancedMesh）、Auto/Manual 外殼、真實 CSG 中空殼、可調分割面與榫槽唇邊、圓角、PCB Standoff（自攻/機械牙/熱熔銅螺母/螺帽/貫穿、補強肋）、外殼組裝 Boss（與 Standoff 分開管理）、6 種開孔（含 3D 表面點選新增）、連接器自動推薦（Draft）、4 種散熱孔、散熱器產生器、導熱墊壓縮檢查、Keep-out（含暫定 Z 高度標示）、Mechanical DRC（PASS / WARNING / FAIL / NOT VERIFIED、點選聚焦、紅色高亮、Auto Fix）、材質與重量估算、爆炸圖、剖面圖、熱源視圖、干涉視圖、量測、截圖、PNG/JPG/透明 PNG、STL 驗證與匯出（可選列印方向）、`.me.json` 存讀、Undo/Redo、自動存檔、Duplicate/Reset、Dark/Light。

## 外觀與面板元件

- **外殼材質類別**：金屬／塑膠／透明壓克力。金屬與塑膠可選預設色或自訂顏色；金屬可加「髮絲紋」（方向、強度可調）。顏色與表面處理只影響外觀與專案檔，不影響重量與 STL。
- **狀態燈／開關按鈕**（開孔分頁）：狀態燈、圓形按鈕、方形按鈕、翹板開關。開孔為真實 CSG；可在 3D 拖曳（Shift = 1 mm 吸附）、點選表面放置、或用屬性面板微調。DRC 規則 R17（背後本體與 PCB／元件／螺絲柱干涉）、R18（超出面板範圍、跨越分割線、與其他開孔重疊）。燈罩與按鍵帽為外購件示意模型，不匯出 STL。
- **外殼文字**（開孔分頁 → 外殼文字）：可放在任何一面，支援中文／英文／多行、字型（黑體／明體／等寬）、粗體、字級、旋轉。加工方式：凹刻（CSG 相減）、凸字（CSG 聯集）會匯出到 STL；印刷／雷雕只顯示外觀與顏色。後面、左面、底面的文字會自動鏡射，讓從外面看是正字。字形是用電腦已安裝的字型繪製後描出輪廓。DRC 規則 R19：刻穿壁厚（FAIL）、剩餘壁厚太薄、字級 < 3 mm、超出面板範圍、跨越分割線、與開孔／按鈕／其他文字重疊（WARNING）。
- **可折式天線（選配）**：選取 SMA／RP-SMA 接頭 →「＋ 加裝可折式天線」，或在開孔分頁的「天線（選配）」加入。內建 2.4 GHz、2.4/5 GHz、LTE／5G sub-6、868/915 MHz、短型等典型規格，所有尺寸（本體長度、根部／尖端直徑、螺帽、關節位置、旋入長度）都可調；可設定折疊角度 0–90° 與折疊方向（向上／側向／向下）。外購件示意，不匯出 STL、不計入外形尺寸。DRC 規則 R20：目前角度的干涉（FAIL）或間隙不足（WARNING）、0–90° 折疊範圍內會碰到的角度（WARNING）、SMA／RP-SMA 極性不符（WARNING）；檢查對象為外殼、桌面、其他接頭與面板螺帽、狀態燈／按鈕、其他天線。
- **產品類型偵測與機構樣板**：匯入 Placement JSON 後，程式依專案名稱、元件名稱／類型（相機、天線彈片、Pogo pin、顯示器、SIM、喇叭、心率感測器、藍牙…）、板子尺寸與外型自動判斷產品類型，並跳出視窗顯示信心度與判斷依據，讓你勾選要產生的機構（也可從「外殼」分頁重新開啟）。規則式判斷，不使用 AI 模型。
  - **手機**：依螢幕尺寸與比例決定機身，加入電池倉、中框（鋁或塑膠）、前蓋玻璃與顯示模組、天線斷點（依彈片／Pogo 饋點自動定位，可手動增刪）、後蓋相機凸台與鏡頭孔（相機下沉到凸台內）、前鏡頭挖孔、側鍵、SIM 卡托與退卡孔、底部 USB-C／喇叭／麥克風孔、Pogo 外露接點。DRC R21：彈片是否碰得到中框、饋點與斷點距離、斷點寬度、斷點與開孔距離、電池干涉、相機凸台高度。
  - **智慧手錶**：圓形或方形錶殼、顯示窗與錶鏡、錶耳（18–24 mm 錶帶、彈簧棒孔）、背蓋感測器窗（對準心率感測器）、錶冠。
  - **TWS**：耳機本體為圓潤膠囊概念外型＋耳塞導管（不保證配戴舒適度）；充電盒為膠囊形掀蓋外殼。
  - **USB 小板（多片 PCB）**：PCB 分頁或產品樣板按「＋ 加入小板（Placement JSON）…」匯入第二份 JSON。手機樣板會把小板自動放在機身底端（電池下方），轉向讓 USB 朝向底框，並畫出主板－小板 FPC（從小板的 BTB／FPC 連接器跨過電池到主板最近的 BTB／FPC 連接器，DRC 顯示長度）；小板上的天線彈片、USB 開孔、螺絲柱都會一併處理。也可改為手動擺放（位置、90° 旋轉）。範例：`examples/placement-v3-phone-usb-board-sample.json`。
  - **STRATUM JSON 可選欄位**：`productType`（或 `project.productType`，例如 `"phone"`、`"smartwatch"`、`"tws"`、`"tws-case"`）會直接採用；`board.outline`（`{ "shape": "circle" }`、`{ "shape": "roundrect", "radius": 3 }`、`{ "shape": "polygon", "points": [[x,y],…] }`）或 `board.shape: "circle"` 會用於 PCB 外型與手錶判斷。
  - 範例：`examples/placement-v3-phone-sample.json`、`-watch-`、`-tws-`（合成資料，由 `scripts/make-product-samples.mjs` 產生）。

## 尚未實作／限制（UI 中皆有標示）

- **STEP Export**：需要 B-Rep kernel（如 OpenCascade WASM），未實作；不會把 STL 改名成 STEP。
- **PDF / PPTX 工程報告**、**多 PCB 操作介面**、**Placement 改版比對**：未實作（資料模型已預留）。
- 外殼牆面補強肋、Standoff 倒角/圓角：未實作。
- CSG 在主執行緒執行（此規模約 20–100 ms，含 debounce）；尚未搬到 Web Worker。
- 剖面圖不做截面封蓋（殼體為雙面材質，可看到內部）。
- 自相交檢查未做幾何測試（依賴 Manifold kernel 保證）；最小壁厚為參數檢查。
- 螺絲 / 熱熔螺母尺寸為一般典型值，非特定廠商 datasheet。
- 熱視圖僅為熱源視覺化，非溫度場；電氣功耗 ≠ 實際熱耗散。
- 元件重量不在 JSON 內，因此不宣稱完整產品重量。

## 專案格式 `.me.json`

`schemaVersion: 1`，包含 `sourcePlacement`（原始 JSON 原封不動）、`sources`、`coordinateConvention`、`pcbAssemblies`（含正規化資料）、`enclosure`、`standoffs`、`screwBosses`、`cutouts`、`ventilation`、`heatsinks`、`thermalPads`、`materials`、`keepOutZones`、`viewSettings`、`collisionRules`。讀取時逐欄位清洗與型別檢查。
