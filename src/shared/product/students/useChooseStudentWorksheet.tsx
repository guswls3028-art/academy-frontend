import { createRef, useCallback } from "react";
import { useConfirm } from "@/shared/ui/confirm";
import type { ChooseStudentWorksheet } from "./studentExcel";

export function useChooseStudentWorksheet(): ChooseStudentWorksheet {
  const confirm = useConfirm();
  return useCallback(async (names: string[]) => {
    const input = createRef<HTMLSelectElement>();
    let chosen = "";
    const confirmed = await confirm({
      title: "명단 시트 선택",
      message: "명단으로 보이는 시트가 여러 개입니다. 등록할 시트를 하나 선택해 주세요.",
      content: (
        <label className="my-3 block min-w-0 text-sm">
          명단 시트
          <select ref={input} required defaultValue="" className="ds-input mt-1 min-h-11 w-full min-w-0">
            <option disabled value="">시트 선택</option>
            {names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      ),
      confirmText: "선택한 시트 확인",
      validate: () => {
        if (!input.current?.reportValidity()) return false;
        chosen = input.current.value;
        return names.includes(chosen);
      },
    });
    if (!confirmed || !chosen) throw new Error("시트를 선택하지 않았습니다. 파일을 다시 선택해 주세요.");
    return chosen;
  }, [confirm]);
}
