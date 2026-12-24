import { describe, expect, it } from "vitest";
import { Mistake, compile } from "../src/compiler";
import { Cpu } from "../src/cpu";
import { EXAMPLES } from "../src/examples";
import { decode, encode, reg, text } from "../src/riscv";
import { interpret, randomProgram } from "./check";
import known from "./known.json";

const run = (code: string, shortcuts = true) => new Cpu(compile(code).words, shortcuts).run();
function seeded(a: number) {
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

it("writes the same machine code that an outside disassembler (Capstone) reads", () => {
  expect(Object.keys(known).length).toBeGreaterThan(20);
  for (const [hex, words] of Object.entries(known)) {
    const word = parseInt(hex, 16), ins = decode(word);
    expect(text(ins, 0), hex).toBe(words);
    expect(encode(ins)).toBe(word);
  }
});

describe("programs", () => {
  it.each([
    ["Count to five", [1, 2, 3, 4, 5]], ["Fibonacci", [13]], ["Prime numbers", [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]], ["Sorting", [3, 7, 11, 19, 42, 88]],
  ])("%s", (name, answer) => {
    const { code } = EXAMPLES.find((e) => e.name === name)!;
    expect(run(code).output).toEqual(answer);
    expect(run(code, false).output).toEqual(answer);
  });
  it("wraps, divides and compares like the real chip", () => {
    expect(run("print(2147483647 + 1) print(7 / 0) print(7 % 0) print(-7 / 2) print(-7 % 2) print(3 >= 3) print(!5)").output)
      .toEqual([-2147483648, -1, 7, -3, -1, 1, 0]);
  });
  it("keeps variables safe across calls and inside expressions", () => {
    expect(run("fn f(a, b) { let c = a * b a = 0 return c } let x = 5 print(x + f(x, 2) * f(3, f(1, 4)) - x)").output).toEqual([120]);
    expect(run("let x = 1 if 1 { let x = x + 1 print(x) } print(x) x = x + x * 3 print(x)").output).toEqual([2, 1, 4]);
  });
  it("copies one variable into another", () => {
    expect(run("let a = list(1) let b = 7 let c = 1 c = b print(c)").output).toEqual([7]); // found by the random programs
  });
  it("leaves the stack where it found it", () => {
    const cpu = run(EXAMPLES[1]!.code);
    expect(cpu.registers[reg("sp")]).toBe(65536);
  });
});

it("agrees with a separate interpreter on 2,000 random programs, with and without shortcuts", () => {
  const random = seeded(7);
  let printed = 0, tooBig = 0;
  for (let k = 0; k < 2000; k++) {
    const code = randomProgram(random);
    let words: number[];
    try { words = compile(code).words; } catch (e) { if (e instanceof Mistake && /nested|variables|too long/.test(e.message)) { tooBig++; continue; } throw e; }
    const want = interpret(code), fast = new Cpu(words).run(), slow = new Cpu(words, false).run();
    if (fast.trouble || String(fast.output) !== String(want) || String(slow.output) !== String(want))
      throw new Error(`Program ${k} differs: ${fast.trouble?.message}\n${code}\nwant ${want}\nfast ${fast.output}\nslow ${slow.output}`);
    expect(slow.ticks).toBeGreaterThanOrEqual(fast.ticks);
    printed += want.length;
  }
  expect(printed).toBeGreaterThan(5000);
  expect(tooBig).toBeLessThan(200);
}, 60_000);

describe("the assembly line", () => {
  const count = (code: { op: string; rd?: number; rs1?: number; rs2?: number; imm?: number }[], shortcuts = true) => {
    const end = [{ op: "addi", rd: reg("a7"), imm: 10 }, { op: "ecall" }];
    return new Cpu([...code, ...end].map((c) => encode({ rd: 0, rs1: 0, rs2: 0, imm: 0, ...c })), shortcuts).run();
  };
  const [t0, t1, gp] = [reg("t0"), reg("t1"), reg("gp")];
  it("finishes one instruction per tick once it is full", () => {
    const c = count(Array(10).fill({ op: "addi", rd: t0, rs1: t0, imm: 1 }));
    expect([c.registers[t0], c.finished, c.ticks, c.waits]).toEqual([10, 12, 16, 0]); // 12 instructions + 4 to fill
  });
  it("waits two ticks for each needed number when shortcuts are off", () => {
    const c = count(Array(10).fill({ op: "addi", rd: t0, rs1: t0, imm: 1 }), false);
    expect([c.registers[t0], c.waits]).toEqual([10, 9 * 2 + 2]);
  });
  it("still waits one tick for a number coming from memory", () => {
    expect(count([{ op: "lui", rd: gp, imm: 1 }, { op: "lw", rd: t0, rs1: gp }, { op: "add", rd: t1, rs1: t0, rs2: t0 }]).waits).toBe(1);
  });
  it("throws away two instructions after a jump", () => {
    expect(count([{ op: "jal", imm: 8 }, { op: "addi", rd: t0, imm: 9 }]).registers[t0]).toBe(0);
  });
});

describe("mistakes", () => {
  it.each([
    ["let a = 1\nprint(b)", 2, "no variable called “b”"], ["let a = \n", 1, "Expected a name"], ["print(1, 2)", 1, "needs 1 value, not 2"],
    ["let a = 1 let a = 2", 1, "already exists"], ["let x = 9999999999", 1, "too big"], ["while 1 {", 1, "Expected"], ["let a = 1 @", 1, "what “@” means"],
    ["foo(1)", 1, "no function called “foo”"], ["return 1", 1, "inside a function"], ["1 = 2", 1, "left of “=”"],
  ])("%s", (code, line, message) => {
    try { compile(code); expect.unreachable(); } catch (e) {
      expect((e as Mistake).message).toContain(message);
      expect((e as Mistake).line).toBe(line);
    }
  });
  it("stops at a list item that doesn't exist", () => {
    const p = compile("let a = list(2)\nprint(a[-5])"), cpu = new Cpu(p.words).run();
    expect(cpu.trouble!.message).toContain("doesn't exist");
    expect(p.lines[cpu.trouble!.pc / 4]).toBe(2);
  });
});
