import {lessonCSS,renderLesson} from './campus-lesson.mjs';
import {mount} from './campus-ui.mjs';

const theme = `
:root{--ink:#192d47;--muted:#556981;--line:#dbe2ea;--accent:#1559a0;--tint:#e9f3ff;--bg:#f5f7fa;color:var(--ink);font:14px/1.55 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);word-break:keep-all;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
body[data-mode=teacher]{--accent:#ad440b;--tint:#fff1e7}
[hidden]{display:none!important}
a{color:var(--accent);text-decoration:none;font-weight:650}
a:hover{text-decoration:underline}
:focus-visible{outline:3px solid #3282d0;outline-offset:2px}
button,input,select,textarea,.btn{font:inherit;color:var(--ink);background:white;border-radius:7px;border:1px solid #c6d0da;min-height:38px;max-width:100%;padding:7px 12px}
button,.btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;font-weight:600;cursor:pointer;transition:background-color .14s,transform .14s}
button:hover,.btn:hover{border-color:var(--accent);background:var(--tint);color:var(--accent);text-decoration:none}
button:active,.btn:active{transform:translateY(1px)}
button:disabled{opacity:.68;cursor:wait}
button.primary{color:white;background:var(--accent);border-color:var(--accent)}
.primary:hover{filter:brightness(.91)}.quiet{background:transparent;color:var(--muted);border-color:transparent}
.mast,.brand,.identity,.heading,.row,.axis,figcaption,.acting{display:flex;align-items:center;gap:10px}
.mast,.heading,.axis,figcaption{justify-content:space-between}.row,.heading,.acting{flex-wrap:wrap}
.mast{background:white;border-bottom:1px solid var(--line);padding:11px 26px;min-height:63px}
.brand{font-size:19px;letter-spacing:-.7px;font-weight:800}.brand img{width:31px;height:31px;object-fit:contain}.brand span{font-size:15px;color:var(--accent);border-left:1px solid var(--line);padding-left:12px}
.layout{display:grid;grid-template-columns:194px minmax(0,1fr);min-height:calc(100dvh - 107px)}
.side{padding:24px 11px;background:white;border-right:1px solid var(--line)}
.side a{display:flex;align-items:center;gap:12px;color:#41536c;padding:12px 14px;border-radius:7px;margin-bottom:5px}
.side a span{display:inline-grid;place-items:center;width:21px;font-size:19px;line-height:1}
.side a:hover,.side a.chosen{background:var(--tint);color:var(--accent);text-decoration:none}.side a.chosen{font-weight:800}
.side a.return{color:#1559a0}.identity select{font-weight:650}.identity b{font-weight:650}
main{max-width:1360px;width:100%;margin:0 auto;padding:28px clamp(20px,3.2vw,50px) 48px;min-width:0}
main>*:not(.foot){animation:reveal .17s ease-out}
@keyframes reveal{from{opacity:.5;transform:translateY(3px)}to{opacity:1;transform:translateY(0)}}
h1,h2,h3,p,figure{margin:0}h1,h2,h3{letter-spacing:-.035em;line-height:1.35}
h1{font-size:25px}h2{font-size:18px}h3{font-size:16px}main>h2{margin:22px 0 12px}
small,.muted,.help,.axis{color:var(--muted)}
h2 small{font-weight:500;margin-left:6px;font-size:14px}
.heading{margin:24px 0 13px}.heading:has(h1),dialog .heading{margin:0 0 18px}
.back{display:inline-block;margin:0 0 15px;color:var(--muted)}
.panel,.grid,.empty,.entry{border:1px solid var(--line);border-radius:11px;background:white}
.empty{padding:36px 14px;text-align:center;color:var(--muted)}
.grid{width:100%;border-spacing:0;overflow:hidden;text-align:left}
.grid th{background:#f8fafc;color:#506078;font-size:13px;white-space:nowrap;font-weight:650}
.grid td,.grid th{padding:12px clamp(9px,1.2vw,21px)}
.grid td{border-top:1px solid #e6ecf2}
.grid tbody tr:hover{background:#fbfcff}
.grid td:first-child .text{font-size:15px}
.grid.logs td{max-width:400px}
.grid td:last-child{white-space:nowrap}
.grid.logs td:last-child{white-space:normal}
.grid button,.grid .btn{min-height:34px;padding:5px 10px;font-size:13px}
.trend{display:grid;grid-template-columns:minmax(270px, .85fr) 1.2fr;align-items:center;padding:24px 32px;gap:34px}
.total{display:flex;gap:4px;align-items:baseline;font-size:39px;font-weight:770;letter-spacing:-1px;line-height:1.5}
.total small{font-size:18px;color:var(--ink)}.total strong{margin-left:9px;font-size:16px;letter-spacing:0}
.numbers{display:flex;gap:clamp(22px,3.1vw,54px);margin-top:12px;color:var(--muted);font-size:13px}
.numbers b{display:block;color:var(--ink);font-size:18px}
.rise{color:#087458}.fall{color:#b34117}
figure{min-width:0;border-left:1px solid var(--line);padding-left:32px}
figcaption{font-weight:700}figcaption span,.axis{font-size:12px;font-weight:500;color:var(--muted)}
figure svg{display:block;width:100%;max-height:124px;margin:4px auto}
.ratio{display:inline-grid;align-items:center;grid-template-columns:80px 42px;gap:0 8px;text-align:right}
.ratio small{font-size:12px;text-align:left}.ratio b{grid-row:1/3;grid-column:2}
progress{width:100%;height:7px;accent-color:var(--accent);border:0;background:#e7edf4;border-radius:5px;overflow:hidden}
progress::-webkit-progress-bar{background:#e7edf4}progress::-webkit-progress-value{background:var(--accent);border-radius:5px}
.help{font-size:13px;margin-top:12px;line-height:1.7}.foot{margin-top:34px;padding:15px 0;border-top:1px solid var(--line)}
.acting,.example{background:#e7f0fe;color:#194777;border-radius:8px;padding:13px 16px;margin:0 0 21px}
.example{background:var(--tint);color:var(--ink);margin:15px 0}.example a{margin-left:10px}
.filters,.tabs{margin-bottom:14px}.tabs{display:flex;gap:18px;border-bottom:1px solid var(--line)}
.tabs a{padding:12px 5px;color:var(--muted)}.tabs a.chosen{color:var(--accent);box-shadow:inset 0 -3px var(--accent)}
.entry{width:min(440px,calc(100% - 32px));margin:9vh auto;padding:34px;box-shadow:0 12px 35px #19314a0a}
.entry .brand{margin-bottom:28px}.entry p{color:var(--muted);margin:12px 0 20px}.entry .help{margin:18px 0 0}
dialog{padding:24px;border:0;border-radius:14px;color:var(--ink);max-height:88dvh;width:min(440px,calc(100% - 28px))}
dialog::backdrop{background:#14283e62;backdrop-filter:blur(2px)}
#edit,#login,#edit>label,#login>label{display:grid;gap:14px;min-width:0}
#edit>label,#login>label{font-weight:650;gap:5px}#edit>label>*,#login>label>*{font-weight:400;width:100%}
#edit .heading{margin-bottom:2px}
#members{max-height:32vh;overflow:auto}#members label{display:flex;gap:8px;align-items:center;min-height:42px;border-bottom:1px solid var(--line)}
#members input{width:17px;min-height:17px}
#toast,#error,#formError{padding:12px 18px;border-radius:9px}#toast,#error{position:fixed;left:50%;transform:translateX(-50%);max-width:94vw;width:max-content;z-index:10000;box-shadow:0 4px 16px #1329431c}
#error,#formError{background:#fff0ec;color:#9c3217;border:1px solid #f5b7a7}#toast{bottom:24px;background:#163757;color:white}#error{top:57px}
@media(max-width:1160px){.layout{grid-template-columns:166px minmax(0,1fr)}.grid td,.grid th{padding:11px 8px}.ratio{grid-template-columns:62px 38px}.trend{padding:18px 24px}}
@media(max-width:970px){
.layout{display:block}.side{display:flex;gap:5px;padding:6px clamp(8px,2vw,18px);overflow:auto;border-bottom:1px solid var(--line);border-right:0}.side a{flex-shrink:0;margin:0;padding:10px 12px}
main{padding:20px}.mast{padding:10px 17px}.trend{gap:18px}figure{padding-left:18px}
}
@media(max-width:810px){
.grid,.grid tbody,.grid tr{display:block}.grid thead{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
.grid tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding:12px 15px;gap:6px 12px}
.grid tr+tr{border-top:1px solid var(--line)}.grid td,.grid.logs td{display:flex;align-items:center;justify-content:space-between;border:0;padding:2px 0;gap:5px;max-width:none;white-space:normal}
.grid td:not(:first-child)::before{content:attr(data-label);color:var(--muted);font-size:12px;flex-shrink:0}
.grid td:first-child,.grid td:last-child,.grid td:has(progress),.logs td{grid-column:1/-1}
.grid td:first-child{font-weight:700}.grid td:last-child{white-space:normal}.grid td:last-child:has(.btn,button){justify-content:flex-end}.grid td:last-child:has(.btn,button)::before{margin-right:auto}
.grid td:has(progress){grid-column:1/-1}.grid .ratio{grid-template-columns:68px 82px 40px;align-items:center;text-align:right}
.ratio b{grid-column:3;grid-row:1}.ratio small{text-align:right}
.entry{padding:24px}.mast{flex-wrap:wrap;gap:5px}.side a span{display:none}.side{flex-wrap:wrap}.side a{padding:9px 10px;font-size:13px}
.identity{font-size:13px;flex-wrap:wrap}.identity select{max-width:67vw}.identity .quiet{padding:5px}
.trend{display:block;padding:18px 20px}.total{font-size:34px}.numbers{justify-content:space-between;margin-top:6px}figure{margin-top:15px;border:0;padding:12px 0 0;border-top:1px solid var(--line)}
main{padding:18px 14px}h1{font-size:21px}h2{font-size:17px}
.heading:has(h1){margin-bottom:14px}.heading input{width:142px;padding:6px 8px}.brand{font-size:17px}.brand img{width:27px;height:27px}
button,.btn,.grid button,.grid .btn{min-height:40px}.identity{width:100%;justify-content:space-between}.side a{min-height:40px}
}

.side svg{width:19px;height:19px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.grid td:has(progress) small{white-space:nowrap}
#month{font-weight:600;max-width:147px}
#root[aria-busy=true]{cursor:progress}
#root .lesson-submit{padding-inline:12px;border:1px solid var(--line);border-radius:9px}
.filters input{flex:0 1 244px}
.grid td:first-child{max-width:25em}
@media(max-width:810px){
.side{padding:6px;gap:1px;justify-content:space-around}
.side a{font-size:12.5px;padding-inline:5px;letter-spacing:-.3px}
.grid td[data-label="강의 · 차시"],.grid td[data-label="소속 반"],.grid td[data-label="주소"]{grid-column:1/-1;flex-wrap:wrap;justify-content:flex-start;gap:12px}
.grid td[data-label="강의 · 차시"]::before{display:none}
.grid td[data-label="강의 · 차시"]{padding:6px 0;color:var(--muted)}
.grid td:first-child{max-width:none}
.grid td:not(:first-child)::before{font-size:12px}
.grid td:first-child:has(.text){font-size:16px}
#month{font-size:13px;min-height:40px}
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
export const script='('+mount.toString()+')('+renderLesson.toString()+');';
export const css=theme+lessonCSS;
export const page=admin=>'<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/campus/styles.css"><title>다원수학 · '+(admin?'수퍼바이저':'선생님')+'</title><script src="/campus/app.js" defer></script></head><body data-mode="'+(admin?'admin':'teacher')+'"><div id="error" hidden role="alert" tabindex="-1"></div><div id="toast" role="status" hidden></div><div id="account" hidden></div><div id="root" aria-live="polite">학원을 불러오는 중입니다.</div><dialog aria-labelledby="caption" id="popup"></dialog></body></html>';
