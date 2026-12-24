// The RISC-V instructions this project uses (RV32I plus multiply and divide), as real 32-bit machine code.

export const REGISTERS = ["zero", "ra", "sp", "gp", "tp", "t0", "t1", "t2", "s0", "s1", "a0", "a1", "a2", "a3", "a4", "a5",
  "a6", "a7", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6"];
export const reg = (name: string) => REGISTERS.indexOf(name);

type Format = "R" | "I" | "S" | "B" | "U" | "J";
const TABLE: Record<string, [Format, opcode: number, f3?: number, f7?: number]> = {
  add: ["R", 0x33, 0, 0], sub: ["R", 0x33, 0, 0x20], slt: ["R", 0x33, 2, 0], sltu: ["R", 0x33, 3, 0], xor: ["R", 0x33, 4, 0],
  mul: ["R", 0x33, 0, 1], div: ["R", 0x33, 4, 1], rem: ["R", 0x33, 6, 1],
  addi: ["I", 0x13, 0], xori: ["I", 0x13, 4], sltiu: ["I", 0x13, 3], slli: ["I", 0x13, 1], lw: ["I", 0x03, 2], jalr: ["I", 0x67, 0], ecall: ["I", 0x73, 0],
  sw: ["S", 0x23, 2], beq: ["B", 0x63, 0], bne: ["B", 0x63, 1], lui: ["U", 0x37], jal: ["J", 0x6f],
};

/** `imm` is a byte offset for branches and jumps, and the upper 20 bits for lui. */
export interface Instruction { op: string; rd: number; rs1: number; rs2: number; imm: number }

export function encode({ op, rd, rs1, rs2, imm }: Instruction): number {
  const [format, opcode, f3 = 0, f7 = 0] = TABLE[op]!, bits = (hi: number, lo: number) => (imm >> lo) & ((1 << (hi - lo + 1)) - 1);
  const mid = (rs1 << 15) | (f3 << 12), low = (rd << 7) | opcode;
  const word = {
    R: () => (f7 << 25) | (rs2 << 20) | mid | low,
    I: () => (imm << 20) | mid | low,
    S: () => (bits(11, 5) << 25) | (rs2 << 20) | mid | (bits(4, 0) << 7) | opcode,
    B: () => (bits(12, 12) << 31) | (bits(10, 5) << 25) | (rs2 << 20) | mid | (bits(4, 1) << 8) | (bits(11, 11) << 7) | opcode,
    U: () => (imm << 12) | low,
    J: () => (bits(20, 20) << 31) | (bits(10, 1) << 21) | (bits(11, 11) << 20) | (bits(19, 12) << 12) | low,
  }[format]();
  return word >>> 0;
}

export function decode(word: number): Instruction {
  const f3 = (word >> 12) & 7, f7 = word >>> 25, opcode = word & 0x7f;
  const found = Object.entries(TABLE).find(([, [f, o, a, b]]) => o === opcode && (a === undefined || a === f3) && (f !== "R" || b === f7));
  if (!found) throw new Error(`Unknown instruction 0x${word.toString(16).padStart(8, "0")}`);
  const [op, [format]] = found, at = (hi: number, lo: number) => (word >>> lo) & ((1 << (hi - lo + 1)) - 1), sign = word >> 31;
  const imm = {
    R: () => 0, I: () => word >> 20, S: () => ((word >> 25) << 5) | at(11, 7),
    B: () => (sign << 12) | (at(7, 7) << 11) | (at(30, 25) << 5) | (at(11, 8) << 1),
    U: () => word >>> 12, J: () => (sign << 20) | (at(19, 12) << 12) | (at(20, 20) << 11) | (at(30, 21) << 1),
  }[format]();
  const uses = { R: [1, 1, 1], I: [1, 1, 0], S: [0, 1, 1], B: [0, 1, 1], U: [1, 0, 0], J: [1, 0, 0] }[format];
  return { op, rd: uses[0] ? at(11, 7) : 0, rs1: uses[1] ? at(19, 15) : 0, rs2: uses[2] ? at(24, 20) : 0, imm };
}

export function text({ op, rd, rs1, rs2, imm }: Instruction, pc: number): string {
  const [d, a, b] = [rd, rs1, rs2].map((r) => REGISTERS[r]!), to = "0x" + (pc + imm).toString(16);
  switch (TABLE[op]![0]) {
    case "R": return `${op} ${d}, ${a}, ${b}`;
    case "S": return `${op} ${b}, ${imm}(${a})`;
    case "B": return `${op} ${a}, ${b}, ${to}`;
    case "U": return `${op} ${d}, 0x${imm.toString(16)}`;
    case "J": return `${op} ${d}, ${to}`;
  }
  return op === "ecall" ? op : op === "lw" || op === "jalr" ? `${op} ${d}, ${imm}(${a})` : `${op} ${d}, ${a}, ${imm}`;
}

/** What the arithmetic unit does with two numbers. Overflow wraps, as on the real chip. */
export function calculate(op: string, a: number, b: number): number {
  switch (op) {
    case "add": case "addi": return (a + b) | 0;
    case "sub": return (a - b) | 0;
    case "mul": return Math.imul(a, b);
    case "div": return b === 0 ? -1 : (a / b) | 0;
    case "rem": return b === 0 ? a : (a % b) | 0;
    case "slt": return +(a < b);
    case "sltu": case "sltiu": return +(a >>> 0 < b >>> 0);
    case "xor": case "xori": return a ^ b;
    case "slli": return a << (b & 31);
    default: return 0;
  }
}
