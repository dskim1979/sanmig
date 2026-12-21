# MAKUS NEXUS AIX — AIX SAN 스토리지 이관 도우미

AIX 서버의 디스크를 다른 SAN 스토리지(또는 같은 스토리지의 새 LUN)로 옮길 때 쓰는 도구입니다.
서버에서 수집 스크립트를 한 번 돌리고, 그 결과를 웹 페이지에 넣으면 다음을 한 번에 만들어 줍니다.

- 현재 구성 분석: 어떤 디스크가 어느 스토리지에 있고, 무엇(VG, GPFS, ASM, raw, VIOS 매핑)으로 쓰이는지
- 이관 계획: 무엇을 어떤 방법으로 옮기는지, 업무 중단이 필요한지
- 신규 LUN 요청서: 스토리지 담당자에게 보낼 크기, 매핑할 호스트, WWPN 표
- 런북: 서버별·단계별로 그대로 복사해서 쓸 수 있는 명령, 확인 방법, 되돌리기 명령
- 사전·사후 체크리스트, 위험 목록
- 이관 후 완료 보고서: 이관 전·후 수집 결과를 비교해서 통과·경고·실패를 판정

> 1.1.0부터 이름이 sanmig에서 MAKUS NEXUS AIX(`nexus-aix`)로 바뀌었습니다. 기능과 분석 결과는 같습니다.
> sanmig 때 수집한 파일, sanmig 엑셀판의 입력 시트, `SANMIG_NO_GPFS` 같은 예전 환경 변수를 그대로 쓸 수 있습니다.
> 이미 받아 둔 `sanmig.html`, `sanmig.xlsm`도 계속 동작하고, 새 `collect.sh`의 결과를 읽습니다.
> 진행 중인 이관은 처음에 쓴 버전으로 끝내세요. 새 런북은 백업·스탠자 파일 이름이 `sanmig_*`에서 `nexus_aix_*`로 바뀌어 있습니다.

쓰는 방법은 두 가지이고, 결과는 같습니다 (같은 분석 엔진).

| | `dist/nexus-aix.html` (브라우저) | `dist/nexus-aix.xlsm` (엑셀) |
|---|---|---|
| 쓰는 법 | 브라우저로 열고 파일을 끌어다 놓기 | 엑셀로 열고 버튼 누르기 |
| 결과 | 화면 보고서, HTML 저장, **엑셀로 저장(.xlsx)** | 같은 통합문서 안에 결과 시트가 생김 |
| 필요한 것 | 아무 브라우저 | Windows용 Excel 2016 이상 + Edge, 매크로 허용 |
| 보안 정책 영향 | 거의 없음 | 매크로·백그라운드 실행이 막힌 PC에서는 동작 안 함 |

**이 도구는 명령을 실행하지 않습니다.** 수집 스크립트는 조회 명령만 쓰고,
구성을 바꾸는 명령은 런북에 글로만 적힙니다. 실행은 사람이 런북을 보고 직접 합니다.

## 빠른 시작

### 받을 파일

| 파일 | 어디로 | 용도 |
|---|---|---|
| [`collect.sh`](collect.sh) | AIX 서버 | 구성 조회 스크립트 (조회만, 아무것도 바꾸지 않음) |
| [`dist/nexus-aix.xlsm`](dist/nexus-aix.xlsm) | 작업자 PC | 엑셀판 (버튼으로 계획·완료 보고서) |
| [`dist/nexus-aix.html`](dist/nexus-aix.html) | 작업자 PC | 브라우저판 (엑셀판을 못 쓸 때, 엑셀로 저장 가능) |

GitHub 화면에서 파일을 열고 오른쪽 위 **Download raw file** 버튼으로 받으면 됩니다.

### 순서

1. **수집**: 이관할 모든 서버(LPAR, VIOS, 클러스터의 모든 노드)에서 root로 실행합니다. VIOS는 padmin 접속 후 `oem_setup_env`를 먼저 실행합니다.
   ```bash
   ksh /tmp/collect.sh > /tmp/nexus_aix_$(hostname).txt 2>&1
   ```
   서버마다 생긴 `nexus_aix_서버이름.txt`를 PC로 가져옵니다.
