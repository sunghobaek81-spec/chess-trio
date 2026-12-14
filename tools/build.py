#!/usr/bin/env python3
# 체스삼총사 배포본 빌더 — work/chess-trio/index.html(미니앱)에
# 홈 화면 앱 설정 + 데이터 갱신 버튼/모듈 연결을 더해 work/chess-trio-gh/index.html 생성
import io, os, re, sys

SRC = "work/chess-trio/index.html"
OUT = "work/chess-trio-gh/index.html"

s = io.open(SRC, encoding="utf-8").read()
orig_len = len(s)

def sub1(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        sys.exit("FAIL %s: found %d occurrences" % (label, n))
    s = s.replace(old, new, 1)

# 1) head: 홈 화면 앱 메타
sub1(
    "<title>체스삼총사</title>",
    """<title>체스삼총사</title>
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="apple-mobile-web-app-title" content="체스삼총사">
<meta name="theme-color" content="#312e2b">
<meta name="robots" content="noindex, nofollow">
<link rel="apple-touch-icon" sizes="180x180" href="assets/apple-touch-icon.png?v=2">
<link rel="icon" type="image/png" sizes="32x32" href="assets/icon-32.png?v=2">
<link rel="icon" type="image/png" sizes="192x192" href="assets/icon-192.png?v=2">
<link rel="manifest" href="manifest.webmanifest?v=2">""",
    "head meta",
)

# 2) 외부 폰트 제거 (홈 화면 앱이 오프라인에서도 그대로 뜨도록)
sub1(
    """<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;700;800&display=swap" rel="stylesheet">
""",
    "",
    "google fonts link",
)
sub1(
    'font:15px/1.5 "Noto Sans KR",system-ui,sans-serif',
    'font:15px/1.5 -apple-system,"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif',
    "body font",
)
sub1(
    'font:800 max(10px,2.3cqw)/1 "Noto Sans KR",sans-serif',
    'font:800 max(10px,2.3cqw)/1 -apple-system,"Apple SD Gothic Neo",system-ui,sans-serif',
    "coord font",
)

# 3) 헤더: 버전 배지 + 갱신 버튼
#    데이터 버전은 원본(index.html)의 배지 표기와 같은 값을 쓴다. 데이터 갱신 때 여기 VER만 고치면 된다.
_mv = re.search(r"</svg>(v[\d.]+)</small>", s)
if not _mv:
    sys.exit("FAIL version badge")
VER = _mv.group(1)
sub1(">" + VER + "</small>", '>' + VER + '</small><button class="ctb" id="ctBtn" type="button" '
      'aria-label="최신 버전과 새 경기·기록을 새로 불러오기" title="새로 불러오기">'
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" '
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1"/>'
      '<path d="M20.5 3.5v4.6h-4.6"/></svg></button>', "header button")
s, _n = re.subn(r"<h2>체스삼총사 v[\d.]+ · 선생님 화면</h2>",
                "<h2>체스삼총사 " + VER + " · 선생님 화면</h2>", s)
if _n != 1:
    sys.exit("FAIL teacher title")

# 4) 상태 줄 (헤더 바로 아래)
sub1(
    """  <button id="tB" type="button" class="tbtn" hidden>선생님</button>
</div>""",
    """  <button id="tB" type="button" class="tbtn" hidden>선생님</button>
</div>
<div id="ctSt" hidden aria-live="polite"></div>""",
    "status bar",
)

# 5) 갱신 버튼 CSS
sub1(
    '<canvas id="fx" aria-hidden="true"></canvas>',
    """<style>
/* 데이터 갱신 */
.ctb{width:26px;height:26px;min-height:26px;padding:0;border-radius:7px;background:#2f6aa3;color:#fff;font-size:13px;line-height:1;display:inline-grid;place-items:center;box-shadow:0 2px 0 #1d456e;margin-left:2px;flex:none}
.ctb:disabled{opacity:.65}
.ctb svg{display:block;pointer-events:none}
.ctb.spin{animation:ctspin .9s linear infinite}
@keyframes ctspin{to{transform:rotate(360deg)}}
#ctSt{margin:0;padding:3px 10px;font-size:12px;font-weight:800;color:#fff;text-align:center;background:#2f6aa3;border-bottom:1px solid #1a1917}
#ctSt.ok{background:#45753c}
#ctSt[hidden]{display:none}
@media(max-width:400px){.ctb{width:24px;height:24px;min-height:24px;font-size:12px}}
</style>
<canvas id="fx" aria-hidden="true"></canvas>""",
    "css",
)

# 6) 앱 쪽 연결 지점 (같은 블록 범위 안에서 DATA/GAMES/렌더러를 넘겨 준다)
sub1(
    """}catch(e){}})();
}
</script>""",
    """}catch(e){}})();

/* ---- 독립 웹앱(assets/refresh.js)에서 쓰는 연결 지점 ---- */
window.CTApp={
  data:DATA,
  get own(){return OWN},
  get games(){return GAMES},
  get site(){return SITE},
  rerender(){SITE="cc";try{localStorage.setItem("cpz-site","cc")}catch(e){};GAMES=DATA[OWN].slice(0,20);gi=0;loadST();useGame(0);load(0,false);siteDraw();showWho()},
  select(k){if(!DATA[k])return;SITE="cc";try{localStorage.setItem("cpz-site","cc")}catch(e){};WHO=k;OWN=k;GAMES=DATA[k].slice(0,20);gi=0;loadST();useGame(0);load(0,false);siteDraw();showWho()}
};
}
</script>
<script src="assets/chess.min.js?v=8"></script>
<script src="assets/refresh.js?v=10"></script>
<script>
/* ---- 🔄 버튼 하나: 캐시를 무시한 새로고침 + (체스닷컴 모드면) 새 경기·기록 새로 받기 ---- */
(function(){
  var KEY="ct-fresh-flag";
  function autoRun(){
    var f=null;try{f=sessionStorage.getItem(KEY)}catch(e){}
    if(!f)return;
    try{sessionStorage.removeItem(KEY)}catch(e){}
    if(f==="lc")return;
    setTimeout(function(){try{if(window.CTRefresh&&CTRefresh.run)CTRefresh.run()}catch(e){}},400)
  }
  var btn=document.getElementById("ctBtn");
  if(btn)btn.addEventListener("click",function(e){
    if(btn.disabled)return;
    if(e&&e.stopImmediatePropagation)e.stopImmediatePropagation();
    var lc=false;try{lc=!!(window.CTApp&&CTApp.site==="lc")}catch(err){}
    try{sessionStorage.setItem(KEY,lc?"lc":"cc")}catch(err){}
    try{if(window.CTRefresh&&CTRefresh.status)CTRefresh.status("최신 화면으로 새로 불러오는 중…",true)}catch(err){}
    btn.disabled=true;btn.classList.add("spin");
    var u=location.pathname+"?u="+Date.now();
    setTimeout(function(){try{location.replace(u)}catch(err){location.href=u}},250)
  });
  if(document.readyState==="complete")autoRun();else window.addEventListener("load",autoRun);
})();
</script>""",
    "bridge + scripts",
)

io.open(OUT, "w", encoding="utf-8").write(s)
print("wrote %s: %d bytes (source %d)" % (OUT, len(s), orig_len))
