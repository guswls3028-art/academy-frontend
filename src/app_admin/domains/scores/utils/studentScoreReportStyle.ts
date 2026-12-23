export const REPORT_STYLE = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: #d9e1ec;
    color: #172033;
    font-variant-numeric: tabular-nums;
    font-family: "Pretendard", "Malgun Gothic", "맑은 고딕", "Apple SD Gothic Neo", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .student-report-page {
    position: relative;
    width: 210mm;
    height: 297mm;
    margin: 0 auto 8mm;
    padding: 0 14mm 12mm;
    overflow: hidden;
    background: #fff;
    page-break-after: always;
  }
  .student-report-page:last-child { margin-bottom: 0; page-break-after: auto; }
  .report-topline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 14mm;
    margin: 0 -14mm;
    padding: 3.5mm 14mm;
    border-bottom: 1.1mm solid var(--report-accent);
    background: var(--report-primary);
    color: var(--report-on-primary);
    font-size: 11px;
    letter-spacing: 0.03em;
  }
  .report-brand {
    display: inline-flex;
    align-items: center;
    gap: 2.5mm;
    font-weight: 800;
    color: var(--report-on-primary);
    min-width: 0;
  }
  .report-brand-symbol {
    position: relative;
    display: inline-flex;
    min-width: 8mm;
    height: 8mm;
    max-width: 28mm;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 0.8mm 1.2mm;
    border-radius: 1.8mm;
    background: #fff;
  }
  .report-brand-logo {
    position: absolute;
    inset: 0;
    display: block;
    width: auto;
    max-width: 25mm;
    height: 6.2mm;
    margin: auto;
    background: #fff;
    object-fit: contain;
  }
  .report-brand-mark {
    display: inline-flex;
    width: 6.2mm;
    height: 6.2mm;
    align-items: center;
    justify-content: center;
    border-radius: 1.2mm;
    background: var(--report-accent);
    color: var(--report-on-accent);
    font-size: 11px;
    letter-spacing: -0.04em;
  }
  .report-brand-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .report-title-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 8mm;
    padding: 6mm 0 4mm;
    border-bottom: 0.45mm solid #172033;
  }
  h1 {
    margin: 0;
    color: #111827;
    font-size: 25px;
    line-height: 1.1;
    letter-spacing: -0.045em;
    overflow-wrap: anywhere;
  }
  .report-student-meta {
    margin-top: 2.5mm;
    color: #667085;
    font-size: 10px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .report-session-stamp {
    max-width: 53%;
    overflow-wrap: anywhere;
    text-align: right;
    color: #334155;
  }
  .report-session-stamp strong {
    display: block;
    margin-bottom: 1mm;
    color: #172033;
    font-size: 11px;
  }
  .report-session-stamp span { font-size: 11px; }
  .report-title-row.with-qr { align-items: center; gap: 4mm; padding-block: 2mm; }
  .with-qr > div:first-child { min-width: 0; flex: 1; }
  .grade-qr { flex: none; color: #172033; display: grid; justify-items: center; text-align: center; font-size: 9px; }
  .grade-qr img { width: 20mm; height: 20mm; display: block; image-rendering: pixelated; }
  .grade-qr.large img { width: 25mm; height: 25mm; }
  .grade-qr.left { order: -1; }
  .flow-band {
    display: grid;
    grid-template-columns: 34mm repeat(4, 1fr);
    min-height: 16mm;
    overflow: hidden;
    border: 0.25mm solid #ced8e6;
    border-top: 0.45mm solid #253654;
  }
  .flow-label {
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 0 4mm;
    background: var(--report-primary);
    color: var(--report-on-primary);
  }
  .flow-label strong { font-size: 11px; }
  .flow-label span { margin-top: 1mm; color: var(--report-on-primary); font-size: 10.5px; opacity: 0.74; }
  .flow-metric {
    position: relative;
    display: grid;
    grid-template-rows: 6.5mm 1fr;
    border-left: 0.25mm solid #d9e0e8;
  }
  .flow-metric span {
    display: flex;
    align-items: center;
    padding: 0 3mm;
    border-bottom: 0.25mm solid var(--report-accent);
    background: var(--report-tint);
    color: #5f6470;
    font-size: 10.5px;
  }
  .flow-metric strong {
    display: flex;
    align-items: center;
    padding: 0 3mm;
    color: #172033;
    font-size: 17px;
    letter-spacing: -0.03em;
  }
  .flow-metric strong.positive { color: #0f766e; }
  .flow-metric strong.negative { color: #c2413b; }
  .section { margin-top: 5mm; }
  .section-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 4mm;
    margin-bottom: 2.5mm;
  }
  .section-heading h2 {
    display: inline-flex;
    align-items: center;
    gap: 2mm;
    margin: 0;
    color: #172033;
    font-size: 14px;
    overflow-wrap: anywhere;
    line-height: 1.4;
    letter-spacing: -0.02em;
  }
  .section-heading h2::before {
    width: 2.8mm;
    height: 2.8mm;
    flex: 0 0 auto;
    background: var(--report-primary);
    content: "";
  }
  .section-heading span { flex-shrink: 0; max-width: 60%; text-align: right; overflow-wrap: anywhere; color: #526176; font-size: 10.5px; }
  .current-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 52mm;
    overflow: hidden;
    border: 0.25mm solid #ced8e6;
    border-top: 0.45mm solid #253654;
  }
  @media (min-width: 601px) {
    .single-assessment .assessment-title strong { font-size: 16px; }
    .single-assessment .assessment-title span { margin-top: 2mm; font-size: 11px; }
    .single-assessment .assessment-score { font-size: 20px; line-height: 1.3; }
    .single-assessment .assessment-score small { display: block; font-size: 11px; }
    .single-assessment .assessment-row { background: #fff; }
  }
  .assessment-list { display: flex; flex-direction: column; min-width: 0; }
  .assessment-table-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 23mm 24mm;
    min-height: 8mm;
    align-items: center;
    border-bottom: 0.3mm solid var(--report-accent);
    background: var(--report-tint);
    color: #283044;
    font-size: 10.5px;
    font-weight: 800;
  }
  .assessment-table-head span { padding: 0 3mm; }
  .assessment-table-head span:not(:first-child) { text-align: right; }
  .assessment-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 23mm 24mm;
    align-items: center;
    min-height: 11.5mm;
    flex: 1;
    border-bottom: 0.25mm solid #e2e8f0;
    font-size: 11px;
  }
  .assessment-row:last-child { border-bottom: 0; }
  .assessment-title { padding: 0 3mm; min-width: 0; }
  .assessment-title strong {
    display: block;
    color: #1f2937;
    font-size: 12px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .assessment-title span {
    display: block;
    margin-top: 0.5mm;
    color: #526176;
    font-size: 10.5px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .assessment-score {
    padding-right: 2mm;
    color: #172033;
    font-size: 14px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .assessment-score small { color: #526176; font-size: 9px; font-weight: 500; }
  .status {
    justify-self: end;
    min-width: 18mm;
    padding: 1.1mm 1.6mm;
    margin-right: 2mm;
    border-radius: 1mm;
    background: #edf2f7;
    color: #516078;
    font-size: 10px;
    font-weight: 800;
    text-align: center;
  }
  .status--pass { background: #dcfce7; color: #166534; }
  .status--warn { background: #fff1e8; color: #b54708; }
  .status--missing { background: #f1f5f9; color: #64748b; }
  .session-summary {
    display: grid;
    grid-auto-rows: minmax(7mm, auto);
    grid-template-rows: 8mm;
    border-left: 0.25mm solid #cbd5e1;
    background: #f7f9fc;
  }
  .session-summary-title {
    display: flex;
    min-height: 8mm;
    align-items: center;
    justify-content: center;
    border-bottom: 0.3mm solid var(--report-accent);
    background: var(--report-tint);
    color: #283044;
    font-size: 10.5px;
    font-weight: 800;
  }
  .session-fact {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 7mm;
    padding: 0 3mm;
    border-bottom: 0.25mm solid #e2e8f0;
    color: #68758a;
    font-size: 10.5px;
  }
  .session-fact:last-child { border-bottom: 0; }
  .session-fact strong { color: #172033; font-size: 11px; }
  .session-fact small { display: block; font-size: 9px; font-weight: 500; text-align: right; }
  .compact .section { margin-top: 3mm; }
  .compact .trend-chart { height: 38mm; }
  .compact .report-title-row { padding: 4mm 0 3mm; }
  .trend-panel {
    padding: 2mm 0 0;
    background: #fff;
  }
  .trend-chart { width: 100%; height: 46mm; overflow: visible; }
  .trend-chart text { fill: #526176; font-size: 11px; }
  .trend-chart .trend-score { fill: #172033; font-size: 13px; font-weight: 800; }
  .trend-chart .trend-round { fill: #283044; font-size: 12px; font-weight: 700; }
  .trend-note {
    margin-top: 1mm;
    color: #526176;
    font-size: 11px;
    text-align: right;
  }
  .history-table, .item-table {
    width: 100%;
    border-collapse: collapse;
    border-top: 0.45mm solid #172033;
    font-size: 10.5px;
  }
  .history-table { table-layout: fixed; }
  .history-table col:nth-child(1) { width: 34%; }
  .history-table col:nth-child(2) { width: 33%; }
  .history-table col:nth-child(3) { width: 14%; }
  .history-table col:nth-child(4) { width: 9%; }
  .history-table col:nth-child(5) { width: 10%; }
  .history-table th, .item-table th {
    padding: 1.8mm 1.6mm;
    border-bottom: 0.3mm solid var(--report-accent);
    background: var(--report-tint);
    color: #283044;
    font-weight: 800;
    text-align: left;
  }
  .history-table td, .item-table td {
    padding: 1.8mm 1.6mm;
    border-bottom: 0.22mm solid #e2e8f0;
    color: #334155;
  }
  .history-table th { white-space: nowrap; }
  .history-table td {
    line-height: 1.4;
    overflow-wrap: anywhere;
    vertical-align: top;
  }
  .history-table td:nth-child(n + 3) {
    white-space: nowrap;
    vertical-align: middle;
  }
  .history-table th.num, .history-table td.num,
  .item-table th.num, .item-table td.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .history-table td strong, .item-table td strong { color: #172033; }
  .history-result { font-weight: 800; }
  .history-result--pass { color: #15803d; }
  .history-result--warn { color: #c2413b; }
  .teacher-comment {
    display: flex;
    gap: 5mm;
    margin-top: 4mm;
    padding: 3mm 4mm;
    font-size: 12px;
    line-height: 1.6;
    overflow-wrap: anywhere;
    background: var(--report-tint);
    border-left: 1mm solid var(--report-primary);
  }
  .teacher-comment strong { flex: none; }
  .analysis-grid, .item-columns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5mm;
    align-items: start;
  }
  .analysis-grid > :only-child, .item-columns > :only-child { grid-column: 1 / -1; }
  .analysis-grid > div {
    border-top: 0.45mm solid #253654;
    font-size: 11px;
    color: #42526b;
  }
  .analysis-grid h3, .coaching-box h3 {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 3mm;
    margin: 0;
    font-size: 12px;
    color: #172033;
  }
  .analysis-grid h3 { padding: 2.5mm 0; }
  .analysis-grid h3 span, .coaching-box h3 span { font-size: 10.5px; font-weight: 500; }
  .kind-row {
    display: grid;
    grid-template-columns: 61px 1fr auto 48px;
    align-items: center;
    gap: 8px;
    margin-bottom: 2.5mm;
  }
  .kind-row strong { text-align: right; color: #172033; }
  .meter { height: 6px; background: #e8edf4; }
  .meter div { height: 100%; background: var(--report-primary); }
  .review-note { padding: 2mm 3mm; background: #f3f6fa; line-height: 1.5; }
  .review-note strong { color: #9c3c13; margin-right: 2mm; }
  .score-map { display: flex; flex-wrap: wrap; gap: 1px; margin-top: 6px; }
  .score-map span { min-width: 15px; flex: 1; max-width: 32px; padding: 2px 0; text-align: center; background: #f1f5f9; font-size: 9px; }
  .score-map b { display: block; font-size: 12px; color: #176657; }
  .score-map .mark-zero, .score-map .mark-partial { background: #fff0e6; }
  .mark-zero b, .mark-partial b { color: #ac431d; }
  .mark-unknown b { color: #64748b; }
  .compare-values { display: flex; gap: 1mm; justify-content: space-between; align-items: center; flex-wrap: wrap; }
  .compare-values strong { color: #172033; font-size: 13px; }
  .compare-line { display: flex; flex-wrap: wrap; gap: 4px; justify-content: space-between; padding: 5px 7px; margin-top: 6px; background: #f2f5f9; }
  .rank-position { color: #172033; }
  .unit-layout { display: flex; align-items: center; gap: 14px; border-top: 1.5px solid #253654; }
  .unit-radar { width: 170px; height: 158px; flex: none; }
  .unit-table { flex: 1; width: 100%; border-collapse: collapse; font-size: 11px; text-align: right; font-variant-numeric: tabular-nums; }
  .unit-table thead { background: var(--report-tint); }
  .unit-table td, .unit-table th { padding: 4px 7px; border-bottom: 1px solid #dce3ec; white-space: nowrap; }
  .unit-table th:first-child { text-align: left; white-space: normal; overflow-wrap: anywhere; }
  .unit-table th b { display: inline-block; color: #526176; min-width: 15px; }
  .unit-table td .meter { margin-top: 2px; height: 3px; }
  .unit-table .unit-focus { background: #fff5e9; color: #953c15; }
  .unit-focus .meter div { background: #bf5727; }
  .unit-priority { padding: 6px 10px; margin-top: 5px; background: #fff5e9; font-size: 11px; color: #743612; overflow-wrap: anywhere; }
  .unit-priority strong { margin-right: 8px; }
  .unit-note { margin-top: 4px; font-size: 10px; color: #526176; }
  .score-bands { display: flex; align-items: flex-end; margin-top: 2mm; }
  .band { flex: 1; text-align: center; font-size: 10px; }
  .band div { background: #a3b4c9; width: 64%; margin: 3px auto 0; }
  .band span { display: block; padding-top: 3px; border-top: 1px solid #bbc8d8; }
  .band--mine div { background: var(--report-primary); }
  .band--mine span { font-weight: 800; color: #172033; }
  .item-table tr.needs-review { background: #fff4ed; }
  .item-table td, .item-table th { padding: 1.9mm 1.1mm; }
  .item-table td { overflow-wrap: anywhere; }
  .item-table td:nth-child(4), .item-table th:nth-child(4) { padding-left: 1mm; }
  .item-table .history-result b { font-size: 13px; }
  .item-table small { display: block; font-size: 9px; color: #526176; }
  .item-table.with-units td { padding: 3px 4px; line-height: 1.28; }
  .item-table .num { white-space: nowrap; }
  .item-table .history-result--warn { color: #9c3c13; }
  .item-table th:last-child { text-align: right; }
  .item-table td:last-child { text-align: right; }
  .accuracy { display: flex; gap: 4px; align-items: center; justify-content: flex-end; }
  .accuracy .meter { flex: 1; max-width: 60px; min-width: 20px; }
  .accuracy .meter div { background: #7c94b1; }
  .needs-review .accuracy .meter div { background: #ce724c; }
  .coaching-box {
    margin-top: 5mm;
    padding: 4mm 5mm;
    border: 0.3mm solid var(--report-accent);
    border-left: 1.2mm solid var(--report-accent);
    background: var(--report-tint);
  }
  .coaching-box h3 { margin-bottom: 2mm; }
  .coaching-box ul {
    margin: 0;
    padding-left: 4mm;
    color: #40506a;
    font-size: 11.5px;
    line-height: 1.65;
  }
  .empty-cell { color: #526176 !important; text-align: center !important; }
  .report-footer {
    position: absolute;
    right: 14mm;
    bottom: 7mm;
    left: 14mm;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 2.5mm;
    border-top: 0.25mm solid #cbd5e1;
    color: #526176;
    font-size: 10px;
  }
  @media (min-width: 601px) {
    .with-analysis .report-title-row { padding: 12px 0 8px; }
    .with-analysis .teacher-comment { padding: 7px 12px; margin-top: 9px; }
    .with-analysis .section-heading { margin-bottom: 6px; }
    .with-analysis .assessment-table-head, .with-analysis .session-summary-title { min-height: 25px; }
    .with-analysis .assessment-row { min-height: 37px; }
    .with-analysis .session-summary { grid-template-rows: 25px; grid-auto-rows: minmax(22px, auto); }
    .with-analysis .session-fact { min-height: 22px; }
    .with-analysis .analysis-grid h3 { padding: 6px 0; }
    .with-analysis .kind-row { margin-bottom: 6px; }
    .with-analysis .flow-band { min-height: 43px; }
    .with-analysis .flow-metric { grid-template-rows: 18px 1fr; }
    .with-analysis .flow-metric strong { font-size: 14px; }
    .with-analysis .trend-chart { height: 123px; }
    .with-analysis .trend-panel { padding-top: 0; }
    .with-analysis .trend-note { margin: 0; }
    .tight .section { margin-top: 7px; }
    .tight .section-heading { margin-bottom: 3px; }
    .tight .section-heading h2 { font-size: 13px; }
    .tight .trend-chart { height: 110px; }
    .tight .unit-table td, .tight .unit-table th { padding-block: 3px; }
    .tight .unit-radar { height: 140px; }
    .tight .history-table td, .tight .item-table td { padding-block: 3px; }
    .tight .assessment-row { min-height: 32px; }
    .tight .teacher-comment { font-size: 11px; line-height: 1.45; }
    .tight .report-title-row { padding-block: 8px; }
    .dense .flow-band { display: flex; justify-content: space-between; min-height: 30px; }
    .dense .flow-metric { display: flex; align-items: center; }
    .dense .flow-metric span { background: transparent; border: 0; padding: 0 3px; }
    .dense .flow-metric strong { font-size: 12px; padding: 0 5px; }
    .dense .trend-note { display: none; }
    .dense .assessment-title strong, .dense .assessment-title span { display: inline; font-size: 10px; }
    .dense .assessment-title strong { margin-right: 5px; }
    .dense .assessment-row { min-height: 24px; }
    .dense .item-table.with-units td { padding-block: 2px; }
    .dense .unit-table td, .dense .unit-table th { padding-block: 2px; font-size: 10px; }
    .dense .unit-radar { height: 123px; }
  }
  @media screen and (max-width: 600px) {
    .unit-layout { flex-direction: column; gap: 4px; }
    .unit-table { font-size: 10.5px; }
    .unit-table td, .unit-table th { padding: 6px 2px; }
    .unit-table th b { min-width: 10px; }
    .unit-priority { line-height: 1.6; }
    .unit-note { line-height: 1.5; }
    .score-map { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 2px; }
    .score-map span { max-width: none; font-size: 10px; }
    .item-table.with-units td { padding: 6px 2px; }
    body { background: #e9eef4; }
    .student-report-page {
      width: 100%;
      height: auto;
      min-height: 0;
      margin: 0 0 10px;
      padding: 0 18px 24px;
      overflow: visible;
    }
    .report-topline {
      min-height: 56px;
      margin: 0 -18px;
      padding: 10px 18px;
      gap: 12px;
      font-size: 10px;
    }
    .report-brand { max-width: 72%; }
    .report-brand-symbol { min-width: 34px; height: 34px; max-width: 112px; padding: 4px 6px; }
    .report-brand-logo { max-width: 100px; height: 26px; }
    .report-brand-mark { width: 26px; height: 26px; }
    .report-title-row {
      align-items: stretch;
      flex-direction: column;
      gap: 14px;
      padding: 18px 0 12px;
    }
    .report-title-row.with-qr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
    .with-qr .report-session-stamp { grid-column: 1 / -1; grid-row: 2; }
    .with-qr:has(.left) { grid-template-columns: auto minmax(0, 1fr); }
    .with-qr .grade-qr { grid-row: 1; }
    h1 { font-size: clamp(27px, 9vw, 36px); }
    .report-student-meta { margin-top: 8px; font-size: 12px; }
    .report-session-stamp {
      display: flex;
      width: 100%;
      max-width: none;
      min-width: 0;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0;
      text-align: left;
    }
    .report-session-stamp strong { margin: 0; font-size: 12px; overflow-wrap: anywhere; }
    .report-session-stamp span { flex: 0 0 auto; font-size: 10px; }
    .flow-band {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      min-height: 0;
      margin-bottom: 6px;
      border-radius: 9px;
    }
    .flow-label {
      grid-column: 1 / -1;
      min-height: 58px;
      padding: 12px 14px;
    }
    .flow-label strong { font-size: 13px; }
    .flow-label span { font-size: 10px; }
    .flow-metric {
      min-height: 70px;
      grid-template-rows: 30px 1fr;
      border-top: 1px solid #d9e0e8;
    }
    .flow-metric:nth-child(even) { border-left: 0; }
    .flow-metric span { padding: 0 12px; font-size: 10px; }
    .flow-metric strong { padding: 0 12px; font-size: 19px; }
    .section { margin-top: 24px; }
    .section-heading {
      align-items: flex-start;
      flex-direction: column;
      gap: 5px;
      margin-bottom: 10px;
    }
    .section-heading h2 { gap: 8px; font-size: 15px; }
    .section-heading h2::before { width: 10px; height: 10px; }
    .section-heading span { padding-left: 18px; font-size: 10px; line-height: 1.4; }
    .current-grid {
      grid-template-columns: minmax(0, 1fr);
      border-radius: 9px;
    }
    .assessment-table-head,
    .assessment-row {
      grid-template-columns: minmax(0, 1fr) 64px 70px;
    }
    .assessment-table-head { min-height: 34px; font-size: 10px; }
    .assessment-table-head span { padding: 0 10px; }
    .assessment-row { min-height: 58px; font-size: 10px; }
    .assessment-title { padding: 9px 10px; }
    .assessment-title strong { font-size: 12px; }
    .assessment-title span { font-size: 11px; }
    .assessment-score { padding-right: 4px; font-size: 13px; }
    .status { min-width: 0; margin-right: 8px; padding: 5px 6px; font-size: 11px; word-break: keep-all; }
    .session-summary {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      border-top: 1px solid #cbd5e1;
      border-left: 0;
    }
    .session-summary-title { grid-column: 1 / -1; min-height: 34px; font-size: 10px; }
    .session-fact {
      min-height: 38px;
      padding: 0 10px;
      font-size: 10px;
    }
    .session-fact:nth-child(even) { border-right: 1px solid #e2e8f0; }
    .session-fact strong { font-size: 11px; }
    .session-fact--total { grid-column: 1 / -1; min-height: 44px; gap: 12px; }
    .session-fact--total:nth-child(even) { border-right: 0; }
    .session-fact small { font-size: 10px; line-height: 1.5; }
    .trend-panel { min-height: 0; padding: 14px 10px 8px; border-radius: 9px; }
    .trend-chart, .compact .trend-chart { height: auto; }
    .trend-chart text { font-size: 17px; }
    .trend-chart .trend-score, .trend-chart .trend-round { font-size: 19px; }
    .trend-note { margin-top: 4px; font-size: 10px; }
    .analysis-grid, .item-columns { grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .section-heading span { max-width: 100%; text-align: left; }
    .teacher-comment { flex-direction: column; gap: 4px; font-size: 13px; }
    .item-table th, .item-table td { padding: 8px 2px; }
    .item-table { font-size: 11px; }
    .item-table td:nth-child(4), .item-table th:nth-child(4) { padding-left: 6px; }
    .item-table .accuracy .meter { display: none; }
    .compare-values strong { font-size: 12px; }
    .flow-label { flex-direction: row; justify-content: space-between; min-height: 0; }
    .trend-chart .trend-round, .trend-chart .trend-date { font-size: 17px; }
    .trend-chart .trend-score { font-size: 17px; }
    .history-table { display: block; border-top: 0; font-size: 12px; }
    .history-table colgroup { display: none; }
    .history-table td:nth-child(2) { grid-column: 1 / -1; grid-row: 1; }
    .history-table td:nth-child(1) { grid-column: 1 / -1; }
    .history-table td:nth-child(5) { grid-column: 1 / -1; }
    .history-table thead { display: none; }
    .history-table tbody { display: grid; gap: 9px; }
    .history-table tr {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0;
      overflow: hidden;
      border: 1px solid #dce3eb;
      border-top: 3px solid var(--report-accent);
      border-radius: 8px;
      background: #fff;
    }
    .history-table td {
      display: flex;
      min-width: 0;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 10px;
      border-bottom: 1px solid #eef2f6;
      text-align: right;
      overflow-wrap: anywhere;
    }
    .history-table td::before {
      flex: 0 0 auto;
      color: #526176;
      font-size: 11px;
      font-weight: 700;
      content: attr(data-label);
    }
    .history-table td:nth-last-child(-n + 2) { border-bottom: 0; }
    .empty-cell { grid-column: 1 / -1; justify-content: center !important; }
    .empty-cell::before { display: none; }
    .coaching-box { margin-top: 24px; padding: 15px 16px; }
    .coaching-box h3 { margin-bottom: 8px; font-size: 12px; }
    .coaching-box ul { padding-left: 18px; font-size: 11px; line-height: 1.7; }
    .report-footer {
      position: static;
      gap: 12px;
      margin-top: 30px;
      padding-top: 12px;
      font-size: 11px;
    }
  }
  @media print {
    body { background: #fff; }
    .student-report-page { margin: 0; }
  }
`;