2. **계획**: 엑셀판에서 **① 이관 전 파일 불러오기** → **② 계획 만들기**를 누릅니다. 브라우저판이면 파일을 끌어다 놓고 **분석하고 계획 만들기**를 누릅니다.
3. **LUN 요청**: "LUN요청서" 시트(또는 표)를 스토리지 담당자에게 보냅니다.
4. **런북 확정**: 신규 LUN이 매핑되면 서버에서 `cfgmgr`(VIOS는 `cfgdev`)를 실행하고 1번처럼 다시 수집합니다. 엑셀판에서 **입력 모두 지우기** → **①** → **②** 를 누르면 실제 디스크 이름이 채워진 런북이 나옵니다.
5. **작업**: 런북 명령을 사람이 검토하고 직접 실행합니다.
6. **완료 보고서**: 작업 후 다시 수집해서 **③ 이관 후 파일 불러오기** → **④ 완료 보고서 만들기**를 누릅니다.

### 케이스별 작업 절차서 (PPT)

[`docs/nexus-aix-procedures.pptx`](docs/nexus-aix-procedures.pptx): 25장짜리 작업 절차서입니다. 교육이나 작업 전 회의 자료로 씁니다.

- 공통 5단계 (사전 점검·백업 → 신규 LUN 할당·인식 → 데이터 이전 → 기존 디스크 분리 → 사후 확인)
- 13개 케이스별 흐름, 명령, 확인 방법, 되돌리기 방법
  - 일반 VG, rootvg
  - GPFS 파일시스템, GPFS tiebreaker
  - Oracle raw LV, raw hdisk, ASM
  - PowerHA 공유 VG, CAA 저장소
  - VIOS vSCSI, VIOS rootvg, NPIV
  - SDDPCM 전환
- 정리 순서, 완료 확인 항목, 위험과 대응
- 검증 이력과 운영 적용 조건 (실제 장비 시험 결과, 아직 실제로 안 해 본 케이스)
- 슬라이드마다 발표자 노트

명령 예시의 디스크 이름은 예제입니다. 실제 작업에는 MAKUS NEXUS AIX가 서버별로 만든 런북을 쓰세요.

## 지원 환경

| 환경 | 이관 방법 (런북에 나오는 명령) |
|---|---|
| 일반 LVM VG | `extendvg` → `mirrorvg` → `syncvg` → `unmirrorvg` → `reducevg` → `rmdev` (미러가 안 맞으면 `migratepv`) |
| rootvg | 위와 같고 추가로 `bosboot`, `bootlist`, 덤프·페이징 위치 확인, 재부팅 시험 |
| GPFS (Spectrum Scale 5.x) | NSD 스탠자 → `mmcrnsd` → `mmadddisk` → `mmchdisk empty` → `mmrestripefs -r` → `mmdeldisk` → `mmdelnsd`, tiebreaker 디스크는 `mmchconfig tiebreakerDisks` |
| Oracle raw LV | 들어 있는 VG를 미러로 옮김 (LV 이름·권한이 그대로라 DB 변경 없음) |
| Oracle raw hdisk | 업무 중단 후 `dd` 복사 + `cksum` 비교, 링크 교체 또는 `rendev` |
| Oracle ASM | `ALTER DISKGROUP … ADD … DROP … REBALANCE` 한 번에, 되돌리기는 `UNDROP DISKS` |
| PowerHA | 공유 VG는 C-SPOC(`cli_extendvg`, `cli_mirrorvg` …), CAA 저장소 디스크는 `clmgr replace repository` |
| VIOS | padmin 문법(`cfgdev`, `chdev -dev … -attr`, `mkvdev`, `rmvdev`, `mirrorios`), `viosbr` 백업, vSCSI 클라이언트 LPAR 쪽 작업까지 같이, NPIV LPAR는 LPAR에서 직접 |

같이 챙겨 주는 것:

- 공유 디스크의 `reserve_policy=no_reserve`
- `queue_depth`를 기존 값 이상으로 맞추기
- AIXPCM `algorithm=shortest_queue`
- vSCSI 클라이언트의 `hcheck_interval`
- 벤더 ODM이 없는 디스크("Other FC SCSI Disk Drive") 경고
- VG 한도(`chvg -t`), quorum 복구, SDDPCM → AIXPCM 전환
- LUN 크기 맞추기

## 파일 구성

