// Synthetic, de-identified ODB++ job for tests and the public repo (no real design data).
// Board 60 x 40 mm rounded rect R3 (MM units), 1.2 mm thick; a few parts on both sides; 2 M2.5 holes.
import { zipSync, strToU8 } from 'fflate';
import { writeFileSync } from 'node:fs';
const J = 'odb-sample-job/';
const f = {};
const put = (p, s) => { f[J + p] = strToU8(s.replace(/^\n/, '')); };
put('matrix/matrix', `
STEP {
    COL=1
    NAME=PCB
}
LAYER {
    ROW=1
    CONTEXT=BOARD
    TYPE=COMPONENT
    NAME=COMP_+_TOP
}
LAYER {
    ROW=2
    CONTEXT=BOARD
    TYPE=SIGNAL
    NAME=TOP
}
LAYER {
    ROW=3
    CONTEXT=BOARD
    TYPE=DRILL
    NAME=DRILL
}
LAYER {
    ROW=4
    CONTEXT=BOARD
    TYPE=COMPONENT
    NAME=COMP_+_BOT
}
`);
put('misc/info', 'JOB_NAME=odb-sample-job\nUNITS=MM\nODB_SOURCE=ME Studio synthetic sample\n');
put('misc/attrlist', 'UNITS=MM\n.board_thickness = 1.2\n');
put('steps/pcb/stephdr', 'UNITS=MM\nX_DATUM=0\nY_DATUM=0\n');
put('steps/pcb/profile', `
UNITS=MM
#
S P 0
OB 57 40 I
OC 60 37 57 37 Y
OS 60 3
OC 57 0 57 3 Y
OS 3 0
OC 0 3 3 3 Y
OS 0 37
OC 3 40 3 37 Y
OS 57 40
OE
SE
`);
// packages: 0 chip 0402 (centered), 1 connector with origin at pin 1 (body offset), 2 mounting hole, 3 QFN
put('steps/pcb/eda/data', `
UNITS=MM
HDR ME Studio synthetic
#
# PKG 0
PKG R0402 0.5 -0.5 -0.25 0.5 0.25;;ID=1
RC -0.5 -0.25 1 0.5
PIN 1 S -0.45 0 0 U U ID=2
CR -0.45 0 0.2
PIN 2 S 0.45 0 0 U U ID=3
CR 0.45 0 0.2
#
# PKG 1
PKG CONN_USBC_SYN 2 -0.5 -1.5 9 4;;ID=4
RC -0.5 -1.5 9.5 5.5
PIN 1 T 0 0 0 U U ID=5
CR 0 0 0.4
PIN 2 T 8 0 0 U U ID=6
CR 8 0 0.4
#
# PKG 2
PKG HOLE-C500D270 0 -2.5 -2.5 2.5 2.5;;ID=7
CR 0 0 2.5
PIN 1 T 0 0 0 U U ID=8
CR 0 0 2.4
#
# PKG 3
PKG QFN32_5X5 0.5 -2.5 -2.5 2.5 2.5;;ID=9
RC -2.5 -2.5 5 5
PIN 1 S -2.4 1.75 0 U U ID=10
RC -2.6 1.6 0.4 0.3
PIN 2 S 2.4 -1.75 0 U U ID=11
RC 2.2 -1.9 0.4 0.3
`);
put('steps/pcb/layers/comp_+_top/components', `
UNITS=MM
@0 .comp_height
#
CMP 3 20 20 0 N U1 MCU_SYN ;0=0.9;ID=20
PRP PART_NAME 'MCU-SYN-QFN32'
TOP 0 17.6 21.75 0 N 1 0 1
TOP 1 22.4 18.25 0 N 2 0 2
#
CMP 1 55 12 90 N J1 USBC_SYN ;0=3.2;ID=21
PRP PART_NAME 'USB-C RECEPTACLE SYN'
TOP 0 55 12 90 N 3 0 1
TOP 1 55 4 90 N 4 0 2
#
CMP 0 10 30 0 N R1 RES ;ID=22
PRP PART_NAME 'RES 10K 0402'
TOP 0 9.55 30 0 N 5 0 1
TOP 1 10.45 30 0 N 6 0 2
#
CMP 2 4 4 0 N H1 ??? ;ID=23
TOP 0 4 4 0 N 0 0 1
#
CMP 2 56 36 0 N H2 ??? ;ID=24
TOP 0 56 36 0 N 0 0 1
`);
put('steps/pcb/layers/comp_+_bot/components', `
UNITS=MM
@0 .comp_height
#
CMP 1 30 10 0 N J2 CONN_SYN ;0=2.5;ID=30
PRP PART_NAME 'BTB CONNECTOR SYN'
TOP 0 30 10 0 N 7 0 1
TOP 1 22 10 0 N 8 0 2
#
CMP 0 40 30 90 N C1 CAP ;ID=31
PRP PART_NAME 'CAP 1UF 0402'
TOP 0 40 29.55 90 N 9 0 1
TOP 1 40 30.45 90 N 10 0 2
`);
put('steps/pcb/layers/drill/features', `
UNITS=MM
$0 r2700
$1 r300
#
P 4 4 0 P 0 0;ID=40
P 56 36 0 P 0 0;ID=41
P 30 20 1 P 0 0;ID=42
`);
put('steps/pcb/layers/top/features', 'UNITS=MM\n# copper is never read by ME Studio\n');
writeFileSync(new URL('../examples/odb-sample.zip', import.meta.url), zipSync(f, { mtime: new Date('2026-01-01T00:00:00Z') }));
console.log('examples/odb-sample.zip written');
