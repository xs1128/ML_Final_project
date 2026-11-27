# PLAN：米色寶寶的悲哀（Beyond Beige Babies）

> 依據 `Proposal_米色寶寶的悲哀.pdf`（2026-10-28）整理的提案檢討與執行計畫。
> 撰寫日期：2026-11-19 ｜ 期末預計：2027-01 中旬

---

## 0. 一句話總結

提案的流程設計（切物件 → 校正顏色 → CIELAB 特徵 → 可解釋分類器）是合理的，但有三個會直接影響結論可信度的問題要先處理：
**(1) 科學主張沒有文獻支持、(2) gray world 白平衡在米色場景正好會失效、(3) 標籤定義與評估方式有循環論證與資料洩漏風險。**
另外推論改在伺服器端（Docker + GPU）執行，手機瀏覽器只負責拍照與顯示。

> **2026-11-23 更新（收到客戶研究資料與標註資料後）**：詳見 [docs/app-design-analysis.md](docs/app-design-analysis.md)。重點調整：
> - 核心輸出由「1–5 分適合度＋月齡分類器」改為**「各月齡的明顯程度」＋依研究資料規則觸發的提醒卡**，規則寫在 `web/data/stages.json`。
> - 標註資料只有**照片層級的色名**（14 類多標籤），沒有適合度或月齡真值，所以學習模型改做**色名分類**與**低彩度門檻校準**。
> - 85 張照片只有約 50 張不同影像（33 組重複），切分資料必須以重複群組為單位。
> - 年齡範圍延伸到 0–5 歲，分段改照研究資料。
> 下文 §2、§4.4、§6 已依此修改；其他段落保留原提案檢討。

---

## 1. 提案分析

### 1.1 做得好的地方

- 問題具體、對象明確（家長、買玩具/佈置房間的當下），容易做出可 demo 的成果。
- 流程模組化，每一步都有可單獨評估的指標（色差、IoU、F1、κ）。
- 有 rule-based baseline，且選 decision tree 的理由（幼教系看得懂、可回頭檢查）很好。
- 色彩空間選 CIELAB/LCh、色差用 CIEDE2000、對比用 WCAG contrast ratio，選擇正確。
- 只用遮罩內像素取色，避免背景混入，這點也列入評估（中央框 vs 偵測框 vs 遮罩），很好。
- 延伸目標與主流程切開，範圍控制得當；桌角偵測也誠實說明了方法限制。

### 1.2 待改進之處（依嚴重度排序）

