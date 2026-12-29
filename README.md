# 무료 AI 모델 탐색기

Hugging Face에서 **신규·트렌딩·인기 무료 모델**을 하루 한 번 모아서, 나만의 사이트에서 검색하고 바로 다운로드할 수 있게 해 주는 프로젝트입니다.

## 할 수 있는 것
- 이름·제작자·태그 검색 (예: `qwen`, `whisper`, `ko`)
- 작업 종류, 라이선스(상업적 이용 가능 / 무료·조건부 / 비상업적), 라이브러리, 모델 크기로 필터
- "승인 없이 바로 다운로드" 모델만 보기, 최근 7일 신규, GGUF(로컬 실행용), ★ 즐겨찾기
- 모델을 누르면 파일 목록과 용량, 파일별 직접 다운로드 링크, `hf download` / `ollama run` 명령 복사
- 검색 조건이 주소(#…)에 남아 즐겨찾기로 저장 가능

수집 범위: 정렬 기준(트렌딩·다운로드·좋아요·신규)별 상위 1,000개씩, 중복 제거 후 보통 3,000개 안팎. 비공개·비활성 모델은 제외합니다.
라이선스 분류는 태그 기준 참고용이니 실제 사용 전에 모델 카드를 꼭 확인하세요.

## 1) 내 PC(Windows)에서 바로 쓰기
필요한 것: Python 3.9 이상 (https://www.python.org 에서 설치, 설치 시 "Add python.exe to PATH" 체크). 추가 패키지는 필요 없습니다.

1. `start_site.bat` 더블클릭 → 오늘 데이터가 없으면 1~3분 수집 후 브라우저에서 사이트가 열립니다 (http://127.0.0.1:8765). 창을 닫으면 사이트도 꺼집니다.
2. 매일 자동 수집: `register_daily_task.bat` 더블클릭 → 매일 오전 7시에 수집합니다 (PC가 켜져 있을 때). 해제는 `unregister_daily_task.bat`.

명령어로 실행:
```
python run_local.py            # 필요 시 수집 + 사이트 열기
python run_local.py --collect  # 강제로 새로 수집
python collector/collect.py --per-sort 300   # 빠르게 적게 수집
```

## 2) GitHub에서 자동 운영 (PC가 꺼져 있어도 매일 갱신)
1. 이 폴더 전체를 새 GitHub 저장소에 올립니다. (무료 계정의 GitHub Pages는 **공개 저장소**에서만 됩니다)
2. 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 바꿉니다.
3. **Actions** 탭 → "매일 모델 수집 및 사이트 배포" → **Run workflow** 로 첫 수집을 실행합니다.
4. 완료되면 `https://<내아이디>.github.io/<저장소이름>/` 에서 사이트가 열립니다. 이후 매일 한국시간 오전 6시에 자동 갱신됩니다.

선택: Hugging Face 토큰(읽기 권한)을 저장소 **Settings → Secrets and variables → Actions** 에 `HF_TOKEN` 이름으로 넣으면 요청 한도가 넉넉해집니다.

## 깃허브 AI 프로젝트 (`/github/`)
깃허브에 공개된 무료 AI 프로젝트를 같은 작업에서 매일 모아 `https://<내아이디>.github.io/<저장소이름>/github/` 에 보여 줍니다.
- 분야·설치 방법·라이선스로 고르고, 설치 명령을 복사하거나 데모·Colab·Codespaces 로 바로 써보기
- 써볼 것 / 사용 중 / 제외와 메모로 관리 (브라우저에 저장, 백업 복사 가능)
- 모든 프로젝트에 쉬운 한국어 설명과 "이럴 때" 예시 한 줄. 매일 새 프로젝트 것만 공개 AI 모델(Gemma 4 E4B, llama.cpp)로 깃허브 Actions 안에서 무료로 만듦
- 라이선스가 없는 저장소는 제외. 자체 조건이거나 비상업용이면 기본 화면에서 숨김
- 라이선스·API 키·설치 명령은 자동 분류한 참고 정보이니 설치 전에 저장소를 확인하세요.

## 구성
```
collector/collect.py          수집기 (파이썬 표준 라이브러리만 사용)
site/                         정적 사이트 (index.html, app.js, style.css)
collector_github/             깃허브 프로젝트 수집·분류·한국어 설명 생성
site/github/                  깃허브 프로젝트 사이트와 데이터
site/data/                    수집 결과: models.json, first_seen.json, history/날짜.json (최근 90일 신규 기록)
run_local.py                  PC 실행용 (수집 + 로컬 서버)
*.bat                         Windows 실행 / 매일 예약 등록·해제
.github/workflows/daily.yml   GitHub 매일 수집·배포
```
