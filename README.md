# Time Tower — StatsBomb 360 3D Data Art

2022 월드컵 경기들의 StatsBomb 360 데이터를 시간을 Z축으로 쌓아 올린
수직 타워 조각으로 렌더링하는 웹 데이터 아트. 경기마다 하나의 조각.

- 피치(120×80)가 바닥, 경기 시간이 위로 상승 — 타워 높이는 경기 길이에 비례
  (연장·승부차기 경기가 더 높이 솟음)
- 선수 freeze-frame 점군 성운(두 팀 색 분리) + 볼 궤적 입자 스트림(척추)
- 골마다 득점 팀 색의 영구 링(나이테), 템포에 따라 단면 굵기 변조,
  영토 우세에 따라 성운 색 가중
- 랜딩은 썸네일 갤러리, 경기 선택 시 ~2분 타임워프 재생
- 설계와 작업 단계는 [PLAN.md](PLAN.md) 참고 (§9 = 경기별 개성 & 갤러리)

## 실행

```bash
# 1) 전처리 (산출물은 web/public/data/<match_id>/ 에 커밋되어 있어 생략 가능)
cd preprocess
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python build.py 3869685        # 한 경기: 바이너리 + meta.json + 인덱스 갱신
.venv/bin/python verify.py --data ../web/public/data/3869685   # 완료 기준 검증

# 2) 웹
cd web
npm install
npm run dev      # 개발 서버
npm run build    # 정적 빌드 → dist/

# 3) 갤러리 썸네일 재생성 (셰이더/튜닝 변경 후, dev 서버 5199 포트 필요)
npm run dev -- --port 5199   # 별도 터미널
npm run thumbnails
```

## URL 파라미터

- `?m=<match_id>` — 경기 선택 (없으면 갤러리 랜딩)
- `?t=<초>` — 완성 조각을 해당 시점 컷어웨이로 고정 (디버그)
- `?pt=<실초>` / `?pt=g<n>` — 재생 일시정지 상태 렌더 (디버그)
- `?shot=1` — 썸네일 모드: 완성 조각, 고정 카메라, UI 숨김
- `?q=lq|hq` — 품질 티어 강제

## 데이터 출처

Data © [StatsBomb](https://statsbomb.com/) — [Open Data](https://github.com/statsbomb/open-data).
비상업적 이용, 출처 표기 필수.