| # | 問題 | 為什麼是問題 | 建議修正 |
|---|------|-------------|---------|
| 1 | **科學主張過強且沒有引用**：「這些色系對嬰幼兒辨色能力的發展有非常負面的影響」 | 嬰兒色覺文獻支持的是「嬰兒偏好、較容易看見高對比與高彩度刺激」，並沒有證據顯示低彩度房間會「傷害」辨色發展。審查者第一個會問出處；App 若用恐嚇式文案也有倫理問題。 | 主張改為「提供足夠的色彩對比與色相多樣性，有助於吸引注意、符合嬰兒視覺能力」；補 Related Work 與引用（見 §9）；結果頁用建議語氣而非警告語氣；題目副標可保留，但內文避免因果斷言。 |
| 2 | **Gray world 與目標情境互相矛盾** | Gray world 假設「整張圖平均是灰色」。米色/莫蘭迪房間本身就偏暖、色相單一，正是這個假設失效的情況——會把真正的米色「校正」成灰色，反而低估彩度、讓米色玩具看起來更不適合（或把整個暖色場景洗掉）。 | 主方案改為**參考物校正**：拍照時放灰卡或 ColorChecker（白紙常含螢光增白劑，在黃光/紫外光下不中性，不建議）。Gray world、shades-of-gray、white patch 作為「無參考物時」的備案與比較組。所有校正前先做 sRGB → 線性 RGB（去 gamma），校正後再轉 XYZ → Lab。 |
| 3 | **標籤定義模糊、有循環論證** | 「適合／不適合」沒有操作化定義。如果幼教系標註時依據的就是他們整理、再寫成 rule-based 的那套標準，學習模型等於在重學規則，「學習模型 ≥ rule-based」就沒有意義。 | 先寫**標註手冊**（附範例圖）；標註改成 **1–5 有序分數**（之後可二值化成適合/不適合）；標註者看實物或校正後影像，不看任何特徵數值；rule-based 的門檻在標註**之前**凍結（或由未參與標註的人撰寫），避免互相污染。 |
| 4 | **資料量 N 未定，交叉驗證有洩漏** | 同一件玩具的白光照與黃光照若分到不同 fold，模型等於看過答案，準確率會被高估。小資料下單一數字也不穩。 | 目標 **N ≥ 120 件**（不足時至少 80），每件 ≥ 3 種光源；用 **GroupKFold（以物件 ID 分組）**；指標附 **bootstrap 95% 信賴區間**；decision tree 限制深度（≤ 3–4）與葉節點最小樣本數。 |
| 5 | **色彩量測沒有 ground truth** | 「與白光參考色的 ΔE00」把白光照片當真值，但手機在白光下拍的顏色本身也經過自動白平衡、HDR、色調映射，不是真值。 | 每張照片都放 ColorChecker（或至少灰卡）；以「D65 近似光源下、用 ColorChecker 做色彩校正矩陣後」的值為參考，有色度計更好。報 ΔE00 的**中位數與 95 百分位**，不只平均。 |
| 6 | **寶寶視角模擬參數來源不明** | 「模擬參數由幼教系依發展資料提供」太模糊，結果容易變成憑感覺的模糊濾鏡。 | 依文獻的**月齡視力（cycles/degree，Teller acuity card 常模）與對比敏感度函數（CSF）**在頻域濾波；需設定觀看距離（例如 30 cm／1 m）才能把 cpd 換成像素；彩度降低比例依月齡色覺發展文獻。參數整理成附引用的表，幼教系**審核**而不是從零給數字。 |
| 7 | **月齡分類在小資料上不可行** | 「適合月齡」是多類別，每類樣本會非常少，decision tree 幾乎一定過擬合。 | 核心任務只做**適合度**；月齡改由規則推得（每個月齡階段一組門檻，寫在 YAML），或作為「有序迴歸」的延伸實驗。 |
| 8 | **手機瀏覽器端推論不切實際** | YOLO-World + MobileSAM 在手機瀏覽器（ONNX/WebGPU）上又慢又耗電，也不容易做嚴謹的評估實驗。 | **推論改在伺服器端 GPU**（Docker + FastAPI），手機只拍照上傳與顯示結果。玩具以「**點一下分割**」為主要互動、自動偵測為輔（open-vocabulary 偵測對「toy」這種泛稱準確度有限）。 |
| 9 | **手機相機本身會改顏色** | 手機 ISP 有自動白平衡、HDR、美化；`getUserMedia` 串流畫質低且需要 HTTPS。 | 用 `<input type="file" accept="image/*" capture="environment">` 取完整照片；記錄 EXIF（機型、白平衡模式）；資料集涵蓋 ≥ 2 支不同品牌手機；伺服器以 HTTPS 提供（Caddy 本地憑證）。 |
| 10 | **物件偵測評估需要框標註** | 「偵測成功率 IoU ≥ 0.5」需要 ground-truth bounding box，但提案沒列這項工作量。 | 用 Label Studio 或 CVAT 標框與遮罩（可先用 SAM 產生再人工修正），列入時程。指標改用 recall@IoU0.5 + 點選分割的 mIoU。 |
| 11 | **缺少的段落** | 沒有時程、風險、Related Work、倫理。 | 本文件 §6–§9 補上。家長試用需**知情同意**；居家照片含隱私：伺服器預設**不留存**照片，只有同意加入資料集的才存。 |
| 12 | **評估細節不足** | 「邀請幾位家長」、「取色範圍比較」的變因沒有控制。 | 家長試用 **5–8 位、3 個固定任務**，用 **SUS 問卷** + 半結構訪談；取色範圍比較時**固定同一個分類器**，只換取色方式。 |
| 13 | **特徵定義需更精確** | 「色相直方圖中明顯不同的顏色數」閾值未定，對雜訊和陰影敏感。 | 改成：遮罩內像素在 Lab 空間做 k-means（k≤6）→ 合併 ΔE00 < 10 的群 → 剩下且佔比 > 5% 的群數 = 主色數。所有閾值寫在設定檔並做敏感度分析。 |