```
collect.sh          서버에서 돌리는 수집 스크립트 (ksh, 조회만)
dist/nexus-aix.html  이 파일 하나만 PC로 가져가면 됩니다 (오프라인, 설치 없음)
dist/nexus-aix.xlsm  엑셀판 (버튼으로 불러오기 → 계획 → 완료 보고서)
dist/nexus-aix-module.bas  엑셀판 매크로 원본 (매크로가 사라졌을 때 다시 넣는 용도)
docs/samples/       예제 보고서 (가상 데이터)
src/                엔진 소스 (core, parse, analyze, plan, verify, render, app.html)
test/               가상 AIX 출력 생성기, 예제 입력, 자동 테스트
build.js            src → dist/nexus-aix.html, 예제 보고서 생성
```

## 사용 순서

### 1. 수집 (이관 대상 서버 전부)

LPAR, VIOS, 클러스터의 **모든 노드**에서 root로 실행합니다. VIOS는 padmin으로 들어가 `oem_setup_env`를 친 뒤 실행합니다.

```bash
ksh collect.sh > /tmp/nexus_aix_$(hostname).txt 2>&1
```

- 보통 1~2분 걸립니다. 출력 파일은 수백 KB 정도입니다.
- `collect.sh`는 `dist/nexus-aix.html` 화면의 "collect.sh 내려받기" 버튼으로도 받을 수 있습니다.
- 환경 변수로 일부를 건너뛸 수 있습니다.
  - `NEXUS_AIX_NO_GPFS=1`: GPFS가 응답하지 않을 때
  - `NEXUS_AIX_NO_ORACLE=1`: `su - grid` 조회를 하고 싶지 않을 때
  - `NEXUS_AIX_ORA_DIRS="/oradata /u01"`: raw 장치 링크를 찾을 디렉터리
  - `NEXUS_AIX_NO_PRTCONF=1`: prtconf가 느릴 때
- collect.sh를 못 돌리는 경우에는 `lspv`, `lsvg`, `lsattr -El hdiskN` … 같은 명령을 직접 친 터미널 화면을 통째로 붙여 넣어도 읽습니다. 다만 빠진 정보만큼 계획이 덜 정확해지고, 보고서의 "수집 누락" 칸에 무엇이 빠졌는지 나옵니다.

### 2. 계획 만들기

1. 결과 파일들을 PC로 가져와서 `dist/nexus-aix.html`을 브라우저(Edge, Chrome)로 엽니다. 인터넷 연결은 필요 없고, 파일은 브라우저 밖으로 나가지 않습니다.
2. **1. 계획 만들기** 탭에 파일을 모두 끌어다 놓고 **분석하고 계획 만들기**를 누릅니다.
3. 보고서 맨 위의 판정과 "위험" 표부터 봅니다. "높음" 항목은 진행 전에 해결해야 합니다.
4. "신규 LUN 요청서" 표를 스토리지 담당자에게 보냅니다. **표 복사 (엑셀용)** 버튼을 누르면 엑셀에 붙여 넣을 수 있는 형태로 복사됩니다.
5. **보고서 저장**으로 HTML 파일을 남기거나, **엑셀로 저장 (.xlsx)** 으로 엑셀 파일을 받습니다.

엑셀 파일에는 요약, 분석, VG, 계획, LUN요청서, 위험, 사전점검, 런북, 되돌리기, 사후점검 시트가 들어갑니다.

- **런북 시트**: 단계마다 명령, 확인 방법, 되돌리기 명령이 셀에 들어 있습니다. 결과(완료/보류/실패/건너뜀 선택), 작업자, 시각, 메모 칸이 있어 작업 기록표로 쓸 수 있습니다.
- **복사 방법**: 셀을 선택하고 수식 입력줄에서 명령을 복사하세요.
- **수식 없음**: 모든 값이 글자 그대로라 엑셀이 명령을 바꾸지 않습니다.

신규 LUN이 아직 매핑되지 않았으면, 런북에서 신규 디스크 이름 자리가 `<NEW:hdisk3>`처럼 노란 자리표시자로 나옵니다.

### 3. 신규 LUN 매핑 후 다시 수집 → 런북 확정

스토리지 쪽 매핑이 끝나면 서버에서 `cfgmgr`(VIOS는 `cfgdev`)를 한 번 돌리고 다시 수집해서 넣습니다.

