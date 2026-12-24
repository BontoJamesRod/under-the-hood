// A second, independent way to run a program: walk its tree directly in JavaScript.
import { parse, type Expr, type Statement } from "../src/compiler";
import { calculate } from "../src/riscv";

const OPS: Record<string, (a: number, b: number) => number> = {
  "+": (a, b) => (a + b) | 0, "-": (a, b) => (a - b) | 0, "*": (a, b) => Number(BigInt.asIntN(32, BigInt(a) * BigInt(b))),
  "/": (a, b) => calculate("div", a, b), "%": (a, b) => calculate("rem", a, b),
  "<": (a, b) => +(a < b), "<=": (a, b) => +(a <= b), ">": (a, b) => +(a > b), ">=": (a, b) => +(a >= b), "==": (a, b) => +(a === b), "!=": (a, b) => +(a !== b),
};

export function interpret(source: string): number[] {
  const functions = parse(source), output: number[] = [], heap = new Map<number, number>();
  let top = 4096;
  const call = (name: string, args: number[]): number => {
    const f = functions.find((g) => g.name === name)!, scopes = [new Map(f.params.map((p, i) => [p, args[i]!]))];
    const scope = (n: string) => scopes.findLast((s) => s.has(n))!;
    const ev = (e: Expr): number => {
      switch (e.is) {
        case "number": return e.value;
        case "name": return scope(e.name).get(e.name)!;
        case "unary": { const a = ev(e.a); return e.op === "-" ? (-a) | 0 : +!a; }
        case "binary": {
          const a = ev(e.a);
          if (e.op === "&&") return a ? +!!ev(e.b) : 0;
          if (e.op === "||") return a ? 1 : +!!ev(e.b);
          return OPS[e.op]!(a, ev(e.b));
        }
        case "item": return heap.get(ev(e.list) + 4 * ev(e.index)) ?? 0;
        case "call": {
          const values = e.args.map(ev);
          if (e.name === "print") { output.push(values[0]!); return values[0]!; }
          if (e.name === "list") { top += 4 * values[0]!; return top - 4 * values[0]!; }
          return call(e.name, values);
        }
      }
    };
    const run = (list: Statement[]): number | null => {
      scopes.push(new Map());
      for (const s of list) {
        let r: number | null = null;
        if (s.is === "let") scopes.at(-1)!.set(s.name, ev(s.value));
        else if (s.is === "set") { const v = ev(s.value); scope(s.name).set(s.name, v); }
        else if (s.is === "store") { const at = ev(s.list) + 4 * ev(s.index); heap.set(at, ev(s.value)); }
        else if (s.is === "if") r = run(ev(s.test) ? s.then : s.other);
        else if (s.is === "while") { while (r === null && ev(s.test)) r = run(s.body); }
        else if (s.is === "return") r = ev(s.value);
        else ev(s.value);
        if (r !== null) { scopes.pop(); return r; }
      }
      scopes.pop();
      return null;
    };
    return run(f.body) ?? 0;
  };
  call("main", []);
  return output;
}

/** Write a random program that always finishes. */
export function randomProgram(random: () => number): string {
  const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)]!, int = (n: number) => Math.floor(random() * n);
  let names = 0, funcs: { name: string; args: number }[] = [];
  const expr = (vars: string[], depth: number): string => {
    const d = random();
    if (depth === 0 || d < 0.2) return vars.length && random() < 0.7 ? pick(vars) : String(pick([0, 1, 2, 3, 7, 100, 2047, 2048, 4096, 65535, 2147483647, int(1e6)]));
    if (d < 0.28) return `${pick(["-", "!"])}(${expr(vars, depth - 1)})`;
    if (d < 0.36 && funcs.length) { const f = pick(funcs); return `${f.name}(${Array.from({ length: f.args }, () => expr(vars, depth - 1)).join(", ")})`; }
    if (d < 0.42) return `memo[(${expr(vars, depth - 1)}) % 4 + 4]`;
    return `(${expr(vars, depth - 1)} ${pick(["+", "-", "*", "/", "%", "<", "<=", ">", ">=", "==", "!=", "&&", "||"])} ${expr(vars, depth - 1)})`;
  };
  const body = (vars: string[], room: number, depth: number, fixed: string[]): string => {
    let out = "";
    const mine = [...vars], free = () => mine.filter((v) => !fixed.includes(v) && v !== "memo");
    for (let k = 0; k < 1 + int(4); k++) {
      const d = random(), nums = mine.filter((v) => v !== "memo");
      if (d < 0.3 && names < room) { const n = `v${names++}`; out += `let ${n} = ${expr(nums, 3)}\n`; mine.push(n); }
      else if (d < 0.5 && free().length) out += `${pick(free())} = ${expr(nums, 3)}\n`;
      else if (d < 0.6) out += `memo[${int(8)}] = ${expr(nums, 2)}\n`;
      else if (d < 0.75 && depth) out += `if ${expr(nums, 2)} {\n${body(mine, room, depth - 1, fixed)}} else {\n${body(mine, room, depth - 1, fixed)}}\n`;
      else if (d < 0.85 && depth && names < room) { const n = `v${names++}`; out += `let ${n} = 0\nwhile ${n} < ${1 + int(4)} {\n${body([...mine, n], room, depth - 1, [...fixed, n])}${n} = ${n} + 1\n}\n`; mine.push(n); fixed = [...fixed, n]; }
      else out += `print(${expr(nums, 3)})\n`;
    }
    return out;
  };
  let source = "";
  for (let f = 0; f < int(3); f++) {
    const args = Array.from({ length: 1 + int(3) }, (_, i) => `p${i}`);
    names = 0;
    const saved = funcs, text = body(["memo", ...args], 5, 1, []);
    // Each function gets its own list, because it can't see the main one.
    source += `fn f${f}(${args.join(", ")}) {\nlet memo = list(8)\n${text}return ${expr(args, 2)}\n}\n`;
    funcs = [...saved, { name: `f${f}`, args: args.length }];
  }
  names = 0;
  return `${source}let memo = list(8)\n${body(["memo"], 9, 2, [])}print(${expr([], 3)})\n`;
}
