/* eslint-disable no-restricted-syntax */
// PATH: src/app_teacher/domains/exams/pages/ExamBundlesPage.tsx
// 시험 번들 — 여러 시험/과제 템플릿을 묶어 차시에 일괄 적용하는 CRUD
import { useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { EmptyState, ICON } from "@/shared/ui/ds";
import { InlineHelp } from "@/shared/ui/guide";
import { ChevronLeft, Plus, Pencil, Trash2, X, FolderPlus } from "@teacher/shared/ui/Icons";
import { Card, TabBar } from "@teacher/shared/ui/Card";
import { Badge } from "@teacher/shared/ui/Badge";
import BottomSheet from "@teacher/shared/ui/BottomSheet";
import { EmptyActionButton } from "@teacher/shared/ui/EmptyActionButton";
import { teacherToast } from "@teacher/shared/ui/teacherToast";
import { extractApiError } from "@/shared/utils/extractApiError";
import { useConfirm } from "@/shared/ui/confirm";
import {
  fetchBundles, fetchBundle, createBundle, updateBundle, deleteBundle,
  type BundleItemInput, type TemplateBundle,
} from "@admin/domains/exams/api/templateBundles";
import { adminExamsQueryKeys } from "@admin/domains/exams/queryKeys";
import { fetchTemplatesWithUsage, fetchHomeworkTemplatesWithUsage } from "../api";
import { teacherExamsQueryKeys } from "../queryKeys";

export default function ExamBundlesPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [form, setForm] = useState<"new" | number | null>(null);

  const { data: bundles, isLoading, isError, refetch } = useQuery({
    queryKey: adminExamsQueryKeys.templateBundles,
    queryFn: fetchBundles,
  });

  const deleteMut = useMutation({
    mutationFn: deleteBundle,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminExamsQueryKeys.templateBundles });
      teacherToast.success("묶음이 삭제되었습니다.");
    },
    onError: (e) => teacherToast.error(extractApiError(e, "묶음을 삭제하지 못했습니다.")),
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 py-0.5">
        <button onClick={() => navigate(-1)} className="flex p-1 cursor-pointer"
          style={{ background: "none", border: "none", color: "var(--tc-text-secondary)" }}>
          <ChevronLeft size={ICON.lg} />
        </button>
        <h1 className="text-[17px] font-bold flex-1" style={{ color: "var(--tc-text)" }}>시험 묶음</h1>
        <InlineHelp
          title="시험 묶음 안내"
          tone="teacher"
          align="right"
          ariaLabel="시험 묶음 도움말"
          iconSize={15}
        >
          <p>여러 시험·과제 템플릿을 한 번에 묶어 차시에 일괄 적용할 때 사용합니다.</p>
        </InlineHelp>
        <button onClick={() => setForm("new")}
          className="flex items-center gap-1 text-xs font-bold cursor-pointer"
          style={{ padding: "6px 12px", borderRadius: "var(--tc-radius)", border: "none", background: "var(--tc-primary)", color: "var(--tc-primary-contrast)" }}>
          <Plus size={ICON.xs} /> 새 묶음
        </button>
      </div>

      {isLoading ? <EmptyState scope="panel" tone="loading" title="불러오는 중…" /> :
        isError ? <EmptyState scope="panel" tone="error" title="묶음을 불러오지 못했습니다"
          actions={<EmptyActionButton onClick={() => void refetch()}>다시 시도</EmptyActionButton>} /> :
        bundles && bundles.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {bundles.map((b) => (
              <Card key={b.id} style={{ padding: "var(--tc-space-3) var(--tc-space-4)" }}>
                <div className="flex items-start gap-2">
                  <FolderPlus size={ICON.sm} style={{ color: "var(--tc-primary)", flexShrink: 0, marginTop: 2 }} />
                  <div className="flex-1 min-w-0 break-words">
                    <div className="text-sm font-semibold" style={{ color: "var(--tc-text)" }}>{b.name}</div>
                    {b.description && <div className="text-[11px] mt-0.5" style={{ color: "var(--tc-text-muted)" }}>{b.description}</div>}
                    <div className="text-[11px] mt-1" style={{ color: "var(--tc-text-muted)" }}>
                      항목 {b.items.length}개
                    </div>
                  </div>
                  <div className="flex gap-0.5 shrink-0">
                    <button aria-label={`${b.name} 묶음 편집`} onClick={() => setForm(b.id)} className="flex p-1.5 cursor-pointer"
                      style={{ background: "none", border: "none", color: "var(--tc-text-muted)" }}>
                      <Pencil size={ICON.md} />
                    </button>
                    <button aria-label={`${b.name} 묶음 삭제`} onClick={async () => {
                        const ok = await confirm({ title: "묶음 삭제", message: `'${b.name}' 묶음을 삭제하시겠습니까?`, confirmText: "삭제", danger: true });
                        if (ok) deleteMut.mutate(b.id);
                      }}
                      className="flex p-1.5 cursor-pointer"
                      style={{ background: "none", border: "none", color: "var(--tc-danger)" }}>
                      <Trash2 size={ICON.md} />
                    </button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState
            scope="panel"
            tone="empty"
            title="묶음이 없습니다"
            description="자주 함께 쓰는 시험·과제 템플릿을 묶어두면 차시에 한 번에 적용할 수 있습니다."
            actions={
              <EmptyActionButton onClick={() => setForm("new")}>
                새 묶음 만들기
              </EmptyActionButton>
            }
          />
        )}

      {form === "new" && <BundleFormSheet onClose={() => setForm(null)} />}
      {typeof form === "number" && <EditBundle key={form} id={form} onClose={() => setForm(null)} />}
    </div>
  );
}

