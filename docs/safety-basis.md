# MAKUS NEXUS AIX 안전성 근거 자료 (2026-12-07 기준)

변경 승인과 검토에 쓰기 위한 자료입니다. 서버 이름, IP, LUN 일련번호 같은 실제 식별 정보는 적지 않았습니다.

## 1. 이 문서의 범위

MAKUS NEXUS AIX는 사내에서 만든 도구입니다. IBM이나 스토리지 제조사가 MAKUS NEXUS AIX 자체를 인증한 것은 아닙니다.
이관의 안전성은 아래 세 가지로 뒷받침합니다.

1. **방법이 IBM 공식 절차입니다.** MAKUS NEXUS AIX가 새로 만든 방법은 없습니다. IBM 문서에 있는 표준 명령과 순서를 서버 구성에 맞게 채워 줄 뿐입니다. (2장)
2. **도구가 서버를 바꾸지 않습니다.** 수집은 조회만 하고, 명령 실행은 사람이 단계별로 확인하며 합니다. 기존 LUN은 끝까지 남겨 되돌릴 수 있습니다. (3장)
3. **실제 장비로 시험했습니다.** 개발 서버에서 이관 5건을 해 보고 데이터 체크섬과 사후 검증으로 확인했습니다. (4장, [verification.md](verification.md))

IBM이나 스토리지 제조사의 공식 확인이 꼭 필요하면, MAKUS NEXUS AIX가 만든 해당 서버의 런북을 IBM 지원 케이스로 올려 검토를 받는 방법이 있습니다. (6장)

## 2. 절차별 IBM 공식 근거

