import { useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { CalendarDays, Check, Copy, MessageSquareText, Smartphone } from "lucide-react";
import useAuth from "@/auth/hooks/useAuth";
import { useProgram, type Program } from "@/shared/program";
import { defaultStudentHome, homeAttributes, studentHomeOptions, type StudentHome } from "@/shared/program/studentHome";
import home from "@/shared/program/studentHome.module.css";
import { currentApiTenantCode, getLoginPathForTenantId, getTenantIdFromCode } from "@/shared/tenant";
import { Button } from "@/shared/ui/ds";
import { ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds/iconSize";
import { fetchStudentHome, saveStudentHome, type HomeSnapshot } from "../api/studentHome.api";
import { adminSettingsQueryKeys } from "../queryKeys";
import s from "./StudentHomeSettings.module.css";

const fields: Record<keyof StudentHome, string> = {
  accent: "강조색", font_family: "글꼴", text_size: "글자 크기", shortcuts: "바로가기 배치",
};

function Preview({ title, settings }: { title: string; settings: StudentHome }) {
  return (
    <figure className={s.preview} aria-label="학생 홈 미리보기">
      <div className={`${s.screen} ${home.home}`} {...homeAttributes(settings)}>
        <div className={s.school}><Smartphone size={ICON.md} aria-hidden /><strong>{title}</strong></div>
        <h3>오늘</h3>
        <div className={s.lesson}>
          <strong>수학 심화 수업</strong>
          <span>오후 4시 · 2강의실</span>
        </div>
        <div className={`${s.links} ${home.shortcutGroup}`}>
          <div><CalendarDays size={ICON.lg} aria-hidden />일정</div>
          <div><MessageSquareText size={ICON.lg} aria-hidden />질의응답</div>
        </div>
        <div className={s.exampleAction}>과제 확인</div>
      </div>
      <figcaption>학생 홈 예시입니다. 기기 글꼴과 수강 상태에 따라 다르게 보일 수 있습니다.</figcaption>
    </figure>
  );
}

function InstallInstructions({ program }: { program: Program }) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "done" | "manual">("idle");
  const text = useRef<HTMLTextAreaElement>(null);
  const id = getTenantIdFromCode(program.tenantCode);
  const url = new URL(id ? getLoginPathForTenantId(id) : "/login", window.location.origin);
  const guide = [
    `${program.display_name} 홈 화면 설치 안내`,
    `${url.href} 에서 학생 또는 보호자 계정으로 로그인하고 홈을 열어 주세요.`,
    "아이폰·아이패드는 Safari에서 공유 → 홈 화면에 추가 → 추가를 누르세요.",
    "안드로이드는 Chrome 오른쪽 위 메뉴 → 홈 화면에 추가 또는 앱 설치를 선택하세요.",
  ].join("\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(guide);
      setCopyStatus("done");
    } catch {
      setCopyStatus("manual");
      text.current?.focus();
      text.current?.select();
    }
  }

  return (
    <details className={s.instructions}>
      <summary>홈 화면 설치 안내 공유</summary>
      <textarea aria-label="보낼 설치 안내" ref={text} readOnly value={guide} rows={5} onFocus={event => event.target.select()} />
      <div className={s.actions}>
        <Button onClick={() => void copy()} leftIcon={<Copy size={ICON_FOR_BUTTON.md} aria-hidden />}>설치 안내 복사</Button>
        <span role="status">
          {copyStatus === "done" ? "복사했습니다. 원하는 곳에 붙여넣으세요."
            : copyStatus === "manual" ? "위 안내문을 선택해 직접 복사해 주세요." : "복사하기 전에 학원 주소를 확인하세요."}
        </span>
      </div>
    </details>
  );
}

