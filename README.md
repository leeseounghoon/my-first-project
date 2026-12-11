# my-first-project

첫 번째 프로젝트입니다.

## 시작하기

```bash
git clone https://github.com/leeseounghoon/my-first-project.git
cd my-first-project
```

## 사용법

파주 운정 아파트 실거래가(국토부)를 지도와 표로 보는 정적 페이지입니다.

- 화면: `index.html` (로컬에서는 `python3 -m http.server`로 열기)
- 데이터 갱신: `.env`에 `DATA_GO_KR_KEY`, `KAKAO_REST_KEY`를 넣고 `node --env-file=.env fetch.mjs`
- 배포: GitHub Pages. `.github/workflows/update.yml`이 매일 데이터를 갱신합니다 (Secrets 필요).

## 라이선스

미정
