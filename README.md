# 체스삼총사

서아(`isunyou7`) · 건우(`isunyou9`) · 성호(`bsh1668`)의 체스닷컴 경기에서 뽑은 퍼즐을
체스판에서 직접 두어 풀고 바로 채점받는 앱입니다. 아이폰 홈 화면에 추가해 앱처럼 쓸 수 있습니다.

- 주소: https://sunghobaek81-spec.github.io/chess-trio/
- 아이폰 Safari에서 열고 **공유 → 홈 화면에 추가**

## 데이터 갱신

헤더의 🔄 버튼을 누르면 브라우저 안에서 다음이 일어납니다.

1. 체스닷컴 공개 API에서 세 아이디의 이번 달 경기를 받아 옵니다.
2. 이미 들어 있는 경기와 견주어 새로 끝난 표준 체스 경기만 골라냅니다.
3. 새 경기의 수순을 Stockfish(단일 스레드, `assets/stockfish.js`)로 분석해
   그 선수의 실수·블런더, 또는 잘 둔 장면 1~3개를 퍼즐로 만듭니다.
4. 새 경기를 맨 앞에 넣고 선수별 최근 20경기로 자른 뒤 `localStorage`에 저장합니다.
   푼 문제 기록은 따로 저장되어 그대로 남습니다.

엔진과 체스 규칙 라이브러리는 저장소 안에 들어 있어(`assets/`) 외부 네트워크에 기대지 않습니다.
그래서 GitHub Pages에서 SharedArrayBuffer나 COOP/COEP 헤더 없이도 그대로 돌아갑니다.

## 파일

| 경로 | 설명 |
| --- | --- |
| `index.html` | 앱 전체(화면·퍼즐 데이터 60경기 127문제·풀이 기록) |
| `assets/refresh.js` | 데이터 갱신 모듈(체스닷컴 API + 엔진 분석 + 퍼즐 문장) |
| `assets/stockfish.js` | Stockfish 10 단일 스레드 asm.js 빌드 |
| `assets/chess.min.js` | chess.js 0.10.3 |
| `assets/apple-touch-icon.png` 등 | 홈 화면 아이콘 |

## 다시 만들기

`index.html`은 `work/chess-trio/index.html`(피클 미니앱)에서 `tools/build.py`로 만듭니다.
퍼즐 원본을 고칠 때는 미니앱을 고친 뒤 빌드 스크립트를 다시 돌려 이 저장소에 커밋합니다.

검색 노출은 `robots.txt`와 `noindex` 메타 태그로 막아 두었습니다.