- 새 디스크(아무 데도 안 쓰이는 디스크)를 찾아서 기존 디스크와 크기로 짝을 짓습니다. 정확히 같은 크기를 먼저 고르고, 없으면 가장 작은 큰 디스크를 고릅니다.
- 런북의 자리표시자가 실제 이름으로 바뀝니다.
- 자동 짝이 마음에 들지 않으면 **옵션 → 디스크 짝 지정**에 `호스트:기존=신규`(예: `aixap01:hdisk2=hdisk10`)를 적습니다.
- 기존과 신규 스토리지가 같은 제조사·모델이면 "쓰이지 않는 디스크 = 신규"로 판단하고 경고를 띄웁니다. 이때는 요청서의 일련번호와 반드시 맞춰 보세요. 옵션에서 기존·신규 스토리지를 직접 고를 수도 있습니다.

### 4. 작업

런북을 위에서부터 차례로 따라갑니다.

- 서버 선택 상자로 한 서버의 명령만 볼 수 있습니다. **런북 텍스트 내려받기**를 누르면 텍스트 파일로 받을 수 있습니다. 실수로 통째로 실행되지 않게 파일 첫 줄은 `exit 1`입니다.
- 단계마다 "왜", "확인", "되돌리기"가 있습니다. 확인 결과가 다르면 다음 단계로 넘어가지 마세요.
- 업무 중단이 필요한 단계에는 빨간 "다운타임" 표시가 붙습니다(raw hdisk 복사, 비 CCR GPFS의 tiebreaker 교체, SDDPCM 전환 재부팅 등).
- 체크리스트의 체크 상태는 그 PC의 브라우저에만 저장됩니다.

### 5. 완료 확인

작업이 끝나면 다시 수집해서 **2. 사후 검증** 탭의 왼쪽에 이관 전 파일, 오른쪽에 이관 후 파일을 넣습니다. 다음을 비교해서 완료 보고서를 만듭니다.

- 기존 스토리지 디스크가 남았는지
- VG 위치, STALE, quorum
- 파일시스템 마운트와 크기
- 부팅 디스크와 bootlist
- GPFS NSD 위치·상태와 tiebreaker
- ASM 디스크 위치
- Oracle 링크와 권한
- PowerHA RG, CAA
- VIOS 매핑, NPIV
- 새 errpt

결과는 통과·경고·실패로 나오고, 맨 아래에 서명 칸이 있습니다.

## 엑셀판 (nexus-aix.xlsm)

엑셀 안에서 전부 처리하고 싶을 때 씁니다.

1. `dist/nexus-aix.xlsm`을 PC에 복사하고 엽니다. 메일이나 인터넷으로 받은 파일이면 매크로가 막혀 있습니다. 파일을 닫고 탐색기에서 오른쪽 클릭 → 속성 → **차단 해제** 체크 후 다시 열어 **콘텐츠 사용**을 누르세요.
2. **안내** 시트에서 **① 이관 전 파일 불러오기**를 눌러 collect.sh 결과 파일을 모두 고릅니다. 파일은 `이관전입력` 시트에 한 줄씩 들어갑니다. 직접 붙여 넣으려면 그 시트의 A4 셀에 붙여 넣으세요.
3. **② 계획 만들기**를 누르면 이 통합문서에 요약, 분석, 계획, LUN요청서, 런북 등 시트가 생깁니다.
4. 작업 후 다시 수집해서 **③ 이관 후 파일 불러오기** → **④ 완료 보고서 만들기**를 누르면 `완료_` 로 시작하는 시트들이 생깁니다.
5. 다른 이름으로 저장해 두세요.

동작 방식과 제약:

