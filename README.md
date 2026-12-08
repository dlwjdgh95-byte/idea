# idea

생각을 탐색·검증하고 맥락을 쌓아 심화하는 차세대 검색엔진 프로젝트입니다.
설계 문서: [맥락형 검색엔진 프로토타입 설계](https://claude.ai/artifact/C5iRM7y16L1PWJR2wxhEe4)

## idea-council

아이디어를 전개하는 LLM 카운슬입니다. 구조는 Andrej Karpathy의
[llm-council](https://github.com/karpathy/llm-council)(독립 답변 → 익명 상호 순위 → 의장 종합)을 따르고,
LLM 판정자의 알려진 약점을 막는 장치와 사실 검증 게이트를 더했습니다.

| 단계 | 하는 일 | 원본과 다른 점 |
| --- | --- | --- |
| 1. 독립 전개 | 위원 4명이 서로의 답을 보지 않고 답함 | 위원마다 역할(확장자·비판자·실행가·연결자)을 주고, 직전 실행에서 한 칸씩 돌림(기록이 없으면 무작위). 본문 700자 안팎으로 길이를 맞춤 |
| 2. 익명 상호 검토 | 다른 위원의 답을 A, B, C로 가려 비판하고 순위를 매김 | 검토자마다 제시 순서를 섞고, 자기 답은 아예 보여 주지 않음. 정확성·근거·참신성·실행 가능성 점수와 의심 주장을 함께 받음 |
| 2.5. 검증 게이트 | 의심받은 주장과 핵심 주장을 웹 검색으로 검증 | 원본에 없음. 확신도는 모델이 아니라 규칙(`confidence.py`)이 계산 |
| 3. 의장 종합 | 결론, 합의, 쟁점·소수 의견, 검증된 주장, 다음 질문, 연결 후보 | 검증 결과표의 확신도를 그대로 쓰고, 80% 미만은 사실로 쓰지 않음. 의장에게는 역할 이름만 보이고 모델 id는 가림 |

### 확신도 규칙 (`idea_council/confidence.py`)

검증자 모델은 증거만 모읍니다. 출처마다 등급(A/B/C), 운영 주체, 원출처, 1차 자료 여부, 이해관계를 적게 하고,
운영 주체나 원출처가 같은 출처는 하나로 묶어 독립 출처 수를 셉니다.

| 확신도 | 조건 |
| --- | --- |
| 90–99% | 독립 A등급 2개 이상 일치, 또는 1차 자료로 확인(경로 1), 또는 경로 2에 A등급 1개 추가 |
| 80–89% | 독립 출처 3곳 이상 일치, 반대 근거 없음(경로 2, 웹 교차 확인) |
| 60–79% | A등급 1개뿐이거나 독립 출처 2곳만 일치(조건부) |
| 40–59% | 독립성이 확인되지 않은 출처뿐이거나 결론이 혼재(미확정) |
| 40% 미만 | 반대 근거 우세 또는 근거 부족 |

80% 이상이 "검증 통과"입니다. 운영 주체와 원출처를 둘 다 적지 못한 출처(또는 "unknown", "?" 같은 자리표시)는 독립성을 보일 수 없으므로,
독립성이 확인된 출처가 하나도 없을 때만 한 묶음으로 세고(40–59%), 그 밖에는 개수에 더하지 않습니다.
지지와 반대가 동수면 혼재(40–59%), 반대가 더 많을 때만 반박됨(40% 미만)입니다.

웹 검색 도구는 모델에게 요약 조각만 주므로, 코드가 출처를 직접 확인합니다(`verify.py`).

- 페이지를 열어 인용 구절이 실제로 있는지 봅니다. 없거나, 인용이 비었거나, 404 등으로 열리지 않으면 뺍니다.
- 논문 주소(DOI, PubMed id, PMC id)는 OpenAlex에서 철회 여부를 확인하고 철회 논문은 뺍니다. OpenAlex에 없는 DOI(OECD 등)는 페이지를 직접 열어 확인합니다. 인용이 OpenAlex 초록에 있으면 페이지를 열지 않고 확인된 것으로 봅니다(제목만 인용한 것은 인정하지 않습니다).
- 같은 논문(같은 OpenAlex 작업·DOI·arXiv id, 또는 같은 제목)은 여러 사이트에서 찾았어도, arXiv 판과 학술지 판이어도 출처 하나로 셉니다. 원출처에 DOI·arXiv id(번호만 적어도 됨)를 적은 기사도 OpenAlex로 그 논문을 찾아 같은 출처로 셉니다.
- 이해관계 당사자의 1차 자료(공시·보도자료)는 독립 출처로 세지 않습니다. 다른 근거가 그보다 약할 때만 70%(조건부, 발표·공시 사실만 확인)까지 올리고(코드가 "발표했다"와 "사실이다"를 구분할 수 없어 통과시키지는 않음), 더 강한 근거가 있으면 그 판정을 그대로 둡니다. 이때, Notion 근거 요약에 판정 메모를 남깁니다.
- 검증할 주장은 대소문자·띄어쓰기·문장부호만 다르거나, 한 문장이 다른 문장을 거의 그대로(85% 이상) 담고 덧붙인 말에 숫자, 부정어(not, 아니 등), 범위 한정어(in mice, 일부, only 등)가 없을 때만 합칩니다. 이름이나 숫자 하나만 달라도 따로 검증합니다.
- 독립성이 확인된 B등급 출처가 1곳뿐이면 50%(미확정)입니다.
- 경로 2의 "A등급 1개 추가"는 독립 출처 3곳 중 하나가 A이면 충족으로 봅니다(A 1 + B 2 → 92%).
- 같은 매체의 모바일·언어 하위 도메인(m., en., amp. 등)은 한 도메인으로 봅니다.
- PubMed·arXiv·출판사 같은 게재 플랫폼 이름은 운영 주체로 보지 않습니다(묶지도 않고, 독립성 확인으로도 치지 않습니다).
- 봇을 막는 페이지(401/403/429, 5xx, 시간 초과, 200이 아닌 2xx 응답, 보이는 단어 200개 미만의 캡차·쿠키 확인 페이지, iframe 껍데기 페이지, 숫자를 스크립트로 그리는 통계 포털(World Bank, e-나라지표, KOSIS 등)이나 보이는 글이 HTML의 3% 미만인 페이지)와 PDF는 남기되 "unchecked"로 표시합니다. 이런 출처는 지지·반대 각각 몇 개든 하나로만 세고, 인용을 확인한 출처가 하나도 없으면 통과하지 못하고 70%(조건부)에서 멈춥니다.
- 경로 2는 검증자가 반대 근거 검색어와 결과(`counter_search`)를 적었을 때만 통과합니다. 비었거나 "검색 안 함"이면 70%, 검증자가 반박을 찾았다고 표시(`rebuttal_found`)하고 그 반박이 A·B 등급·이해 상충 없는 자료로 실제로 적혀 있으면 경로 2는 50%입니다. 경로 1(A 등급 2곳 또는 1차 자료)은 이 표시로 막지 않고, 남은 반대 근거로 판단합니다.
- stance는 support / contradict만 셉니다. neutral이나 알 수 없는 값은 버리고, refute·반대 같은 표현은 contradict로 읽습니다.
- 내부망·localhost 주소는 열지 않습니다. 리다이렉트마다 다시 확인하고, 호스트가 가리키는 IP가 모두 공인 주소여야 엽니다(확인과 접속 사이의 DNS 재바인딩까지 막지는 못합니다).
- OpenAlex가 응답하지 않으면 철회 여부를 확인하지 못했다고 표시합니다. `OPENALEX_API_KEY`가 있으면 함께 보냅니다.
- 설계 문서의 검증 절차와 달리 코드 버전은 Consensus를 부르지 않습니다. 학술 근거는 웹 검색 + OpenAlex 확인까지만 합니다.
- 남은 한계: 인용 구절이 페이지에 있다는 것은 확인하지만, 그 구절이 주장을 실제로 지지하는지는 검증자 모델의 판단에 기댑니다.
- 유료 기사처럼 200 응답에 본문 일부만 주는 페이지는 인용을 찾지 못하면 지지 출처에서 빠집니다. 반대 출처(A·B 등급)는 읽지 못해도(유료·404·접속 오류) 빼지 않고 "unchecked"로 남겨 반대 쪽에 한 번 셉니다. 반박을 버려 통과 쪽으로 가는 일을 막기 위해서입니다.

### 실행

카운슬은 Claude 안에서 돕니다. 이 프로젝트에서 실제로 쓰는 경로는 Claude 세션 안의 `idea-council` 스킬(Agent 도구로 위원을 띄움)이고, 이 패키지는 같은 절차의 코드 버전입니다. 코드도 기본은 로컬 `claude` CLI(`claude -p`)를 쓰므로 API 키가 필요 없습니다.

```bash
uv venv && uv pip install -e '.[dev]'
idea-council "이 아이디어의 가장 약한 고리는?" --context-file card.md --ideas-file ideas.txt
```

결과는 `runs/`에 markdown, JSON, Notion 행 payload(`*.notion.json`, 아이디어 허브의 주장·근거 DB와 연결 DB 속성 이름)로 저장됩니다.

환경 변수: `COUNCIL_BACKEND`(`claude-code`·`mixed`·`openrouter`, Gemini나 초청 위원 자격이 있으면 `mixed`가 기본), `COUNCIL_MODELS`(쉼표 구분), `CHAIRMAN_MODEL`, `VERIFIER_MODEL`, `COUNCIL_ROLES`, `COUNCIL_ROTATE_ROLES=0`, `COUNCIL_MAX_CLAIMS`, `COUNCIL_SEED`, `CLAUDE_BIN`, `AGY_OAUTH_TOKEN_B64`, `AGY_BIN`, `GEMINI_API_KEY`(또는 `GOOGLE_API_KEY`), `GEMINI_MODELS`(쉼표 구분), `NVIDIA_API_KEY`(또는 `GROQ_API_KEY`), `GUEST_MODELS`(쉼표 구분), `GUEST_BASE_URL`, `GUEST_API_KEY`, `COUNCIL_NO_GUEST=1`.

역할은 `--out` 폴더의 가장 최근 실행 JSON에서 위원별 역할을 읽어 한 칸씩 밉니다(확장자 → 비판자 → 실행가 → 연결자 → 확장자). 네 번 돌면 모든 모델이 모든 역할을 한 번씩 맡습니다. 이전 실행이 없거나 위원 구성이 바뀌면 무작위로 정합니다.

#### Claude 백엔드 (기본)

- 로컬 `claude` CLI의 로그인으로 호출합니다. 경로는 `CLAUDE_BIN`으로 바꿀 수 있습니다.
- 기본 구성은 위원 `opus`·`sonnet`·`haiku`·`fable`(크기가 다른 모델을 한 명씩), 의장 `opus`, 검증자 `sonnet`입니다.
- 이 이름은 Claude Code 별칭이라 각 계열의 최신 모델로 자동 연결됩니다(2026-11-21 확인: `fable`=`claude-fable-5-2`, `opus`=`claude-opus-5-5`, `sonnet`=`claude-sonnet-5-5`, `haiku`=`claude-haiku-5-5`). 크기는 fable > opus > sonnet > haiku 순입니다. 버전을 고정하려면 `COUNCIL_MODELS`에 전체 id를 넣고(위원 전체를 바꾸므로 `mixed`에서는 Gemini·초청 위원 id도 함께), `CHAIRMAN_MODEL`·`VERIFIER_MODEL`도 전체 id로 줍니다.
- 호출마다 단계 프롬프트를 시스템 프롬프트로 쓰고, 도구는 끕니다(검증 단계만 WebSearch·WebFetch). MCP 서버, 설정 파일, 슬래시 명령, 세션 저장도 끄고, 빈 작업 폴더에서 돌려 프로젝트 CLAUDE.md를 읽지 않습니다.
- 한계(이 백엔드만 쓸 때): 위원이 모두 Claude 계열이라 다른 회사 모델을 섞는 다양성이 없습니다. 크기 섞기, 역할 순환, 의장 블라인드, 답 길이 맞춤으로 일부만 보완합니다. 사실 판정은 모델 투표가 아니라 외부 출처 검증으로만 합니다.
- 네트워크: 검증 게이트는 출처 페이지와 OpenAlex를 직접 엽니다. 외부 사이트가 막힌 환경에서는 출처를 열지 못해 주장이 "근거 부족"으로 남습니다(거짓 통과는 없음).

#### Claude + Gemini 백엔드 (`mixed`)

```bash
bash scripts/agy_setup.sh   # AGY_OAUTH_TOKEN_B64가 있으면 agy 설치·로그인 토큰 복원(첫 실행 때 자동으로도 부름)
idea-council "이 아이디어의 가장 약한 고리는?"   # Gemini 자격이 있으면 자동으로 mixed
```

- 위원은 Claude 4명(`opus`·`sonnet`·`haiku`·`fable`)에 Gemini 2명(`GEMINI_MODELS`, 기본 큰 모델 `gemini-4-neon-high`와 작은 모델 `gemini-4-hydrogen-high`)을 더한 6명입니다. 의장과 검증자는 Claude 그대로입니다. 쓸 수 있는 id는 `~/.agy-bin/agy models`로 봅니다.
- 2026-11-21 갱신: 큰 모델은 agy 목록에서 가장 새 Gemini 4 큰 모델인 Neon(11-18 출시)이 Argon(10-13)을 대신하고, 작은 모델은 Gemini 4의 빠른 모델 Hydrogen(11-12 출시)이 이전 세대가 된 3.8 Flash를 대신합니다. Google 문서상 가장 강한 Gemini 4 Carbon은 agy 목록에 없어 쓰지 않습니다. `-high`는 agy의 추론 단계이며, API 키 경로는 이를 떼고 `gemini-4-neon`처럼 부릅니다(추론 단계는 API 기본값이 되고, API 경로는 키가 없어 실제 호출을 확인하지 않았습니다).
- 실행 전에 Gemini id를 `agy models`(API 키 경로는 Gemini 모델 목록)와 대조해, 없는 id면 멈춥니다(`--skip-model-check`로 건너뜀). 목록을 못 읽으면 경고만 하고 진행합니다. 이 확인도 본 호출과 같은 빈 임시 폴더·최소 환경에서 돌립니다(`models`는 샌드박스 옵션 없이 목록만 읽음).
- Gemini는 두 길로 부릅니다. 먼저 Antigravity CLI(`agy -p`)를 `AGY_OAUTH_TOKEN_B64` 로그인 토큰으로 씁니다(Miner 저장소 `blog/scripts/final_polish.py`와 같은 방식, API 키 불필요). 안 되면 `GEMINI_API_KEY`(또는 `GOOGLE_API_KEY`)로 Gemini API를 부릅니다.
- `agy`는 빈 임시 폴더, `--sandbox`, 최소 환경(프록시·인증서 변수만)에서 돌려 다른 비밀값을 넘기지 않습니다.
- 모델 이름이 `gemini`로 시작하면 Gemini로, 초청 위원 id는 그 제공자로(아래), 나머지는 `claude -p`로 보냅니다.
- 세션 안 `idea-council` 스킬은 `scripts/agy_ask.sh <모델> <프롬프트 파일>`로 Gemini 위원을 부릅니다(같은 최소 환경·샌드박스).
- 역할이 4개라 위원 2명은 역할을 겹쳐 맡습니다(의장에게는 "확장자 2"처럼 보임). 순환은 그대로 한 칸씩 돕니다.

#### 초청 위원 (`mixed`, 무료)

```bash
export NVIDIA_API_KEY=...    # build.nvidia.com에서 무료 발급
idea-council "이 아이디어의 가장 약한 고리는?"            # 키가 있으면 초청 위원 1명이 자동으로 앉음
idea-council "사적인 내용이 든 질문" --no-guest           # 초청 위원 제외
```

Claude·Gemini가 아닌 세 번째 계열의 모델을 무료 API로 한 명 앉힙니다. Gemini 자격도 있으면 Claude 4 + Gemini 2 + 초청 1, 7명이 됩니다.

- 기본 위원은 NVIDIA API 카탈로그의 `moonshotai/kimi-k3.1-pro`(Kimi K3.1 Pro, 공개 가중치)입니다. 과부하로 실패하면 같은 키로 `minimaxai/minimax-m3.1-flash`, `mistralai/mistral-large-4-1t-a52b` 순서로 대신 답합니다. 모델마다 2번 시도하고 넘어가며, 키가 거절되면(401·403) 바로 멈춥니다. 대체 모델이 한 번 답하면 그 실행의 다음 호출(검토)은 그 모델부터 시작합니다. 누가 대신 답했는지는 결과 JSON의 답·검토 `served_by`와 markdown에 남습니다. 역할 순환은 자리(첫 모델 id) 기준입니다.
- 왜 이 모델인가(2026-12-08 확인): Artificial Analysis 지능 지수 v5.0.2에서 Kimi K3.1 Pro 47(공개 가중치 1위), MiniMax M3.1 Flash 29, 유료 GPT-6 Luna 28, Mistral Large 4 26, gpt-oss-120b 4입니다([순위표](https://artificialanalysis.ai/leaderboards/models), 한 곳의 수치라 보조 지표). 세 모델 모두 NVIDIA의 모델 목록(`https://integrate.api.nvidia.com/v1/models`)에 있는 것을 직접 확인했습니다.
- 무료 조건: NVIDIA Developer 계정의 키로 부르는 시험(trial) 서비스이고 평가·프로토타입 용도입니다. NVIDIA는 한도를 공식 수치로 밝히지 않으며(분당 40회 안팎이라는 보고가 많음), 2026-11~12월 포럼에 Kimi K3.1 Pro가 과부하로 간헐적으로 실패한다는 글이 있습니다. 그래서 대체 모델을 둡니다.
- 다른 무료 길(같은 날 확인): Groq 무료 플랜의 `openai/gpt-oss-120b`는 안정적이지만 약합니다(`GROQ_API_KEY`만 있으면 이쪽을 씁니다. 분당 30회·8,000토큰, 하루 1,000회·200,000토큰, [한도 표](https://console.groq.com/docs/rate-limits)). GitHub Models는 2026-07-30에 종료됐고([공식 문서](https://docs.github.com/en/github-models)), OpenRouter에는 무료 OpenAI 모델이 없으며, Mistral 무료 모드는 API를 쓸 수 없고, Gemini API 무료 등급은 Hydrogen뿐입니다. 최신 GPT를 무료로 부르는 API는 없습니다.
- 한도 처리: 429는 응답의 `retry-after`만큼 기다려 다시 부릅니다. `retry-after`가 90초를 넘으면 하루 한도로 보고 기다리지 않습니다. 요청이 분당 토큰 한도보다 크면(413) 다시 부르지 않습니다. 요청 하나는 180초로 끊고 시간 초과면 같은 모델을 다시 부르지 않고 다음 모델로 넘어갑니다. 대체 모델과 대기를 합친 호출 하나의 시간 예산은 9분(요청 제한의 3배)이고, 넘으면 거기서 끝냅니다. 카운슬 한 번에 초청 위원 호출은 2번(전개, 검토)이므로 최악의 경우 18분까지 기다릴 수 있습니다. 한 번에 하나씩 보냅니다. 초청 위원이 끝내 실패해도 카운슬은 나머지 위원으로 끝까지 갑니다.
- 보내는 곳: 질문과 맥락이 NVIDIA(integrate.api.nvidia.com)로 전송됩니다. 시험 서비스 약관의 데이터 기록 범위는 확인하지 못했으므로, 사적인 내용은 `--no-guest`(또는 `COUNCIL_NO_GUEST=1`)로 초청 위원을 빼고 돌리십시오. 이 스위치는 어느 백엔드에서든 초청 위원 모델 id(`GUEST_MODELS` 또는 제공자 기본 목록)를 위원에서 빼고(`COUNCIL_MODELS`에 적었어도, 의장·검증자가 초청 모델이면 멈춤), 모델 목록 확인도 보내지 않으며, `scripts/guest_ask.py`도 `COUNCIL_NO_GUEST`가 켜져 있으면 아무것도 보내지 않습니다. `mixed`에서 초청 위원을 빼고 Gemini 자격도 없으면 Claude 위원만으로 돕니다. 초청 위원이 실제로 앉을 때만 참여와 전송처를 한 줄로 알립니다. Gemini 위원은 이 스위치와 무관하게 그대로 참여합니다. `openrouter` 백엔드의 다른 모델은 OpenRouter를 거치며 이 스위치와 무관합니다.
- 키: `NVIDIA_API_KEY`는 integrate.api.nvidia.com에만, `GROQ_API_KEY`는 api.groq.com에만 보냅니다. 둘 다 있으면 NVIDIA를 씁니다. `GUEST_API_KEY`는 `GUEST_BASE_URL`로 주소를 직접 정했을 때만 쓰며, 주소 없이 이 키만 있으면 NVIDIA·Groq로 보내지 않고 경고합니다. 주소는 https만 받고(테스트용 `http://127.0.0.1`·`localhost`만 예외), 리다이렉트는 따라가지 않습니다. 키 앞뒤 공백은 떼고, 공백·한글 등이 섞인 키는 보내기 전에 거절하며, 오류 문구에 키가 있으면 자르기 전에 `***`로 가립니다.
- 다른 제공자: OpenAI 호환 주소면 됩니다. `GUEST_BASE_URL`, `GUEST_API_KEY`, `GUEST_MODELS`(첫 모델이 위원, 나머지는 대체 순서)를 줍니다. 예를 들어 유료 OpenRouter로 최신 GPT를 앉히려면 `GUEST_BASE_URL=https://openrouter.ai/api/v1`, `GUEST_MODELS=openai/...`입니다.
- 실행 전에 모델 id를 제공자의 모델 목록과 대조합니다. 실제로 앉은 위원이 쓸 모델이 하나도 없으면 멈추고, 일부만 없으면 경고하고 진행합니다(`--skip-model-check`로 건너뜀). 목록을 못 읽으면 경고만 합니다.
- `GUEST_MODELS`(또는 제공자 기본 목록)에 있는 id만 초청 위원 제공자로 보냅니다. 초청 위원은 웹 검색을 하지 않고, 검증 게이트는 Claude 검증자가 맡습니다.
- 세션 안 `idea-council` 스킬은 `python3 scripts/guest_ask.py <프롬프트 파일>`로 초청 위원을 부릅니다(표준 라이브러리만 써서 다른 프로젝트 세션에서도 설치 없이 돕니다). 같은 순서로 대체 모델을 시도하고, 표준 오류의 마지막 줄 `guest: answered by <모델>`로 누가 답했는지 알립니다. 스크립트 전체 실행도 9분에서 끊습니다. `python3 scripts/guest_ask.py --models`는 키로 쓸 수 있는 모델 id를 보여 줍니다.
- 알려진 한계: `COUNCIL_MODELS`에 초청 위원과 그 대체 모델을 함께 앉히면 위원이 실패할 때 같은 대체 모델이 두 자리에 답할 수 있고, `GUEST_MODELS`에 Claude 별칭(`sonnet` 등)을 넣으면 그 이름이 초청 제공자로 갑니다. 둘 다 그렇게 설정하지 마십시오.
- 확인하지 못한 것: 실제 NVIDIA 호출(키가 없음). 요청·응답 형식은 OpenAI 호환 규격과 가짜 서버 테스트로 맞췄습니다. 응답 길이 기본값이 짧아 답이 잘리는지, 큰 모델의 응답 시간이 180초 안에 드는지는 키가 생기면 실제로 재야 합니다.

#### OpenRouter 백엔드 (선택)

```bash
export OPENROUTER_API_KEY=...
idea-council "이 아이디어의 가장 약한 고리는?" --backend openrouter
```

- 기본 모델은 llm-council README와 같은 구성(OpenAI·Google·Anthropic·xAI 각 1개, 의장 Gemini)을 2026-11-21 OpenRouter 목록의 최신 id로 맞췄습니다: `openai/gpt-6.2-astra`, `google/gemini-4-neon`(의장), `anthropic/claude-sonnet-5.5`(검증자), `x-ai/grok-4.7`.
- 모델 id는 자주 바뀌므로 실행 전에 OpenRouter 모델 목록과 대조하고, 없는 id가 있으면 바로 멈춥니다(`--skip-model-check`로 건너뜀).
- 웹 검색은 OpenRouter의 `openrouter:web_search` 서버 도구를 씁니다.
- 실제 OpenRouter 호출은 키가 없어 확인하지 않았습니다.

### 설계 근거

- 서로 다른 모델 계열로 된 판정단은 단일 대형 판정자보다 편향이 적습니다. [Verga et al., 2024](https://arxiv.org/abs/2404.18796)
- LLM 판정자에게는 위치·길이·자기 강화 편향이 있습니다. [Zheng et al., 2023](https://arxiv.org/abs/2306.05685), [Wang et al., 2024](https://aclanthology.org/2024.acl-long.511/)
- LLM은 자기 생성물을 알아보고 선호합니다. [Panickssery et al., 2024](https://doi.org/10.52202/079017-2197)
- 여러 에이전트의 상호 비판은 사실성을 높입니다. [Du et al., 2023](https://arxiv.org/abs/2305.14325)

### 테스트

```bash
pytest
```

테스트는 가짜 모델로 전체 흐름을 돌립니다. 실제 API 호출은 하지 않습니다.