---

## 2. 修正後的目標與範圍

**核心（必做）**
1. 拍照 → 選取物件（自動偵測 + 點選分割）→ 色彩校正 → 特徵 → **偵測條件**（低彩度、藍色、與背景相近…）
2. **對目前月齡的明顯程度**（明顯／普通／不太明顯）＋**提醒卡**（研究資料的「月齡 × 條件」規則）
3. **各月齡明顯程度色帶**（同一組規則對 0–5 歲每個階段各算一次，取代「適合月齡」分類器）
4. 主要顏色：大人的色名（與標註相同的 14 類）＋彩度高低＋寶寶色類（藍紅黃綠紫）
5. 寶寶視角模擬（視力、紅綠／藍黃分開衰減、彩度閾值，參數取自研究資料）
6. 配色建議、發展里程與生活舉例（研究資料）

**延伸（W6 前核心完成才做）**
- ~~房間評分（多物件色彩多樣性分數）~~ → 2026-11-23 已提前實作為「房間評估」（`/api/room`，見 docs/technologies.md §3.5）。待補：以實際嬰兒房照片評估偵測漏抓率與分割品質（需要框／遮罩標註）。
- 桌角偵測（遮罩多邊形近似，只標位置）

**明確不做**
- 宣稱可「診斷」或「預防」任何發展問題
- 手機端離線推論

---

## 3. 系統架構

```
手機瀏覽器                    Docker (本機 RTX 4050)
┌─────────────┐  HTTPS   ┌────────┐      ┌──────────────── FastAPI (api) ────────────────┐
│ 輸入月齡     │ ───────▶ │ Caddy  │ ───▶ │ detect   YOLO-World / COCO 預訓練             │
│ 拍照/點選物件 │          │ (web)  │      │ segment  MobileSAM（框或點提示）              │
│ 顯示結果     │ ◀─────── │ :8443  │ ◀─── │ color    去 gamma → 參考物/演算法白平衡 → Lab │
└─────────────┘          └────────┘      │ features chroma 統計、主色數、ΔE00、WCAG 對比 │
                                         │ classify rule / logistic regression / tree   │
                                         │ babyview CSF 濾波 + 降彩度                    │
                                         └──────────────────────────────────────────────┘
                                         JupyterLab (lab)：資料分析與評估實驗
```

**程式結構（預計）**

```
final_project/
├── PLAN.md
├── docker/            Dockerfile, compose.yaml, requirements.txt, Caddyfile
├── app/               FastAPI 服務
│   ├── main.py
│   └── pipeline/      detect.py, segment.py, color.py, features.py, classify.py, babyview.py
├── configs/           age_stages.yaml, rules.yaml, babyview.yaml   ← 幼教系可直接編輯
├── web/               index.html, app.js, style.css（純靜態，不需 build）
├── experiments/       eval_wb.py, eval_roi.py, eval_detect.py, eval_clf.py, notebooks/
└── data/              raw/, annotations/, splits/（不進映像、不進版控）
```

**API 草案**
- `GET  /api/health` — 服務與 GPU 狀態
- `POST /api/detect` — 上傳照片，回傳候選物件框
- `POST /api/analyze` — 照片 + 月齡 + (框或點座標) → 遮罩、特徵、分數、判定、配色建議
- `POST /api/babyview` — 照片 + 月齡 → 模擬影像

---

## 4. 方法細節（修正版）

