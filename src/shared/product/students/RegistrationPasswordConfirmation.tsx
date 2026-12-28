import { useJeongseongwonProgram } from "@/shared/program";
import { createRef } from "react";
import { useConfirm } from "@/shared/ui/confirm";
import type { ConfirmOptions } from "@/shared/ui/confirm/ConfirmDialog";
import RegistrationPasswordChoices, { type ChoiceHandle, type PasswordChoiceOptions, type RegistrationPasswordChoice } from "./RegistrationPasswordChoices";

export type { RegistrationPasswordChoice } from "./RegistrationPasswordChoices";

export function useRegistrationPasswordConfirmation() {
  const jsw = useJeongseongwonProgram();
  const confirm = useConfirm();
  return async (options: PasswordChoiceOptions & Omit<ConfirmOptions, "content" | "validate" | "rememberKey">): Promise<RegistrationPasswordChoice | null> => {
    const choiceRef = createRef<ChoiceHandle>();
    let value: RegistrationPasswordChoice | null = null;
    const confirmed = await confirm({
      ...options,
      ...(jsw && (options.skipParent || ("parentPhone" in options && !options.parentPhone))
        ? { message: options.studentAlreadySelected ? "학생 계정만 처리합니다. 학부모 계정은 만들지 않습니다." : "학생 계정의 초기 비밀번호를 선택해 주세요." }
        : {}),
      content: <RegistrationPasswordChoices skipParent={jsw && "parentPhone" in options && !options.parentPhone} {...options} choiceRef={choiceRef} />,
      validate: () => {
        if (!choiceRef.current?.validate()) return false;
        value = choiceRef.current.value();
        return true;
      },
    });
    return confirmed ? value : null;
  };
}
