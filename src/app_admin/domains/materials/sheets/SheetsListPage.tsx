// PATH: src/app_admin/domains/materials/sheets/SheetsListPage.tsx
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, EmptyState, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { listSheetsApi, type SheetEntity } from "./sheets.api";
import { SheetsEditorModal } from "./components/editor/SheetsEditorModal";
import { SheetsCreateModal } from "./components/SheetsCreateModal";
import { adminMaterialsQueryKeys } from "../queryKeys";
import styles from "./SheetsListPage.module.css";

export default function SheetsListPage() {
  const qc = useQueryClient();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const sheetsQ = useQuery({
    queryKey: adminMaterialsQueryKeys.sheets,
    queryFn: listSheetsApi,
  });

  const items = useMemo(() => sheetsQ.data ?? [], [sheetsQ.data]);

  return (
    <>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold">시험지</div>
            <div className="text-xs text-[var(--color-text-muted)]">
              시험에 사용할 시험지 양식입니다.
            </div>
          </div>

          <Button type="button" intent="primary" size="md" leftIcon={<Plus size={ICON_FOR_BUTTON.md} />} onClick={() => setCreateOpen(true)}>
            시험지 생성
          </Button>
        </div>

        {sheetsQ.isError && (
          <EmptyState
            tone="error"
            title="시험지를 불러오지 못했습니다"
            description="잠시 후 다시 시도하세요."
            actions={
              <Button type="button" intent="secondary" size="sm" onClick={() => sheetsQ.refetch()}>
                다시 불러오기
              </Button>
            }
          />
        )}

        {!sheetsQ.isError && items.length === 0 && !sheetsQ.isLoading && (
          <EmptyState
            title="시험지가 없습니다"
            description="시험지를 먼저 생성하세요."
          />
        )}

        {items.length > 0 && (
          <table className="table w-full">
            <thead>
              <tr>
                <th>시험지 이름</th>
                <th className={styles.actionColumn}>관리</th>
              </tr>
            </thead>
            <tbody>
              {items.map((s: SheetEntity) => (
                <tr key={s.id}>
                  <td className={styles.sheetName}>{s.title}</td>
                  <td className={styles.actionCell}>
                    <Button type="button" intent="secondary" size="sm" onClick={() => setEditingId(s.id)}>
                      편집
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <SheetsCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(sheet) => {
          qc.invalidateQueries({ queryKey: adminMaterialsQueryKeys.sheets });
          setCreateOpen(false);
          setEditingId(sheet.id);
        }}
      />

      {editingId !== null && (
        <SheetsEditorModal
          open
          sheetId={editingId}
          onClose={() => setEditingId(null)}
        />
      )}
    </>
  );
}