- **분석 엔진**: nexus-aix.html과 같은 엔진이 숨김 시트(`_engine`)에 들어 있습니다. 매크로가 이 엔진을 PC의 Microsoft Edge(없으면 Chrome)로 화면 없이 실행합니다. 임시 폴더(`%TEMP%\nexus-aix`)에 파일을 쓰고 읽을 뿐이며, 인터넷으로 아무것도 보내지 않습니다.
- **보안 정책**: 회사 보안 정책이 "Office 매크로 차단" 또는 "Office에서 다른 프로그램 실행 차단"(Microsoft Defender ASR 규칙 등)을 켜 두었다면 동작하지 않거나 백신이 경고할 수 있습니다. 매크로가 브라우저를 백그라운드로 띄우고 임시 파일을 쓰는 동작이 그런 규칙에 걸리기 쉽기 때문입니다. 그때는 nexus-aix.html의 **엑셀로 저장**을 쓰세요. 결과 파일은 같습니다.
- **지원 범위**: Mac용 Excel, 웹용 Excel에서는 매크로가 동작하지 않습니다.
- **매크로가 사라졌을 때**: Alt+F11 → 파일 → 파일 가져오기로 `dist/nexus-aix-module.bas`를 넣고 `.xlsm`으로 저장하세요.
- **검증 범위**: 이 엑셀판은 실제 Excel이 없는 환경에서 만들었습니다. 파일 구조는 openpyxl과 oletools(olevba)로 검사했고, 버튼 흐름은 Node에서 흉내 내어 시험했습니다. 실제 Excel에서는 아직 열어 보지 않았으니 처음 한 번은 예제 파일로 버튼이 동작하는지 확인해 주세요.

## 예제

`docs/samples/`에 가상 데이터로 만든 보고서가 있습니다. 화면의 **예제로 보기** 버튼으로도 볼 수 있습니다.

| 파일 | 내용 |
|---|---|
| `plan-lvm.html` | 일반 LVM + rootvg, DS8K(SDDPCM) → SVC, VG 한도 문제 포함 |
| `plan-gpfs.html` | GPFS 2노드, 파일시스템 2개 + tiebreaker, 한 노드는 벤더 ODM 없음 |
| `plan-oracle.html` | Oracle raw LV, raw hdisk(redo), ASM DATA/FRA |
| `plan-oracle-before-lun.html` | 신규 LUN 할당 전 단계 (자리표시자 + LUN 요청서) |
| `plan-powerha.html` | PowerHA 2노드, 같은 스토리지 안에서 LUN 교체, CAA 저장소 교체 |
| `plan-vios.html` | 듀얼 VIOS(내장/SAN 부팅) + vSCSI LPAR + NPIV LPAR |
| `verify-*.html` | 완료 보고서 (정상 완료, 일부 미완료) |
| `*.xlsx` | 위 보고서 각각의 엑셀판 |

## 꼭 지켜야 할 것

- 런북은 수집 시점의 구성으로 만든 **초안**입니다. 실행 전에 담당자가 한 줄씩 검토하세요. 특히 디스크 이름과 일련번호 짝을 확인하세요.
- 작업 직전에 다시 수집해서 계획을 다시 만드세요. 그 사이 디스크 이름이 바뀌었을 수 있습니다.
- 기존 LUN은 이관 직후 지우지 말고, 합의한 보존 기간 동안 매핑만 해제한 상태로 두세요. 이것이 마지막 되돌리기 수단입니다.
- 업무 중단이 필요한 단계와 DB 작업(ASM, raw 복사)은 DBA와 함께 진행하세요.
- 명령은 AIX 7.2/7.3, VIOS 3.x, GPFS(Spectrum Scale) 5.x, Oracle 19c 기준입니다. 이보다 오래된 버전은 옵션이 다를 수 있습니다.

## 검증 범위 (운영 적용 전에 읽기)

자세한 시험 내용, 고친 문제, 나중에 할 시험은 [docs/verification.md](docs/verification.md)에 정리했습니다.
IBM 공식 문서 근거와 도구의 안전장치는 [docs/safety-basis.md](docs/safety-basis.md)에 정리했습니다(변경 승인용).

