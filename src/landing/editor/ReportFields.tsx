/* eslint-disable no-restricted-syntax */
import { useEffect, useState } from "react";

export function HitReportPublishedUntilEditor({
  items, onChange,
}: {
  items: Array<{ report_id: number; published_until?: string | null }>;
  onChange: (items: Array<{ report_id: number; published_until?: string | null }>) => void;
}) {
  if (items.length === 0) return null;
  const updateOne = (id: number, value: string | null) => {
    onChange(items.map((it) => {
      if (it.report_id !== id) return it;
      if (!value) {
        const { published_until, ...rest } = it;
        void published_until;
        return rest;
      }
      return { ...it, published_until: value };
    }));
  };
  return (
    <div style={{ marginTop: 16, padding: 14, borderRadius: 10, background: "var(--color-bg-canvas, #f8fafc)", border: "1px solid var(--color-border-divider, #e2e8f0)" }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-primary, #1e293b)", marginBottom: 6 }}>
        🗓 외부 노출 종료 날짜 <span style={{ fontWeight: 500, color: "var(--color-text-muted, #94a3b8)", fontSize: 11 }}>(선택)</span>
      </div>
      <p style={{ fontSize: 11, color: "var(--color-text-secondary, #64748b)", margin: "0 0 10px", lineHeight: 1.5 }}>
        종료 날짜 지정 시 외부 학부모는 카드 통계만 보이고 PDF 본문은 가립니다. <strong>학원장은 영구 열람 가능</strong>합니다.
        빈 칸 = 영구 노출.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {items.map((it) => (
          <div key={it.report_id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12 }}>
            <span style={{ minWidth: 0, color: "var(--color-text-muted, #94a3b8)", fontWeight: 600 }}>#{it.report_id}</span>
            <input
              type="date" aria-label="보고서 공개 종료일"
              value={(it.published_until || "").slice(0, 10)}
              onChange={(e) => updateOne(it.report_id, e.target.value || null)}
              data-testid={`hit-report-published-until-${it.report_id}`}
              style={{
                flex: 1, padding: "6px 10px", borderRadius: 6,
                border: "1px solid var(--color-border-divider, #e2e8f0)",
                background: "var(--color-bg-surface, #fff)", fontSize: 13,
                color: "var(--color-text-primary, #1e293b)",
              }}
            />
            {it.published_until && (
              <button
                type="button"
                onClick={() => updateOne(it.report_id, null)}
                title="종료 날짜 해제 (영구 노출)"
                style={{
                  background: "transparent", border: "none", padding: 0,
                  color: "var(--color-text-muted, #94a3b8)", fontSize: 14, cursor: "pointer",
                }}
              >×</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 매치업 적중보고서 picker — 학원장이 자기 학원 보고서 중 홈페이지 카드로 노출할 것을 체크박스로 선택.
 * 텍스트 입력 X, 다른 곳에서 만든 보고서를 골라 박는 한 단계 인터페이스.
 */
export function HitReportPicker({ selectedIds, onChange }: { selectedIds: number[]; onChange: (ids: number[]) => void }) {
  const [reports, setReports] = useState<Array<{ id: number; document_title: string; document_category: string; hit_rate: number; hit_count: number; exam_count: number; status: string }> | null>(null);
  const [reload, retry] = useState(0);
  const [loadErr, setLoadErr] = useState(false);
  // 2026-05-12 — backend MAX_REPORTS(12) 와 일치. 기존 6 제한은 frontend-only constraint 였고
  // chip toggle / submit 통합 흐름은 12까지 OK 였음 → GUI picker 도 12로 동기.
  const MAX = 12;

  useEffect(() => {
    let cancelled = false;
    import("@admin/domains/storage/api/matchup.api").then(({ fetchHitReportList }) =>
      fetchHitReportList({ mine: false }).then((res) => {
        if (cancelled) return;
        setReports(res.reports.map((r) => ({
          id: r.id,
          document_title: r.document_title,
          document_category: r.document_category,
          hit_rate: r.hit_rate,
          hit_count: r.hit_count,
          exam_count: r.exam_count,
          status: r.status,
        })));
      }).catch(() => { if (!cancelled) setLoadErr(true); }),
    ).catch(() => { if (!cancelled) setLoadErr(true); });
    return () => { cancelled = true; };
  }, [reload]);

  const toggle = (id: number) => {
    if (selectedIds.includes(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      if (selectedIds.length >= MAX) return;
      onChange([...selectedIds, id]);
    }
  };

  if (loadErr) {
    return <p style={{ fontSize: 13, color: "var(--color-status-error, #dc2626)", margin: "12px 0" }}>적중 보고서 목록을 불러오지 못했습니다. <button onClick={() => { setLoadErr(false); retry(n => n + 1); }}>다시 시도</button></p>;
  }
  if (reports === null) {
    return <p style={{ fontSize: 13, color: "var(--color-text-muted, #94a3b8)", margin: "12px 0" }}>보고서 목록 불러오는 중...</p>;
  }
  if (reports.length === 0) {
    return (
      <div style={{ fontSize: 13, color: "var(--color-text-secondary, #64748b)", padding: "16px", background: "var(--color-bg-canvas, #f8fafc)", borderRadius: 10, lineHeight: 1.6 }}>
        아직 만들어진 적중 보고서가 없습니다.<br />
        먼저 매치업 페이지에서 시험지를 분석해 보고서를 만들어주세요.
      </div>
    );
  }

  const openPdf = (rid: number) => {
    // 어드민 인증된 PDF endpoint — staff 본인 보고서/admin은 권한 OK
    window.open(`/api/v1/matchup/hit-reports/${rid}/curated.pdf`, "_blank", "noopener");
  };

  return (
    <div>
      <p style={{ fontSize: 13, color: "var(--color-text-secondary, #64748b)", margin: "0 0 6px" }}>
        홈페이지에 보여줄 보고서를 골라주세요. <strong style={{ color: "var(--color-text-primary, #1e293b)" }}>최대 {MAX}개</strong>까지 선택 가능 (현재 {selectedIds.length}개 선택됨).
      </p>
      <p style={{ fontSize: 11, color: "var(--color-text-muted, #94a3b8)", margin: "0 0 10px" }}>
        💡 보고서를 <strong>더블클릭</strong>하거나 우측 <strong>👁 미리보기</strong>를 누르면 본문 PDF가 열립니다. 학원장이 어떤 보고서인지 직접 확인 후 선택하세요.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 380, overflowY: "auto", border: "1px solid var(--color-border-divider, #e2e8f0)", borderRadius: 10, padding: 8 }}>
        {reports.map((r) => {
          const checked = selectedIds.includes(r.id);
          const disabled = !checked && selectedIds.length >= MAX;
          const ratePct = Math.round(r.hit_rate);
          return (
            <div
              key={r.id}
              onDoubleClick={() => openPdf(r.id)}
              title="더블클릭하면 본문 PDF가 새 탭에서 열립니다"
              style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "10px 12px", borderRadius: 8,
                background: checked ? "var(--color-brand-primary-soft, rgba(37,99,235,0.08))" : "transparent",
                opacity: disabled ? 0.5 : 1,
                border: checked ? "1px solid var(--color-brand-primary, #2563EB)" : "1px solid transparent",
                userSelect: "none",
              }}
            >
              <input
                type="checkbox" aria-label={r.document_title || r.document_category || "보고서"} checked={checked} disabled={disabled}
                onChange={() => toggle(r.id)}
                style={{ width: 16, height: 16, cursor: disabled ? "not-allowed" : "pointer", flexShrink: 0 }}
              />
              <div style={{ flex: 1, minWidth: 0, cursor: disabled ? "not-allowed" : "pointer" }} onClick={() => !disabled && toggle(r.id)}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-primary, #1e293b)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {r.document_title || r.document_category || "(제목 없음)"}
                </div>
                <div style={{ fontSize: 11, color: "var(--color-text-muted, #94a3b8)", marginTop: 2 }}>
                  적중 {r.hit_count} / {r.exam_count} 문항 · 적중률 {ratePct}%{r.status === "draft" ? " · 작성 중" : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); openPdf(r.id); }}
                title="본문 PDF 미리보기 (새 탭)"
                style={{
                  display: "inline-flex", alignItems: "center", gap: 4,
                  padding: "5px 10px", borderRadius: 7,
                  background: "rgba(15,23,42,0.05)", color: "#475569",
                  border: "none", cursor: "pointer",
                  fontSize: 11, fontWeight: 600, flexShrink: 0,
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                미리보기
              </button>
              <span style={{ fontSize: 17, fontWeight: 800, color: ratePct >= 60 ? "var(--color-status-success, #10b981)" : ratePct >= 30 ? "var(--color-brand-primary, #2563EB)" : "var(--color-text-muted, #94a3b8)", letterSpacing: "-0.02em", flexShrink: 0, minWidth: 44, textAlign: "right" }}>
                {ratePct}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