| 이관 대상 | MAKUS NEXUS AIX 런북의 핵심 명령 | IBM 공식 자료 |
|---|---|---|
| 일반 VG (LVM) | `extendvg` → `mirrorvg` → `syncvg` → `unmirrorvg`(기존 디스크) → `reducevg` | IBM Support: [Steps of replacing an AIX disk with another new disk in VG](https://www.ibm.com/support/pages/steps-replacing-aix%C2%AE-disk-another-new-disk-vg)<br>IBM Redbooks SG24-8470: [Block Storage Migration in Open Environments](https://www.redbooks.ibm.com/abstracts/sg248470.html) ("Host-based migrations in AIX" 장, mirrorvg 방식)<br>IBM developerWorks: [Using the AIX Logical Volume Manager to perform SAN storage migrations](https://public.dhe.ibm.com/software/dw/aix/au-aixstorage-pdf.pdf) |
| rootvg | 위와 같고 `bosboot -ad`, `bootlist -m normal` 추가 | IBM Support: [Mirroring the rootvg Volume Group for AIX](https://www.ibm.com/support/pages/mirroring-rootvg-volume-group-aix)<br>IBM Support: [Migrating backend storage for AIX client's rootvg on vSCSI MPIO disk using existing vhosts](https://www-01.ibm.com/support/docview.wss?uid=isg3T1022612) |
| VIOS 경유(vSCSI) | VIOS `mkvdev -vdev … -vadapter …` → LPAR `cfgmgr` → LVM 이관 → `rmvdev` | IBM Docs: [mkvdev command](https://www.ibm.com/docs/en/power8/9119-MHE?topic=commands-mkvdev-command)<br>IBM Support: [VIO server and LPAR client relationship and storage mapping](https://www.ibm.com/support/pages/vio-server-and-lpar-client-relationship-and-storage-mapping) |
| GPFS (Storage Scale) | `mmcrnsd` → `mmadddisk` → `mmchdisk … empty` → `mmrestripefs -r` → `mmdeldisk` → `mmdelnsd` | IBM Docs: [Deleting disks from a file system](https://www.ibm.com/docs/en/storage-scale/5.0.5?topic=disks-deleting-from-file-system)<br>IBM Docs: [mmrestripefs command](https://www.ibm.com/docs/en/storage-scale/5.2.2?topic=reference-mmrestripefs-command)<br>IBM Docs: [Storage Scale command reference](https://www.ibm.com/docs/en/storage-scale/5.2.0?topic=command-reference) |
| PowerHA 공유 VG | C-SPOC(`cli_mirrorvg` 등)로 미러 후 기존 디스크 제거 | IBM Support: [13 steps to migrate PowerHA shared volume groups to new storage](https://www.ibm.com/support/pages/13-steps-migrate-powerha-shared-volume-groups-new-storage-while-keeping-copy-old-disks)<br>IBM Support: [Storage Migration for PowerHA SystemMirror for AIX Environments](https://www.ibm.com/support/pages/storage-migration-powerha-systemmirror-aix-environments)<br>IBM Docs: [cli_mirrorvg command](https://www.ibm.com/docs/SSPHQG_7.2/command/cli_mirrorvg.htm) |

IBM 자료와 MAKUS NEXUS AIX 런북이 똑같이 지키는 주의 사항:

- 미러 동기화가 끝난 것(STALE 0, PPs = LPs × 2)을 확인한 뒤에 기존 쪽 미러를 끊습니다.
- `unmirrorvg`에는 **기존** 디스크를 지정합니다.
- rootvg는 미러 후 새 디스크에 `bosboot`를 하고 `bootlist`를 바꿉니다.
- GPFS는 복제 수보다 failure group이 적으면 `mmrestripefs -r` 전에 멈춥니다. MAKUS NEXUS AIX 런북에는 이 경우를 설명하는 주석이 있습니다.
- PowerHA 공유 VG는 C-SPOC로 바꿔서 모든 노드의 정의를 맞춥니다.

IBM 자료 중 일부는 예전 버전 기준입니다. MAKUS NEXUS AIX의 명령은 AIX 7.2/7.3, VIOS 3.x, Storage Scale 5.x 기준으로 맞췄고, AIX 7.2 TL5, VIOS 3.1.2, Scale 5.0 실제 장비에서 실행해 확인했습니다.

## 3. 도구 자체의 안전장치

| 안전장치 | 내용 | 확인 방법 |
|---|---|---|
| 수집은 조회만 | `collect.sh`는 `ls*`, `lsattr`, `mmls*` 같은 조회 명령만 씁니다 | 자동 테스트가 collect.sh에 상태 변경 명령이 없는지 매번 검사 |
| 서버에 접속하지 않음 | 계획과 검증은 작업자 PC의 엑셀이나 브라우저 안에서만 돕니다. 서버 접속, 명령 실행, 외부 전송이 없습니다 | 소스 공개(저장소) |
| 통째 실행 방지 | 내려받은 런북 파일 첫 줄이 `exit 1`이라 실수로 스크립트로 돌려도 아무것도 실행되지 않습니다 | 런북 파일 |
| 단계별 확인과 되돌리기 | 모든 단계에 "왜", "확인", "되돌리기" 명령이 붙어 있습니다 | 런북 |
| 기존 LUN 보존 | 기존 디스크는 미러를 끊은 뒤에도 매핑만 해제하고 보존 기간 동안 지우지 않습니다 | 런북 4·5단계, 사후 점검표 |
| 사전 위험 표시 | 이관 전에 경로 장애, STALE, 쿼럼, GPFS pool 최대 디스크 크기, 미수집 서버 등을 "위험" 표에 띄웁니다. "높음"은 해결 전 진행 금지 | 계획서 위험 표 |
| 디스크 짝 확인 | 기존과 신규가 같은 스토리지면 경고를 띄우고, 신규 LUN을 짐작해서 짝지은 경우 "임의로 짝지었습니다" 경고와 목록을 보여 줍니다. 일련번호로 직접 지정할 수 있습니다 | 계획서 경고 |
| 다운타임 표시 | 업무 중단이 필요한 단계(재부팅, raw 복사 등)에 빨간 표시 | 런북 |
| 사후 검증 | 작업 후 다시 수집해 기존 디스크 잔존, VG 위치, STALE, 부팅 디스크, GPFS NSD, VIOS 매핑, 새 오류 로그를 비교하고 통과·경고·실패로 판정 | 완료 보고서 |

## 4. 시험 근거

자세한 내용은 [verification.md](verification.md)에 있습니다.

| 시험 | 결과 |
|---|---|
| 자동 테스트 30개 | 통과 |
| 런북 시뮬레이터 9개 시나리오 (LVM, rootvg, GPFS, Oracle, PowerHA, VIOS, NPIV, 실제 현장 모양) | 통과, 데이터 손실 없음 |
| 망가뜨린 런북 16종 (단계 누락, 순서 바뀜 등) | 시뮬레이터와 사후 검증이 16종 모두 잡음 |
| 실제 장비 시험 5건 (수집·계획, vSCSI VG, GPFS NSD 교체, NPIV VG, 사용 순서 전체) | 모든 이관에서 데이터 체크섬 일치, 사후 검증 통과 |

실서버 시험에서 찾은 문제 5건은 모두 고쳤고, 같은 상황을 재현하는 시험으로 남겼습니다.

## 5. 남아 있는 위험과 통제

| 남은 위험 | 통제 |
|---|---|
| 실제 장비로 아직 해 보지 않은 케이스: rootvg 재부팅, GPFS tiebreaker, VIOS 2대 동시 매핑, Oracle, PowerHA, SDDPCM | 해당 케이스는 개발 서버 리허설을 마친 뒤에만 운영에 씁니다. Oracle·PowerHA는 담당자(DBA, 클러스터 담당) 검토를 받습니다 |
| 작업자 실수 (디스크 이름 혼동 등) | 작업 직전 재수집으로 런북을 다시 만들고, 일련번호를 LUN 요청서와 대조합니다. 단계마다 "확인" 결과를 본 뒤 넘어갑니다 |
| 수집하지 않은 서버가 같은 LUN을 쓰는 경우 | 관련 서버(VIOS 2대, 클러스터 모든 노드)를 모두 수집합니다. 빠지면 위험 표에 나오고, 그 LUN은 해제 목록에서 빠집니다 |
| 예상하지 못한 장애 | 백업(mksysb, savevg, mmbackupconfig)을 먼저 받습니다. 기존 LUN이 남아 있어 미러를 끊기 전까지는 언제든 되돌릴 수 있습니다 |

## 6. 승인 요청 때 첨부할 자료

1. 이 문서와 [verification.md](verification.md)
2. 대상 서버의 MAKUS NEXUS AIX 계획서: 위험 표, LUN 요청서, 런북 (엑셀 또는 HTML)
3. 백업 완료 기록
4. (해당 시) 개발 서버 리허설 기록
5. 작업 후 MAKUS NEXUS AIX 완료 보고서(사후 검증)

제조사 확인이 필요하면 IBM 지원 케이스에 2번 런북을 첨부해 "이 순서로 스토리지 이관을 해도 되는지" 검토를 요청할 수 있습니다.
신규 스토리지 제조사의 AIX 호스트 설정 권고(멀티패스 드라이버, 디스크 속성)도 함께 확인하면 좋습니다.