| 검증 | 범위 | 결과 |
|---|---|---|
| 자동 테스트 31개 | 환경별 파싱·분석·계획·검증, 지저분한 붙여넣기, collect.sh 조회 전용 | 통과 |
| 런북 시뮬레이터 9개 시나리오 | LVM·rootvg·GPFS·Oracle(raw/ASM)·PowerHA·VIOS·NPIV를 이관 완료까지 한 줄씩 실행 | 통과, 데이터 손실 없음 |
| 망가뜨린 런북 16종 | 단계 누락·순서 바뀜 등을 시뮬레이터와 사후 검증이 잡는지 | 16종 모두 잡음 |
| 실제 장비 수집 | AIX 7.2 TL5 LPAR, VIOS 3.1.2 (Pure, vSCSI·NPIV, GPFS 5.x 4노드 중 1노드) | 파서·분석 보정 완료 |
| 실제 장비 이관 1 | 1GB 시험 VG를 VIOS vSCSI로 신규 LUN에 옮김 (매핑 → 재수집 → 미러 → 기존 제거 → 정리 → 사후 검증) | 데이터 체크섬 일치, 검증 통과 |
| 실제 장비 이관 2 | GPFS 5.x 4노드 클러스터에서 시험 파일시스템의 NSD를 신규 LUN으로 교체 (mmcrnsd → mmadddisk → empty·restripe → mmdeldisk·mmdelnsd → 정리 → 사후 검증) | 데이터 체크섬 일치, 검증 통과 |
| 실제 장비 이관 3 | NPIV 직접 연결 Pure LUN(100GB) 2개로 시험 VG를 옮김 (PVID → extendvg/mirrorvg → unmirrorvg/reducevg → 사후 검증 → rmdev) | 데이터 체크섬 일치, 검증 통과 |
| 실제 장비 이관 4 | 사용 순서 전체(수집 → 계획 → 신규 LUN 인식·재수집 → 짝 지정 → 런북 실행 → 사후 검증)를 NPIV 100GB LUN으로 처음부터 끝까지 | 데이터 체크섬 일치, 검증 통과 |

**실제 장비로 아직 해 보지 않은 것:** rootvg 이관과 재부팅, GPFS tiebreaker 교체, Oracle raw/ASM, PowerHA,
SDDPCM 전환, VIOS 자체 rootvg, VIOS 2대 동시 매핑, 스토리지 매핑 해제. 이 부분은 시뮬레이터로만 확인했습니다.
엑셀판(.xlsm)도 실제 Excel에서는 아직 열어 보지 않았습니다.

운영에 처음 쓸 때는 다음을 지키세요.

1. 운영에서 쓸 케이스(예: rootvg, GPFS)는 먼저 개발 서버에서 시험 LUN으로 한 번 해 봅니다.
2. 관련 서버를 **전부** 수집합니다. VIOS 2대, GPFS 모든 노드, PowerHA 모든 노드. 빠지면 계획서 "위험" 표에 나오고, 그 LPAR의 LUN은 "유지" 목록으로 빠집니다.
3. 백업(mksysb, savevg, mmbackupconfig)을 받고, 업무 영향이 적은 시간에 VG 하나부터 시작합니다.
4. 단계마다 런북의 "확인"을 본 뒤 넘어가고, 4단계(기존 디스크 제거) 전에는 3단계 확인을 모두 마칩니다.
5. 끝나면 다시 수집해 사후 검증을 돌리고, 기존 LUN은 보존 기간 동안 지우지 않습니다.

## 개발자용

Node.js 18 이상이 필요합니다. 외부 패키지는 쓰지 않습니다.

```bash
npm test
```

```bash
npm run build
```

```bash
npm run fixtures
```

- `npm test`: 환경별 파싱·분석·계획·검증 테스트, 지저분한 붙여넣기, collect.sh 조회 전용 검사, 런북 시뮬레이터
- `node test/runsim-all.js [-v]`: 런북을 처음부터 끝까지 가상 환경에서 실행하고 결과를 보여 줍니다 (아래 참고)
- `node test/runsim-mutants.js`: 런북을 일부러 망가뜨려 시뮬레이터가 잡아내는지 확인합니다
- `npm run build`: `dist/nexus-aix.html`, `dist/nexus-aix.xlsm`, `docs/samples/*`를 다시 만듭니다
- `npm run fixtures`: `test/scenarios.js`를 고친 뒤 예제 입력 파일을 다시 만듭니다
- 절차서 PPT 다시 만들기: `npm install --no-save pptxgenjs && node tools/make-deck.js` (이 스크립트에만 pptxgenjs가 필요합니다)

엔진은 `src/*.js`(브라우저와 Node 공용, `globalThis.SANMIG`)입니다. `build.js`가 이 엔진을 다음 두 파일로 묶습니다.

