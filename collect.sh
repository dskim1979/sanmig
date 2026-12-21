#!/bin/ksh
# =============================================================================
# MAKUS NEXUS AIX collect.sh  -  AIX / VIOS SAN 이관용 정보 수집 스크립트 (읽기 전용)
#
#   사용법 (root로 실행, VIOS는 padmin에서 oem_setup_env 후 실행):
#       ksh collect.sh > /tmp/nexus_aix_$(hostname)_$(date +%Y%m%d%H%M).txt 2>&1
#
#   이 스크립트는 조회 명령(ls*, query, -L 등)만 실행합니다.
#   장치 속성 변경, cfgmgr, 디스크 쓰기 같은 상태 변경 명령은 절대 실행하지 않습니다.
#
#   환경 변수 (선택):
#       NEXUS_AIX_NO_GPFS=1      GPFS 명령을 건너뜀 (GPFS가 응답하지 않을 때)
#       NEXUS_AIX_NO_ORACLE=1    Oracle/ASM 조회(su - grid ...)를 건너뜀
#       NEXUS_AIX_ORA_DIRS="/oradata /u01/oradata"   raw 장치 심볼릭 링크를 찾을 디렉터리
#       NEXUS_AIX_NO_PRTCONF=1   prtconf를 건너뜀 (느린 시스템)
#   예전 이름 SANMIG_NO_GPFS 등도 그대로 쓸 수 있습니다.
#   출력의 "#@sanmig" 표시는 예전 분석기도 읽을 수 있게 남겨 둔 파일 형식입니다.
# =============================================================================

FORMAT_VERSION=1
NO_GPFS=${NEXUS_AIX_NO_GPFS:-$SANMIG_NO_GPFS}
NO_ORACLE=${NEXUS_AIX_NO_ORACLE:-$SANMIG_NO_ORACLE}
NO_PRTCONF=${NEXUS_AIX_NO_PRTCONF:-$SANMIG_NO_PRTCONF}
ORADIRS=${NEXUS_AIX_ORA_DIRS:-$SANMIG_ORA_DIRS}
PATH=/usr/bin:/usr/sbin:/etc:/sbin:/usr/lpp/mmfs/bin:/usr/es/sbin/cluster/utilities:/usr/es/sbin/cluster/sbin:/usr/ios/cli:$PATH
LANG=C
LC_ALL=C
export PATH LANG LC_ALL

HOST=$(hostname 2>/dev/null)
[ -z "$HOST" ] && HOST=$(uname -n)
ROLE=lpar
IOSCLI=/usr/ios/cli/ioscli
[ -x $IOSCLI ] && ROLE=vios
ME=$(id -un 2>/dev/null)

echo "#@sanmig host $HOST role=$ROLE version=$FORMAT_VERSION date=$(date '+%Y-%m-%dT%H:%M:%S') user=$ME"
if [ "$(id -u)" != "0" ]; then
  echo "#@sanmig warn: root가 아닙니다. 일부 명령(lsmpio, bootinfo, mm*)이 실패할 수 있습니다."
fi

# run CMD ARGS... : 명령 한 개를 실행하고 앞뒤에 구분 표시를 붙입니다.
run() {
  echo "#@sanmig cmd: $*"
  "$@" 2>&1
  echo "#@sanmig end rc=$?"
}
# runsh LABEL "SHELL TEXT" : 파이프가 필요한 조회용
runsh() {
  _label=$1
  shift
  echo "#@sanmig cmd: $_label"
  eval "$1" 2>&1
  echo "#@sanmig end rc=$?"
}
have() { [ -x "$1" ] || whence "$1" >/dev/null 2>&1; }

# ---------------------------------------------------------------- 시스템
run oslevel -s
[ $ROLE = vios ] && run $IOSCLI ioslevel
run uname -L
run hostname
[ -z "$NO_PRTCONF" ] && runsh "prtconf" "prtconf 2>/dev/null | sed -n '1,40p'"
runsh "lslpp -L (storage, cluster)" "lslpp -Lc 2>/dev/null | egrep -i 'sddpcm|devices.fcp.disk|hdlm|dlmfdrv|powerpath|EMC|Hitachi|PURE|NetApp|3PAR|HUAWEI|gpfs.base|cluster.es.server.rte|bos.rte.lvm' | cut -d: -f2,3"
have manage_disk_drivers && run manage_disk_drivers -l

# ---------------------------------------------------------------- 디스크
run lsdev -Cc disk
run lsdev -Cc adapter
run lspv
run lspv -u
DISKS=$(lsdev -Cc disk -F name 2>/dev/null)
for d in $DISKS; do
  run lsattr -El $d
  have lsmpio && run lsmpio -ql $d
  run bootinfo -s $d
  run lscfg -vl $d
done
run lspath
have lsmpio && run lsmpio
have pcmpath && run pcmpath query device
have datapath && run datapath query device
for a in $(lsdev -Cc adapter -F name 2>/dev/null | egrep '^(fcs|vscsi)'); do
  run lscfg -vl $a
done
for f in $(lsdev -C -F name 2>/dev/null | egrep '^fscsi'); do
  run lsattr -El $f
done
run bootinfo -b
run bootlist -m normal -o
run lsps -a
run sysdumpdev -l