### 4.1 物件選取
- 家具：COCO 類別（chair、couch、bed、dining table）直接偵測。
- 玩具：YOLO-World 文字提示（"toy", "stuffed animal", "building blocks", "ball", "rattle"…），提示詞清單列入設定檔並做小實驗挑選。
- 偵測失敗或偵測錯：家長點一下物件 → MobileSAM 以點提示切遮罩。
- 遮罩做形態學侵蝕幾個像素，去掉邊緣混色。

### 4.2 色彩校正
1. sRGB → 線性 RGB
2. 白平衡（擇一，依是否有參考物）：
   - **有 ColorChecker**：解 3×3 色彩校正矩陣（最小平方）
   - **有灰卡**：von Kries 對角校正
   - **無參考物**：shades-of-gray（p=6）為預設，gray world / white patch 僅作比較
3. 線性 RGB → XYZ (D65) → CIELAB → LCh

### 4.3 特徵（只用遮罩內像素）
- chroma C*：平均、中位數、90 百分位
- 高彩度像素比例（C* > τ，τ 由資料決定並做敏感度分析）
- 主色數（Lab k-means + 合併，見 §1.2 #13）
- 主色間最大／平均 CIEDE2000
- 亮度 L*：平均、標準差
- 物件與背景的 WCAG contrast ratio（背景 = 遮罩外擴一圈的環帶）

### 4.4 規則引擎與學習模型（依客戶資料修訂）
- **規則引擎**（app 的判斷依據）：研究資料的「月齡 × 條件 → 提醒」寫在 `web/data/stages.json` 的 `rules`；條件門檻在 `thresholds`。明顯程度＝依月齡扣除辨色限制後的有效彩度，與亮度對比取較高者。
- **色名分類**（有標註可評估）：遮罩內主色的 LCh 特徵 → 14 類多標籤。比較固定色區規則（目前 `web/js/color.js`）與 logistic regression／kNN；以重複群組做 GroupKFold；指標為各色 F1 與 macro-F1。
- **低彩度門檻校準**：以「只有無彩色標籤 vs 有彩色標籤」做 ROC，得到大人的色名邊界 `adult_neutral`：目前未做分割與白平衡時 AUC ≈ 0.88、門檻約 C\* ≈ 10（`experiments/eda_labels.py`）；取得遮罩與灰卡照片後重做。對嬰幼兒的 `low_chroma` 門檻應高於大人的邊界（研究指出嬰幼兒飽和度閾值較高），暫定 20，需幼教系確認；不能直接用大人的 10。
- **適合度／月齡分類器**：目前沒有真值，不做；若客戶之後依月齡逐張標註「明顯程度」，再用 decision tree 與規則比較。

### 4.5 寶寶視角模擬
- 月齡 → 視力（cpd）→ 依觀看距離與相機視角換算成像素空間截止頻率 → 頻域低通（或依 CSF 加權）。
- 對比與彩度依月齡衰減（在 Lab 空間縮放 a*、b*）。
- 參數表 `configs/babyview.yaml` 每一列附引用文獻，幼教系審核。
- UI 上明確標示「示意，非醫學模擬」。

---

## 5. 資料集與標註協定

**拍攝規範**
- 物件：市售嬰幼兒玩具與家具，目標 N ≥ 120（刻意平衡：高彩度、低彩度/米色、多色、單色各約 1/4）。
- 光源：日光（窗邊）、白光 LED、室內黃光，共 3 種；每種光源 ColorChecker 或灰卡入鏡。
- 手機：≥ 2 支（不同品牌），關閉美顏/濾鏡，記錄 EXIF。
- 檔名：`{object_id}_{light}_{phone}_{shot}.jpg`；另存 `data/meta.csv`（物件 ID、品類、品牌、材質、購買連結/來源）。

**標註**
- 適合度 1–5 + 一句理由；適合月齡區間（延伸用）。
- 兩位幼教系成員獨立標註至少 30% 子集 → 計算 weighted κ；不一致處討論後定稿。
- 偵測／分割 ground truth：Label Studio 或 CVAT，先以 SAM 預標再人工修正。

