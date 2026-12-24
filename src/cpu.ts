// A five-stage RISC-V processor, one clock tick at a time. Several instructions are always
// in progress at once, each at a different stage, like cars on an assembly line.
import { LISTS_START, MEMORY } from "./compiler";
import { calculate, decode, reg, type Instruction } from "./riscv";

export const STAGES = ["Fetch", "Decode", "Execute", "Memory", "Write"] as const;

export interface Flight {
  id: number; pc: number; word: number; ins: Instruction;
  a: number; b: number;               // the numbers it reads
  result: number; store: number;
  born: number; history: number[];    // stage at each tick since it was fetched
  dropped: boolean;
}

const A0 = reg("a0"), A7 = reg("a7");
const writes = (f: Flight | null | undefined, r: number) => !!f && r !== 0 && f.ins.rd === r;

export class Cpu {
  readonly registers = new Int32Array(32);
  readonly memory = new Int32Array(MEMORY / 4);
  readonly line: (Flight | null)[] = [null, null, null, null, null];
  readonly output: number[] = [];
  pc = 0; ticks = 0; finished = 0; waits = 0; dropped = 0;
  halted = false; trouble: { message: string; pc: number } | null = null;
  /** What happened on the last tick, in words. */
  note = "";
  private ids = 0;
  private decoded: Instruction[];

  constructor(private words: number[], readonly shortcuts = true) {
    this.decoded = words.map(decode);
    this.memory.set(words);
  }

  instruction(index: number) { return this.decoded[index]!; }

  private reads({ ins }: Flight): [number, number] { return ins.op === "ecall" ? [A0, A7] : [ins.rs1, ins.rs2]; }

  private fetch(): Flight | null {
    const ins = this.decoded[this.pc / 4];
    if (!ins) return null;
    const f: Flight = { id: this.ids++, pc: this.pc, word: this.words[this.pc / 4]!, ins, a: 0, b: 0, result: 0, store: 0, born: this.ticks, history: [], dropped: false };
    this.pc += 4;
    return f;
  }

  tick() {
    if (this.halted) return;
    this.ticks++; this.note = "";
    const [inFetch, inDecode, inExecute, inMemory] = this.line as [Flight | null, Flight | null, Flight | null, Flight | null];

    // Can the instruction in Decode move on, or does it need a number that isn't ready?
    let wait = false;
    if (inDecode) {
      const needs = this.reads(inDecode);
      const blocked = (f: Flight | null) => needs.some((r) => writes(f, r));
      wait = this.shortcuts ? inExecute?.ins.op === "lw" && blocked(inExecute) : blocked(inExecute) || blocked(inMemory);
    }

    // Everything in the later stages moves forward one place.
    this.line[4] = inMemory; this.line[3] = inExecute; this.line[2] = wait ? null : inDecode;
    if (!wait) { this.line[1] = inFetch; this.line[0] = this.fetch(); }
    else { this.waits++; this.note = "Waiting: the next instruction needs a number that isn't ready yet."; }

    const done = this.line[4];
    if (done) {
      if (done.ins.rd) this.registers[done.ins.rd] = done.result;
      this.finished++;
    }
    const m = this.line[3];
    if (m && (m.ins.op === "lw" || m.ins.op === "sw")) {
      const at = m.result;
      if (at & 3 || at < LISTS_START || at >= MEMORY) return this.stop("That list item doesn't exist: it is outside memory", m.pc);
      if (m.ins.op === "lw") m.result = this.memory[at >> 2]!; else this.memory[at >> 2] = m.store;
    }
    const x = this.line[2];
    if (x) this.execute(x);
    for (const [stage, f] of this.line.entries()) if (f) f.history.push(stage);
    if (done?.ins.op === "ecall") {
      if (done.b === 10) this.halted = true; else this.output.push(done.a);
    }
  }

  private execute(x: Flight) {
    // Read registers here, taking newer answers straight from the stages ahead when they aren't saved yet.
    const value = (r: number) => {
      if (this.shortcuts && writes(this.line[3], r)) return this.line[3]!.result;
      return this.registers[r]!;
    };
    const [ra, rb] = this.reads(x), { op, imm } = x.ins;
    x.a = value(ra); x.b = value(rb);
    let to: number | null = null;
    if (op === "beq") { if (x.a === x.b) to = x.pc + imm; }
    else if (op === "bne") { if (x.a !== x.b) to = x.pc + imm; }
    else if (op === "jal") { x.result = x.pc + 4; to = x.pc + imm; }
    else if (op === "jalr") { x.result = x.pc + 4; to = (x.a + imm) & ~1; }
    else if (op === "lui") x.result = imm << 12;
    else if (op === "lw" || op === "sw") { x.result = (x.a + imm) | 0; x.store = x.b; }
    else if (op === "ecall") { if (x.b === 10) to = this.words.length * 4; }
    else x.result = calculate(op, x.a, x.ins.rs2 || !["addi", "xori", "sltiu", "slli"].includes(op) ? x.b : imm);
    if (to === null) return;
    // It went somewhere else, so the two instructions fetched after it were wrong guesses.
    for (const s of [0, 1]) if (this.line[s]) { this.line[s]!.dropped = true; this.line[s]!.history.push(s); this.line[s] = null; this.dropped++; }
    this.pc = to;
    if (op !== "ecall") this.note = "Jump: the two instructions behind it were a wrong guess and are thrown away.";
  }

  private stop(message: string, pc: number) { this.trouble = { message, pc }; this.halted = true; }

  run(limit = 5_000_000) {
    while (!this.halted && this.ticks < limit) this.tick();
    return this;
  }
}