function Editor({ program, userId }: { program: Program; userId: number }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<HomeSnapshot | null>(null);
  const [message, setMessage] = useState("");
  const client = useQueryClient();
  const queryKey = adminSettingsQueryKeys.studentHome(program.tenantCode, userId);
  const query = useQuery({
    queryKey, queryFn: fetchStudentHome, enabled: open, refetchOnWindowFocus: false, retry: false,
  });
  const save = useMutation({
    mutationFn: saveStudentHome,
    retry: false,
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      setDraft(null);
      setMessage("저장했습니다. 학생과 보호자가 앱을 다시 열면 적용됩니다.");
    },
  });
  const current = draft ?? query.data;
  const conflict = isAxiosError(save.error) && save.error.response?.status === 409;
  const busy = save.isPending || query.isFetching;

  function change(next: StudentHome) {
    if (!current || busy) return;
    setDraft({ version: current.version, settings: next });
    if (!conflict) save.reset();
    setMessage("미리보기입니다. 저장하면 학원 전체에 적용됩니다.");
  }

  async function reload() {
    const result = await query.refetch();
    if (!result.isSuccess) return;
    setDraft(null);
    save.reset();
    setMessage("최신 설정을 불러왔습니다.");
  }

  return (
    <section className={s.section} aria-labelledby={id}>
      <div className={s.header}>
        <div>
          <h2 id={id}>학생 홈</h2>
          <p>우리 학원의 학생과 보호자가 보는 홈을 함께 바꿉니다.</p>
        </div>
        <Button aria-expanded={open} aria-controls={id + "-editor"} onClick={() => setOpen(!open)}>
          {open ? "학생 홈 접기" : draft ? "이어서 꾸미기" : "학생 홈 꾸미기"}
        </Button>
      </div>
      <div id={id + "-editor"} hidden={!open}>
        {query.isPending && <p role="status">학원 설정을 불러오는 중입니다.</p>}
        {query.isError && (
          <div className={s.actions} role="alert">
            <p>설정을 불러오지 못했습니다. 연결과 교직원 권한을 확인해 주세요.</p>
            <Button onClick={() => void query.refetch()} loading={query.isFetching}>다시 불러오기</Button>
          </div>
        )}
        {current && (
          <div className={s.editor}>
            <div className={s.controls}>
              {(Object.keys(fields) as (keyof StudentHome)[]).map(key => (
                <fieldset key={key} disabled={busy}>
                  <legend>{fields[key]}</legend>
                  <div className={s.choices}>
                    {Object.entries(studentHomeOptions[key]).map(([value, label]) => {
                      const selected = current.settings[key] === value;
                      return (
                        <label key={value} className={s.option}>
                          <input type="radio" name={id + key} value={value} checked={selected}
                            onChange={() => change({ ...current.settings, [key]: value })} />
                          {key === "accent" && <i className={`${home.home} ${s.swatch}`} data-home-accent={value} />}
                          <span>{label}</span>
                          {selected && <Check size={ICON.sm} aria-hidden />}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
              <p>일정과 다시 시도, 역할별 메뉴는 그대로 유지됩니다. 글꼴은 기기에 설치된 글꼴을 사용합니다.</p>
            </div>
            <Preview title={program.display_name} settings={current.settings} />
            <div className={s.footer}>
              <div className={s.actions}>
                <Button intent="primary" loading={save.isPending} disabled={busy || !draft || conflict || query.isError}
                  onClick={() => { if (draft) save.mutate(draft); }}>학생 홈 저장</Button>
                <Button disabled={busy} onClick={() => change(defaultStudentHome)}>기본값 미리보기</Button>
                {draft && (
                  <Button intent="ghost" disabled={busy} onClick={() => void reload()}>
                    {conflict ? "초안 버리고 최신 설정 보기" : "변경 취소"}
                  </Button>
                )}
              </div>
              {save.isError ? (
                <p role="alert">{conflict
                  ? "다른 교직원이 설정을 변경했습니다. 선택한 내용을 확인한 뒤 최신 설정을 불러오세요."
                  : "저장을 확인하지 못했습니다. 선택한 내용은 유지됩니다. 연결과 권한을 확인한 뒤 다시 저장하세요."}</p>
              ) : <p role="status">{message || "항목을 선택하거나 기본값을 미리 본 뒤 저장하세요."}</p>}
            </div>
          </div>
        )}
        <InstallInstructions program={program} />
      </div>
    </section>
  );
}

export default function StudentHomeSettings() {
  const { program } = useProgram();
  const { user } = useAuth();
  if (!program || !user || currentApiTenantCode() !== program.tenantCode ||
      !["owner", "admin", "teacher", "staff"].includes(user.tenantRole ?? "")) return null;
  return <Editor key={`${program.tenantCode}-${user.id}`} program={program} userId={user.id} />;
}