---

## 6. 評估計畫（修訂後）

| 評估項目 | 做法 | 指標 |
|---------|------|------|
| 色彩校正 | 同一物件 × 3 種光源；比較 無校正 / gray world / shades-of-gray / 灰卡 / ColorChecker | 與參考 Lab 的 ΔE00（中位數、95 百分位） |
| 取色範圍 | 中央框 / 偵測框 / 分割遮罩，**固定同一分類器** | 與專家判定的 macro-F1、κ |
| 物件選取 | 自建照片的框與遮罩標註 | 偵測 recall@IoU≥0.5、點選分割 mIoU、平均點擊次數 |
| 色名分類 | 固定色區規則 / LR / kNN，以重複群組做 GroupKFold(5) | 各色 F1、macro-F1（含 95% CI） |
| 低彩度判斷 | 主色彩度 vs「無彩色／彩色」標籤 | ROC AUC、選定門檻下的 TPR／FPR |
| 標註品質 | 現有 33 組重複影像的兩次標註（重測信度）；之後兩位標註者獨立標註 ≥30% 子集 | 完全一致率、Jaccard；Cohen's κ（目前重測：68% 完全一致、Jaccard 0.85） |
| 特徵敏感度 | 主要閾值（τ、ΔE 合併門檻）上下調整 | 分類 F1 的變化 |
| 家長試用 | 5–8 位家長、3 個固定任務（掃一個玩具、看寶寶視角、讀配色建議）；幼教系同時檢查模擬是否合理 | 任務完成率、完成時間、SUS 分數、訪談摘要 |

**預期**：參考物校正 ΔE00 明顯低於 gray world（尤其在米色/黃光組）；遮罩取色與標註的一致性最高；學習式色名分類不低於固定色區規則。若學習模型沒有比較好，也是有效結果，報告中如實呈現。

**資料前提**：現有標註的光源欄位幾乎空白，也沒有灰卡、偵測框或遮罩，所以「色彩校正」與「物件選取」兩項需要客戶補拍與補標後才能做（見 docs/app-design-analysis.md §6）。

---

## 7. 時程（2026-11-19 → 2027-01 中，約 8 週）

| 週 | 日期（起） | 資工系 | 幼教系 |
|----|-----------|--------|--------|
| W1 | 11/19 | Docker 環境、API 骨架、拍攝工具頁 | 文獻整理、標註手冊、規則初稿（凍結） |
| W2 | 11/26 | 偵測 + 分割 pipeline、色彩校正模組 | 蒐集玩具、開始拍攝 |
| W3 | 12/03 | 特徵模組、標框工具設定 | 拍攝完成、適合度標註、雙人一致性子集 |
| W4 | 12/10 | **色彩校正實驗**、取色範圍實驗 | 寶寶視角參數表（附引用）、里程提醒文案 |
| W5 | 12/17 | **分類器實驗**（GroupKFold + CI）、偵測評估 | 檢查 decision tree 規則合理性 |
| W6 | 12/24 | 前端完成、寶寶視角、配色建議 | 家長試用招募、同意書、試用腳本 |
| W7 | 12/31 | 修 bug、延伸目標（若有餘裕） | **家長試用** 5–8 位、整理回饋 |
| W8 | 01/07 | 報告、demo 影片、程式整理 | 報告（動機、文獻、試用結果） |

**里程碑檢查點**：W3 結束時資料 ≥ 80 件已標註；W5 結束時核心 pipeline 可端到端跑；未達標則取消所有延伸目標。

---

## 8. 風險與備案

