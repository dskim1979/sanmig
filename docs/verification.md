# sanmig 검증 결과 (2026-12-03 기준)

지금까지 한 시험과 결과, 운영 적용 판단, 나중에 할 시험을 정리했습니다.
서버 이름, IP, LUN 일련번호 같은 실제 식별 정보는 적지 않았습니다.

## 1. 요약

- **바로 운영에 적용할 수 있는 것**
  - 수집, 계획, LUN 요청서, 사후 검증
  - 일반 VG 이관 (VIOS vSCSI 경유, NPIV 직접 연결)
  - GPFS 파일시스템 NSD 교체
- **개발 서버에서 리허설한 뒤 적용할 것:** rootvg, GPFS tiebreaker, VIOS 2대 동시 매핑
- **런북을 초안으로만 쓸 것:** Oracle raw/ASM, PowerHA, SDDPCM 전환, VIOS 자체 rootvg
- 실서버 시험에서 찾은 문제 6건을 모두 고쳤습니다.
- 시험 후 서버는 원래 상태로 되돌렸습니다.

## 2. 시험 환경

| 항목 | 내용 |
|---|---|
| LPAR | AIX 7.2 TL5 (7200-05), 개발용 |
| VIOS | VIOS 3.1.2, 1대 수집 (두 번째 VIOS 쪽 경로는 시험 전부터 Failed) |
| 스토리지 | Pure FlashArray. 기존과 신규가 같은 모델이라 "어디에도 쓰이지 않는 디스크 = 신규 LUN"으로 판단 |
| 디스크 연결 | rootvg는 VIOS vSCSI, 데이터 VG와 GPFS NSD는 NPIV 직접 연결 |
| GPFS | Spectrum Scale 5.0, 4노드 개발 클러스터 (CCR, tiebreaker 디스크 3개), 이 중 1노드 수집 |
| 시험 디스크 | VIOS 쪽 1GB LUN 2개(기존에 안 쓰던 것), 스토리지에서 새로 할당한 NPIV 100GB LUN 2개 |

## 3. 시험 목록과 결과

### 3-1. 자동 시험

| 시험 | 범위 | 결과 |
|---|---|---|
| 자동 테스트 30개 (`npm test`) | 파싱·분석·계획·검증, 지저분한 붙여넣기, collect.sh 조회 전용 검사 | 통과 |
| 런북 시뮬레이터 9개 시나리오 (`node test/runsim-all.js`) | LVM, rootvg, GPFS, Oracle raw/ASM, PowerHA, VIOS, NPIV, 실제 현장 모양 구성을 이관 완료까지 한 줄씩 실행 | 통과, 데이터 손실 없음 |
| 망가뜨린 런북 16종 (`node test/runsim-mutants.js`) | 단계 누락, 순서 바뀜 등을 시뮬레이터와 사후 검증이 잡는지 | 16종 모두 잡음 |

### 3-2. 실제 장비 시험

모든 시험은 같은 순서로 했습니다.

1. 시험 데이터 생성 (무작위 파일 등)과 체크섬 기록
2. collect.sh로 수집
3. sanmig로 계획 생성
4. 생성된 런북 중 시험 대상 줄만 실행
5. 다시 수집해 사후 검증
6. 체크섬 비교
7. 원상 복구

| # | 시험 | 실행한 런북 단계 | 결과 |
|---|---|---|---|
| 1 | 실제 수집과 계획 | collect.sh (LPAR, VIOS) → 분석·계획·LUN 요청서 | 파서 보정 후 정상 |
| 2 | 일반 VG, VIOS vSCSI 경유 (1GB) | VIOS mkvdev → LPAR cfgmgr·속성 설정 → 재수집(`<NEW:>` 채워짐) → extendvg·mirrorvg·syncvg → unmirrorvg·reducevg·chvg -Qy → LPAR rmdev → VIOS rmvdev·rmdev → 재확인 | 체크섬 일치, 검증 통과 |
| 3 | GPFS 파일시스템 NSD 교체 (1GB, 시험 파일시스템) | VIOS 매핑 → 재수집 → mmcrnsd → mmadddisk → mmchdisk empty·mmrestripefs -r → mmdeldisk·mmdelnsd → 장치 정리 | 비운 뒤와 삭제 뒤 두 번 모두 체크섬 일치, 검증 통과 |
| 4 | 일반 VG, NPIV 직접 연결 (100GB) | PVID 부여 → extendvg·mirrorvg → unmirrorvg·reducevg·chvg -Qy → 사후 검증 → rmdev | 체크섬 일치, 검증 통과 |

- 시험 3에서는 운영 중인 GPFS 파일시스템, tiebreaker, 기존 NSD를 건드리지 않았습니다. 시험 파일시스템은 자동 마운트 없이 한 노드에서만 마운트했습니다.
- 시험 2, 3에서는 스토리지 매핑 해제 단계를 하지 않았습니다. 사후 검증은 이것을 "기존 디스크가 남아 있음"으로 정확히 표시했습니다.

## 4. 찾아서 고친 문제