- `dist/nexus-aix.html`: 엔진에 `collect.sh`와 예제를 더해 `src/app.html`에 넣은 한 파일
- `dist/nexus-aix.xlsm`: 엔진에 `src/excel/runner.js`를 더해 숨김 시트에 넣고, `src/excel/nexus-aix.bas` 매크로를 붙인 파일

### 런북 시뮬레이터

`test/runsim.js`는 가상 SAN과 AIX·VIOS·GPFS·ASM·PowerHA를 흉내 내어, 런북 명령을 사람이 하듯 한 줄씩 실행합니다.

- 실제 AIX가 거부할 명령을 오류로 냅니다. 예: PP 한도를 넘는 `extendvg`, LV가 남은 디스크의 `reducevg`, 사용 중 장치의 `rmdev`, hd5가 없는 디스크의 `bosboot`, 사용 중인 NSD의 `mmdelnsd`, padmin 셸에 없는 명령.
- 단계마다 데이터를 읽을 수 있는 사본이 남아 있는지 확인합니다. 마지막에는 부팅 디스크, 기존 LUN이 남았는지, 이중화가 유지됐는지 확인합니다.
- `<NEW:...>` 자리를 만나면 런북 안내대로 다시 수집하고 계획을 다시 만든 뒤 이어서 실행합니다.
- 실행이 끝나면 이관 전·후 수집 결과를 엔진의 사후 검증에 넣어 "완료"인지 봅니다.

시뮬레이터는 명령의 의미를 흉내 낼 뿐 실제 AIX는 아닙니다. 실제 서버에서는 반드시 시험용 LUN으로 한 번 더 확인하세요.

실제 장비 시험(AIX 7.2 TL5 LPAR + VIOS 3.1.2, Pure 1GB 시험 LUN 2개): 시험 VG를 VIOS vSCSI로 만든 뒤 생성된 런북대로 매핑(mkvdev) → 재수집 → extendvg/mirrorvg → unmirrorvg/reducevg → rmdev/rmvdev → 사후 검증까지 진행했고, 파일 체크섬이 그대로였습니다. 이때 찾은 사후 검증의 vSCSI 경로 수 오판정은 고쳤고, 같은 상황을 `site:ready-tvg` 시뮬레이션으로 넣어 두었습니다.

GPFS 시험(같은 LUN 2개, GPFS 5.x 4노드 개발 클러스터): 이 노드에서만 마운트하는 시험 파일시스템을 만들고 런북대로 NSD를 교체했습니다. 데이터는 그대로였고, 다음 두 가지를 반영했습니다.
- pool에 넣을 수 있는 디스크 크기는 mmcrfs 때 정해집니다(`mmdf` 첫 줄 "Maximum disk size allowed"). MAKUS NEXUS AIX는 이 값을 읽어 LUN 요청서에 "신규 LUN 최대 N GB"로 적고, 신규 LUN이 더 크면 위험(높음)으로 알립니다. 시뮬레이터도 이 경우 mmadddisk를 거부합니다 (`site:ready-maxdisk`).
- 기본 복제가 1인 파일시스템은 비우기 때 `6027-000 ... failure groups to 1 ... replication: 2` 경고가 나옵니다. 무시해도 되는 경고라고 런북에 적었습니다. 복제가 2이면 반대로 중단하라고 적습니다.

NPIV 시험(스토리지에서 새로 할당한 Pure 100GB LUN 2개): 하나에 시험 VG를 만들고 다른 하나로 런북대로 옮겼습니다. 데이터는 그대로였습니다. 이때 신규 LUN이 1개만 보이는 상태에서 MAKUS NEXUS AIX가 같은 크기의 다른 VG(appvg)에 그 LUN을 짝지었습니다. 이제는 이런 경우 "임의로 짝지었다"는 경고와 함께 짝을 보여 주므로, 의도와 다르면 "디스크 짝 지정"으로 바로잡으면 됩니다 (`site:ready-partial`).

엑셀 파일은 외부 라이브러리 없이 `src/xlsx.js`가 만들고, 매크로 묶음(vbaProject.bin)은 `tools/vba.js`가 MS-OVBA/MS-CFB 형식으로 만듭니다.
실제 AIX 장비 없이 `test/aixsim.js`가 만든 가상 출력으로 검증했으므로, 처음 쓸 때는 실제 서버 한 대의 결과로 보고서를 열어 보고 디스크 짝과 명령을 직접 확인해 주세요.
