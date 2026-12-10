import type { ComponentProps } from "react";
import FirstLoginGuideModal from "./FirstLoginGuideModal";
import ForcePasswordChangeModal from "./ForcePasswordChangeModal";

type Prompt = { password: ComponentProps<typeof ForcePasswordChangeModal> }
  | { guide: ComponentProps<typeof FirstLoginGuideModal> };

// Both first-login steps load together so dismissing one reveals the next in the same render.
export default function AccountOnboardingPrompt(props: Prompt) {
  return "password" in props
    ? <ForcePasswordChangeModal {...props.password} />
    : <FirstLoginGuideModal {...props.guide} />;
}