| # | 발견한 곳 | 문제 | 고친 내용 |
|---|---|---|---|
| 1 | 실제 수집 | 실데이터 형식 차이로 파싱이 어긋남: localhost 호스트명, 빈 vhost, 비활성 CAA, 죽은 디스크, 경로별 bootlist | 파서 보정 |
| 2 | 계획 (시뮬레이터) | 매핑 해제 목록에 수집하지 않은 LPAR의 LUN이 들어갈 수 있었음 | "해제/유지" 목록을 나눔. 미수집 LPAR의 LUN은 "유지" |
| 3 | 시험 2 | 사후 검증이 서버 전체의 최대 경로 수와 비교해서, 원래 경로가 1개였던 VG를 "이중화 깨짐"으로 잘못 판정 | 같은 VG(용도)끼리 이관 전후 경로 수를 비교 |
| 4 | 시험 2 | 런북의 `chvg -Qy` 안내가 "다음 varyon부터 적용"이었음 | AIX 7.x는 즉시 적용으로 문구 수정 |
| 5 | 시험 3 | GPFS pool에 넣을 수 있는 디스크 크기는 mmcrfs 때 정해짐 (시험 환경 gdata는 830GB). 신규 LUN이 더 크면 mmadddisk가 실패 | mmdf에서 한도를 읽어 LUN 요청서에 "신규 LUN 최대 N GB" 표시. 넘으면 위험(높음) |
| 6 | 시험 3 | 기존 NSD를 비울 때 `6027-000 ... failure groups to 1` 경고가 나옴 | 런북에 설명 추가: 복제 1이면 무시, 복제 2이면 중단하고 확인 |
| 7 | 시험 4 | 신규 LUN이 일부만 보일 때 같은 크기의 다른 VG에 임의로 짝지음 | "임의로 짝지었습니다" 경고와 짝 목록 표시. "디스크 짝 지정"으로 바로잡기 |

1번은 수집 시험에서, 2번은 시뮬레이터에서 찾았습니다. 3~7번이 실서버 이관 시험에서 찾은 것입니다.
각 문제는 같은 상황을 재현하는 테스트나 시뮬레이션 시나리오로 남겨 두었습니다: `site:ready-tvg`, `site:ready-maxdisk`, `site:ready-partial`.

## 5. 운영 적용 판단

| 판단 | 대상 | 근거 |
|---|---|---|
| **적용 가능** | 수집·계획·LUN 요청서·사후 검증, 일반 VG(vSCSI/NPIV), GPFS 파일시스템 NSD 교체 | 실제 장비에서 끝까지 해 봤고, 데이터와 검증 결과가 맞았음 |
| **리허설 후 적용** | rootvg 이관과 재부팅, GPFS tiebreaker 교체, VIOS 2대 동시 매핑 | 표준 절차이고 시뮬레이터로 확인함. 다만 재부팅이나 클러스터 쿼럼처럼 실패 영향이 큼 |
| **초안으로만 사용** | Oracle raw/ASM, PowerHA, SDDPCM 전환, VIOS 자체 rootvg | 실제 장비로 해 본 적 없음. 담당자(DBA, 클러스터 담당) 검토와 리허설 필요 |

운영에 처음 쓸 때 지킬 것:

1. 관련 서버를 전부 수집합니다: VIOS 2대, GPFS 모든 노드, PowerHA 모든 노드.
2. 경로 이중화를 먼저 확인합니다. Failed 경로가 있으면 이관 전에 고칩니다.
3. 신규 LUN은 LUN 요청서대로 같은 크기로 한 번에 받습니다. GPFS용은 pool 최대 크기 이하로 받습니다.
4. 백업(mksysb, savevg, mmbackupconfig)을 받고, 한산한 시간에 VG 하나부터 시작합니다. 단계마다 "확인"을 본 뒤 넘어갑니다.
5. 끝나면 다시 수집해 사후 검증을 돌립니다. 기존 LUN은 보존 기간 동안 지우지 않습니다.

## 6. 나중에 할 시험 (보류)

| 시험 | 준비물 | 비고 |
|---|---|---|
| 스토리지 매핑 해제 후 재확인 | 시험용 NPIV LUN 2개 매핑 해제 → cfgmgr로 다시 안 생기는지 확인 | 다른 시험을 모두 마친 뒤 마지막에 |
| rootvg 이관과 재부팅 | 개발 LPAR 재부팅 승인, HMC 콘솔 대기, VIOS의 빈 100GB 디스크 사용 승인 | 신규 디스크로 부팅 확인 후 원래 디스크로 되돌림 |
| GPFS tiebreaker 교체 | 시험 LUN을 다른 쿼럼 노드에도 매핑, 클러스터 설정 변경 승인 | 교체 후 원래 tiebreaker로 되돌림 |
| VIOS 2대 동시 매핑 | 두 번째 VIOS 정상화와 접속 정보 | 현재 두 번째 VIOS 쪽 경로가 Failed |
| 엑셀판(.xlsm) | 업무 PC의 Excel | 예제 파일로 버튼 동작 확인 |
| PowerHA | PowerHA가 설치된 2노드 시험 클러스터, 공유 LUN, CAA 저장소 디스크 | 이 개발 환경에는 PowerHA 미설치 |
| SDDPCM 전환 | IBM 스토리지(DS8000, SVC/FlashSystem)를 SDDPCM으로 쓰는 시험 서버 | 이 환경은 Pure라 해당 없음. 운영에 해당 서버가 없으면 불필요 |
| Oracle raw/ASM | Oracle이 있는 시험 서버, DBA | 이 개발 환경에는 Oracle 없음 |

## 7. 현재 상태

- 시험에 쓴 VG, 파일시스템, NSD, VTD는 모두 지웠습니다.
- 시험 디스크 4개는 전체를 0으로 지우고 PVID도 지웠습니다.
- 개발 LPAR와 VIOS는 디스크 수, VG, VTD 수, GPFS 상태가 모두 시험 전과 같습니다.
- 스토리지에서 새로 할당한 시험용 NPIV LUN 2개는 매핑을 남겨 두었습니다. 남은 시험에 다시 쓰고, 마지막에 매핑을 해제합니다. 서버에서는 장치를 제거해 두었는데, cfgmgr를 돌리면 빈 디스크로 다시 보입니다.