/* ─── Bundle Form Sheet ─── */
type BundleItem = {
  kind: "exam" | "homework";
  template_id: number | null;
  title: string;
  override?: string;
  config?: BundleItemInput["config"];
};

// PUT replaces all items. Never initialize an editor from a failed or pending read.
function EditBundle({ id, onClose }: { id: number; onClose: () => void }) {
  const detail = useQuery({
    queryKey: teacherExamsQueryKeys.bundle(id),
    queryFn: () => fetchBundle(id),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (detail.data) return <BundleFormSheet editData={detail.data} onClose={onClose} />;
  return (
    <BottomSheet open onClose={onClose} title="묶음 편집">
      {detail.isError ? <EmptyState scope="panel" tone="error" title="묶음 정보를 불러오지 못했습니다"
        actions={<EmptyActionButton onClick={() => void detail.refetch()}>다시 시도</EmptyActionButton>} />
        : <EmptyState scope="panel" tone="loading" title="불러오는 중…" />}
    </BottomSheet>
  );
}

function BundleFormSheet({ onClose, editData }: {
  onClose: () => void; editData?: TemplateBundle;
}) {
  const qc = useQueryClient();
  const isEdit = !!editData;
  const [name, setName] = useState(editData?.name ?? "");
  const [description, setDescription] = useState(editData?.description ?? "");
  const [items, setItems] = useState<BundleItem[]>(() => (editData?.items ?? []).map(item => ({
    kind: item.item_type,
    template_id: item.item_type === "exam" ? item.exam_template : item.homework_template,
    title: item.title_override || item.template_title || "연결이 끊긴 템플릿",
    override: item.title_override,
    config: item.config ?? undefined,
  })));
  const [pickerOpen, setPickerOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: () => {
      const inputs = items.map((item, display_order): BundleItemInput => {
        if (!item.template_id) throw new Error("연결이 끊긴 항목을 빼고 사용할 템플릿을 다시 추가해 주세요.");
        return {
          item_type: item.kind,
          ...(item.kind === "exam" ? { exam_template_id: item.template_id } : { homework_template_id: item.template_id }),
          title_override: item.override,
          config: item.config,
          display_order,
        };
      });
      const payload = { name: name.trim(), description: description.trim(), items: inputs };
      return editData ? updateBundle(editData.id, payload) : createBundle(payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminExamsQueryKeys.templateBundles });
      teacherToast.success(isEdit ? "수정되었습니다." : "묶음이 생성되었습니다.");
      onClose();
    },
    onError: (error) => teacherToast.error(extractApiError(error, "묶음을 저장하지 못했습니다. 다시 시도해 주세요.")),
  });

  return (
    <BottomSheet open onClose={onClose} closeDisabled={mutation.isPending} title={isEdit ? "묶음 편집" : "묶음 생성"}>
      <div className="flex flex-col gap-2.5" style={{ padding: "var(--tc-space-3) 0" }}>
        <Fld label="묶음 이름 *" value={name} onChange={setName} placeholder="예: 1학기 중간고사 세트" />
        <Fld label="설명" value={description} onChange={setDescription} placeholder="묶음 설명 (선택)" />

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-semibold" style={{ color: "var(--tc-text-muted)" }}>포함된 항목 ({items.length})</label>
            <button onClick={() => setPickerOpen(true)} type="button"
              className="flex items-center gap-0.5 text-[11px] font-semibold cursor-pointer"
              style={{ padding: "3px 8px", borderRadius: "var(--tc-radius-sm)", border: "1px solid var(--tc-primary)", background: "var(--tc-primary-bg)", color: "var(--tc-primary)" }}>
              <Plus size={ICON.xs} /> 템플릿 추가
            </button>
          </div>
          {items.length === 0 ? (
            <div className="text-[12px] py-3 text-center" style={{ color: "var(--tc-text-muted)", borderRadius: "var(--tc-radius-sm)", background: "var(--tc-surface-soft)" }}>
              항목을 추가하세요
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {items.map((it, i) => (
                <div key={i} className="flex items-center gap-2"
                  style={{ padding: "6px 10px", borderRadius: "var(--tc-radius-sm)", background: "var(--tc-surface-soft)" }}>
                  <Badge tone={it.kind === "exam" ? "primary" : "info"} size="xs">{it.kind === "exam" ? "시험" : "과제"}</Badge>
                  <span className="text-[13px] flex-1 truncate" style={{ color: "var(--tc-text)" }}>{it.title}</span>
                  <button aria-label={`${it.title} 항목 빼기`} onClick={() => setItems(items.filter((_, idx) => idx !== i))}
                    className="flex p-0.5 cursor-pointer" style={{ background: "none", border: "none", color: "var(--tc-text-muted)" }}>
                    <X size={ICON.sm} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <button onClick={() => mutation.mutate()} disabled={!name.trim() || mutation.isPending}
          className="w-full text-sm font-bold cursor-pointer mt-1"
          style={{ padding: "12px", borderRadius: "var(--tc-radius)", border: "none", background: name.trim() ? "var(--tc-primary)" : "var(--tc-surface-soft)", color: name.trim() ? "var(--tc-primary-contrast)" : "var(--tc-text-muted)" }}>
          {mutation.isPending ? "저장 중…" : isEdit ? "수정" : "생성"}
        </button>
      </div>

      <TemplatePickerSheet open={pickerOpen} onClose={() => setPickerOpen(false)}
        onPick={(it) => {
          if (items.some(i => i.kind === it.kind && i.template_id === it.template_id)) {
            teacherToast.info("이미 추가된 항목입니다.");
            return;
          }
          setItems([...items, it]);
          setPickerOpen(false);
        }} />
    </BottomSheet>
  );
}

/* ─── Template Picker Sheet ─── */
function TemplatePickerSheet({ open, onClose, onPick }: {
  open: boolean; onClose: () => void; onPick: (it: BundleItem) => void;
}) {
  const [pickerTab, setPickerTab] = useState<"exam" | "homework">("exam");
  const exams = useQuery({
    queryKey: teacherExamsQueryKeys.examTemplatesUsage,
    queryFn: fetchTemplatesWithUsage,
    enabled: open && pickerTab === "exam",
  });
  const homeworks = useQuery({
    queryKey: teacherExamsQueryKeys.homeworkTemplatesUsage,
    queryFn: fetchHomeworkTemplatesWithUsage,
    enabled: open && pickerTab === "homework",
  });

  const query = pickerTab === "exam" ? exams : homeworks;
  const list = query.data;

  return (
    <BottomSheet open={open} onClose={onClose} title="템플릿 선택">
      <div className="flex flex-col gap-2.5" style={{ padding: "var(--tc-space-3) 0" }}>
        <TabBar
          tabs={[
            { key: "exam" as const, label: "시험" },
            { key: "homework" as const, label: "과제" },
          ]}
          value={pickerTab}
          onChange={setPickerTab}
        />
        {query.isLoading ? <EmptyState scope="panel" tone="loading" title="불러오는 중…" /> :
          query.isError ? <EmptyState scope="panel" tone="error" title="템플릿을 불러오지 못했습니다"
            actions={<EmptyActionButton onClick={() => void query.refetch()}>다시 시도</EmptyActionButton>} /> :
          list && list.length > 0 ? (
          <div className="flex flex-col gap-1">
            {list.map((t) => {
              const title = (t.title ?? t.name ?? "").trim() || "제목 없음";
              return (
                <button key={t.id} onClick={() => onPick({ kind: pickerTab, template_id: t.id, title })}
                  type="button"
                  className="text-left cursor-pointer"
                  style={{ padding: "10px 12px", borderRadius: "var(--tc-radius-sm)", border: "1px solid var(--tc-border)", background: "var(--tc-surface)" }}>
                  <div className="text-sm font-semibold break-words" style={{ color: "var(--tc-text)" }}>{title}</div>
                  {(t.subject ?? t.category) && (
                    <div className="text-[11px] mt-0.5" style={{ color: "var(--tc-text-muted)" }}>{t.subject ?? t.category}</div>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            scope="panel"
            tone="empty"
            title="템플릿이 없습니다"
            description="시험 또는 과제 템플릿을 먼저 만들어두면 묶음에 추가할 수 있습니다."
          />
        )}
      </div>
    </BottomSheet>
  );
}

function Fld({ label, value, onChange, placeholder, type = "text" }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  return (
    <div>
      <label className="text-[11px] font-semibold block mb-1" style={{ color: "var(--tc-text-muted)" }}>{label}</label>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label}
        className="w-full text-sm"
        style={{ padding: "8px 10px", borderRadius: "var(--tc-radius-sm)", border: "1px solid var(--tc-border-strong)", background: "var(--tc-surface-soft)", color: "var(--tc-text)", outline: "none" }} />
    </div>
  );
}
