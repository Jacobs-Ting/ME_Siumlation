import type { App } from './App';

/** Items that must be shown as unverified / assumed in the UI and in reports. */
export function unverifiedItems(app: App): string[] {
  const s = app.state, out: string[] = [];
  if (!s.coordinateConvention.confirmed) out.push('座標慣例（原點、錨點、旋轉中心、背面鏡射）仍是尚未確認的假設。');
  const tent = app.keepOuts.filter((k) => k.tentativeZ).length;
  if (tent) out.push(`${tent} 個淨空區使用暫定 Z 高度（${s.keepOutZones.tentativeZ} mm），來源只有平面資料。`);
  const drafts = s.cutouts.filter((c) => c.status === 'draft');
  if (drafts.length) out.push(`${drafts.length} 個開孔仍為草稿：${drafts.map((c) => c.name).join('、')}。`);
  out.push('電子元件為簡化的參數化模型，只保證外形包絡與 JSON 一致。');
  out.push('螺絲、熱熔銅螺母與螺帽尺寸為典型資料庫數值，不是特定廠商的 datasheet 數值。');
  if (app.thermal) out.push(`熱源視圖僅供視覺化；有 ${app.thermal.unknownNominal.length} 個元件的功耗未知。`);
  out.push('來源 JSON 沒有元件重量，只估算外殼與機構件重量（以 100% 填充率計算）。');
  out.push('STL 自相交未做幾何測試（依賴 Manifold 核心保證）；最小壁厚僅為參數檢查。');
  const nv = app.drc.filter((r) => r.status === 'NOT VERIFIED').length;
  if (nv) out.push(`${nv} 個 DRC 項目為 NOT VERIFIED。`);
  const mism = app.assembly?.parts.filter((p) => p.warnings.some((w) => w.includes('placement 尺寸'))).length ?? 0;
  if (mism) out.push(`${mism} 個元件的 placement 尺寸與封裝尺寸不一致。`);
  if (s.heatsinks.some((h) => h.enabled)) out.push('散熱器為簡化參數化模型，未評估熱阻。');
  if (s.texts.length) out.push('外殼文字的字形取自本機已安裝字型，換電腦開啟可能字形不同；印刷／雷雕文字僅為外觀，不在 STL 中。');
  if (s.antennas.length) out.push(`${s.antennas.length} 支天線使用典型尺寸（非特定廠牌 datasheet）；干涉檢查以圓柱近似，外殼視為圓角方盒。`);
  if (s.product.type !== 'box') out.push(`產品樣板（${({ phone: '手機', watch: '智慧手錶', 'tws-bud': 'TWS 耳機', 'tws-case': 'TWS 充電盒', box: '' } as const)[s.product.type]}）為概念設計：螢幕、電池、凸台、斷點、錶耳等尺寸為典型值；卡扣、肋位、防水與公差未納入。${s.product.type === 'phone' ? '前蓋玻璃以密度 2.5 g/cm³ 估算重量。' : ''}`);
  out.push('STEP 匯出與 PDF／PPTX 工程報告尚未實作。');
  return out;
}