| 風險 | 機率 | 影響 | 備案 |
|------|------|------|------|
| 玩具數量不足 | 中 | 分類器結果不穩 | 向幼兒園/親友借；必要時加入網路商品圖（僅作偵測測試，不用於色彩實驗） |
| YOLO-World 對玩具偵測差 | 高 | 自動偵測不可用 | 以點選分割為主要流程（本來就是主要 UX） |
| 6GB VRAM 不夠 | 低 | 推論/實驗變慢 | 用 yolov8s-worldv2 + MobileSAM（皆小模型），必要時 FP16、一次只載入一個模型 |
| 兩位標註者一致性低（κ < 0.4） | 中 | 標籤不可信 | 修訂標註手冊後重標子集；改用二值標籤 |
| 家長招募不到 | 中 | 缺少使用者評估 | 改找同學/親友中的家長或幼教系同學模擬家長角色，報告中註明 |
| 手機無法連 HTTPS 本地憑證 | 中 | demo 受阻 | 用 `<input capture>` 上傳不需 secure context；或用 ngrok/Cloudflare Tunnel |

---

## 9. 參考文獻（起點，需逐一核對原文後再引用）

- Teller, D. Y. (1997). First glances: The vision of infants. *Investigative Ophthalmology & Visual Science*, 38(11).
- Mayer, D. L., et al. (1995). Monocular acuity norms for the Teller Acuity Cards between ages one month and four years. *IOVS*.
- Adams, R. J., & Courage, M. L. (1998). Human newborn color vision: Measurement with chromatic stimuli varying in excitation purity. *Journal of Experimental Child Psychology*.
- Bornstein, M. H., Kessen, W., & Weiskopf, S. (1976). Color vision and hue categorization in young human infants. *JEP: Human Perception and Performance*.
- Skelton, A. E., et al. (2017). Biological origins of color categorization. *PNAS*, 114(21).
- Buchsbaum, G. (1980). A spatial processor model for object colour perception. *Journal of the Franklin Institute*（gray world）.
- Finlayson, G. D., & Trezzi, E. (2004). Shades of gray and colour constancy. *Color Imaging Conference*.
- Sharma, G., Wu, W., & Dalal, E. N. (2005). The CIEDE2000 color-difference formula: Implementation notes. *Color Research & Application*.
- Cheng, T., et al. (2024). YOLO-World: Real-time open-vocabulary object detection. *CVPR*.
- Zhang, C., et al. (2023). Faster Segment Anything: Towards lightweight SAM for mobile applications（MobileSAM）. arXiv.

---

## 10. 開發環境（Docker）

所有檔案在 `docker/`：`Dockerfile`、`compose.yaml`、`requirements.txt`、`Caddyfile`。

| 服務 | 用途 | 位址 |
|------|------|------|
| `api` | FastAPI + PyTorch（GPU），程式碼以 volume 掛載、`--reload` 熱更新 | 僅本機 `127.0.0.1:8000` |
| `web` | Caddy：靜態前端 + `/api` 反向代理 + 本地 HTTPS | `http://localhost:8080`（僅本機）、`https://<LAN_IP>:8443` |
| `lab` | JupyterLab 做實驗（`dev` profile，預設不啟動） | `http://127.0.0.1:8888` |

**前置需求**：Docker + Compose v2、NVIDIA driver、nvidia-container-toolkit。

```bash
# 建置映像（第一次約數分鐘）
docker compose -f docker/compose.yaml build

# 啟動 API 與前端；手機要連線時帶入本機區網 IP
LAN_IP=192.168.x.x docker compose -f docker/compose.yaml up -d

# 檢查 GPU 是否可用
curl -k https://localhost:8443/api/health

# 啟動 JupyterLab（token 預設 beige，可用 JUPYTER_TOKEN 覆寫）
docker compose -f docker/compose.yaml --profile dev up -d lab

# 停止
docker compose -f docker/compose.yaml --profile dev down
```

- 模型權重與各種快取存在具名 volume `cache`（`/home/app/.cache`），重建映像不會重新下載。
- 手機第一次連 `https://<LAN_IP>:8443` 會出現憑證警告（Caddy 本地 CA），接受即可；或用 `<input capture>` 上傳。
- `data/`、`*.pt` 已列入 `.dockerignore`，不會被打包進映像。
