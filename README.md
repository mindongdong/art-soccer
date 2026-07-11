# Time Tower — StatsBomb 360 3D Data Art

2022 월드컵 결승(아르헨티나 3-3 프랑스, 승부차기 4-2)의 StatsBomb 360 데이터를
시간을 Z축으로 쌓아 올린 수직 타워 조각으로 렌더링하는 웹 데이터 아트.

- 피치(120×80)가 바닥, 경기 시간이 위로 상승, 승부차기가 정점
- 선수 freeze-frame 점군 성운(두 팀 색 분리) + 볼 궤적 입자 스트림(척추)
- 설계와 작업 단계는 [PLAN.md](PLAN.md) 참고

## 실행

```bash
# 1) 전처리 (산출물은 web/public/data/ 에 커밋되어 있어 생략 가능)
cd preprocess
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python build.py 3869685   # 다운로드(캐시) → 바이너리 + meta.json
.venv/bin/python verify.py          # 완료 기준 검증 + 산점도 PNG

# 2) 웹
cd web
npm install
npm run dev      # 개발 서버
npm run build    # 정적 빌드 → dist/
```

### 디버그 URL 파라미터

- `?t=<초>` — 성장 애니메이션 생략, 해당 시점 컷어웨이로 고정
- `?q=lq|hq` — 품질 티어 강제

## 데이터 출처

Data © [StatsBomb](https://statsbomb.com/) — [Open Data](https://github.com/statsbomb/open-data).
비상업적 이용, 출처 표기 필수.