# ---------------------------------------------------------------- LVM
run lsvg
run lsvg -o
for vg in $(lsvg -o 2>/dev/null); do
  run lsvg $vg
  run lsvg -l $vg
  run lsvg -p $vg
  for lv in $(lsvg -l $vg 2>/dev/null | awk 'NR>2 {print $1}'); do
    run lslv $lv
  done
  for pv in $(lsvg -p $vg 2>/dev/null | awk 'NR>2 {print $1}'); do
    run lspv -l $pv
  done
done
# varyon되지 않은 VG(PowerHA 대기 노드 등)는 이름만 lsvg에 남습니다.

# ---------------------------------------------------------------- 파일시스템
run df -g
run cat /etc/filesystems
run mount

# ---------------------------------------------------------------- GPFS (Spectrum Scale)
if [ -d /usr/lpp/mmfs/bin ] && [ -z "$NO_GPFS" ]; then
  run mmlscluster
  run mmlsconfig
  run mmgetstate -a
  run mmlsnsd
  run mmlsnsd -X
  run mmlsfs all
  for fs in $(mmlsconfig 2>/dev/null | awk '/^\/dev\// {sub("/dev/",""); print $1}'); do
    run mmlsdisk $fs -L
    run mmdf $fs
  done
  run mmlsmount all -L
fi

# ---------------------------------------------------------------- Oracle / ASM
runsh "ps -ef | grep pmon" "ps -ef | grep '[_]pmon_'"
[ -f /etc/oratab ] && run cat /etc/oratab
runsh "ls -l /dev/r* (owner not root)" "ls -l /dev/r* 2>/dev/null | awk '\$3 != \"root\"'"
runsh "ls -l /dev/rhdisk*" "ls -l /dev/rhdisk* 2>/dev/null"
ORADIRS=${ORADIRS:-"/oradata /oracle /u01/oradata /u02/oradata /db /dbdata"}
runsh "find oracle dirs -type l (to /dev)" "for x in $ORADIRS; do [ -d \$x ] && find \$x -xdev -type l -exec ls -l {} \; 2>/dev/null; done | grep ' /dev/'"

if [ -z "$NO_ORACLE" ]; then
  ASMP=$(ps -eo user,args 2>/dev/null | awk '$2 ~ /^asm_pmon_/ {print $1, $2; exit}')
  if [ -n "$ASMP" ]; then
    GU=$(echo $ASMP | awk '{print $1}')
    ASID=$(echo $ASMP | awk '{sub("asm_pmon_","",$2); print $2}')
    OH=$(awk -F: -v s="$ASID" '$1==s {print $2}' /etc/oratab 2>/dev/null)
    [ -z "$OH" ] && OH=$(awk -F: '$1 ~ /^\+ASM/ {print $2; exit}' /etc/oratab 2>/dev/null)
    if [ -n "$OH" ] && [ -x "$OH/bin/sqlplus" ]; then
      echo "#@sanmig cmd: sqlplus v\$asm_disk"
      echo "set pages 0 lines 400 feed off head off verify off colsep '|' trimspool on
select nvl(g.name,'-'), nvl(d.name,'-'), d.path, d.header_status, d.mount_status, d.total_mb, d.free_mb, nvl(d.failgroup,'-'), nvl(g.type,'-') from v\$asm_disk d, v\$asm_diskgroup g where d.group_number = g.group_number(+) order by 1, 3;
exit" | su - $GU -c "ORACLE_SID=$ASID; ORACLE_HOME=$OH; export ORACLE_SID ORACLE_HOME; $OH/bin/sqlplus -s '/ as sysasm'" 2>&1
      echo "#@sanmig end rc=$?"
      echo "#@sanmig cmd: asmcmd lsdsk -k"
      su - $GU -c "ORACLE_SID=$ASID; ORACLE_HOME=$OH; export ORACLE_SID ORACLE_HOME; $OH/bin/asmcmd lsdsk -k" 2>&1
      echo "#@sanmig end rc=$?"
      echo "#@sanmig cmd: kfod disks=all"
      su - $GU -c "ORACLE_HOME=$OH; export ORACLE_HOME; $OH/bin/kfod disks=all" 2>&1
      echo "#@sanmig end rc=$?"
      [ -x $OH/bin/crsctl ] && run $OH/bin/crsctl query css votedisk
    fi
  fi
fi

# ---------------------------------------------------------------- PowerHA / CAA
if [ -x /usr/es/sbin/cluster/utilities/clRGinfo ]; then
  run /usr/es/sbin/cluster/utilities/clRGinfo
  [ -x /usr/es/sbin/cluster/utilities/cllsvg ] && run /usr/es/sbin/cluster/utilities/cllsvg
  run /usr/es/sbin/cluster/utilities/clmgr -v query resource_group
  run /usr/es/sbin/cluster/utilities/clmgr query cluster
fi
if [ -x /usr/sbin/lscluster ]; then
  run lscluster -d
  run lscluster -m
fi

# ---------------------------------------------------------------- VIOS
if [ $ROLE = vios ]; then
  run $IOSCLI lsmap -all
  run $IOSCLI lsmap -all -npiv
  run $IOSCLI lsnports
  for d in $DISKS; do
    run $IOSCLI chkdev -dev $d -verbose
  done
fi

# ---------------------------------------------------------------- 오류 로그
runsh "errpt | head -60" "errpt 2>/dev/null | head -60"

echo "#@sanmig done"
