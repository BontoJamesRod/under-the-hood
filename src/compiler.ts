// A compiler for a tiny language, in three steps: words, then a tree, then RISC-V instructions.
import { encode, reg, type Instruction } from "./riscv";

export class Mistake extends Error { constructor(message: string, readonly line: number) { super(message); } }

// ---- 1. Split the text into words ------------------------------------------------------
interface Word { text: string; kind: "number" | "name" | "sign" | "end"; line: number }

function split(source: string): Word[] {
  const words: Word[] = [], pattern = /\s+|\/\/.*|(\d+)|([A-Za-z_]\w*)|(&&|\|\||[=!<>]=|[-+*/%<>=!(){}[\],;])/y;
  let line = 1;
  while (pattern.lastIndex < source.length) {
    const at = pattern.lastIndex, m = pattern.exec(source);
    if (!m) throw new Mistake(`I don't know what “${source[at]}” means here`, line);
    if (m[1] && Number(m[1]) > 2147483647) throw new Mistake(`${m[1]} is too big. The largest number is 2147483647`, line);
    if (m[1] || m[2] || m[3]) words.push({ text: m[0], kind: m[1] ? "number" : m[2] ? "name" : "sign", line });
    line += m[0].split("\n").length - 1;
  }
  return [...words, { text: "the end", kind: "end", line }];
}

// ---- 2. Build a tree of what the program means -----------------------------------------
export type Expr = { line: number } & (
  | { is: "number"; value: number } | { is: "name"; name: string } | { is: "unary"; op: string; a: Expr }
  | { is: "binary"; op: string; a: Expr; b: Expr } | { is: "call"; name: string; args: Expr[] } | { is: "item"; list: Expr; index: Expr });
export type Statement = { line: number } & (
  | { is: "let" | "set"; name: string; value: Expr } | { is: "store"; list: Expr; index: Expr; value: Expr }
  | { is: "if"; test: Expr; then: Statement[]; other: Statement[] } | { is: "while"; test: Expr; body: Statement[] }
  | { is: "return"; value: Expr } | { is: "do"; value: Expr });
export interface Func { name: string; params: string[]; body: Statement[]; line: number }

const LEVELS = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="], ["+", "-"], ["*", "/", "%"]];
const KEYWORDS = ["let", "if", "else", "while", "return", "fn"];

export function parse(source: string): Func[] {
  const words = split(source);
  let i = 0;
  const peek = (t: string) => words[i]!.text === t && words[i]!.kind !== "end";
  /** Running out of words is the last line's fault, not the blank line after it. */
  const here = () => words[Math.max(0, i - (words[i]!.kind === "end" ? 1 : 0))]!.line;
  const accept = (t: string) => peek(t) && !!++i;
  const expect = (t: string) => { if (!accept(t)) throw new Mistake(`Expected “${t}” but found “${words[i]!.text}”`, here()); };
  const name = () => {
    const w = words[i]!;
    if (w.kind !== "name" || KEYWORDS.includes(w.text)) throw new Mistake(`Expected a name but found “${w.text}”`, here());
    i++;
    return w.text;
  };
  const many = (end: string) => {
    const list: Expr[] = [];
    while (!accept(end)) { if (list.length) expect(","); list.push(expr()); }
    return list;
  };
  function expr(level = 0): Expr {
    if (level === LEVELS.length) return unary();
    let a = expr(level + 1);
    while (LEVELS[level]!.includes(words[i]!.text) && words[i]!.kind === "sign") {
      const { text: op, line } = words[i++]!;
      a = { is: "binary", op, a, b: expr(level + 1), line };
    }
    return a;
  }
  function unary(): Expr {
    const { line, text } = words[i]!;
    if (accept("-") || accept("!")) return { is: "unary", op: text, a: unary(), line };
    let a: Expr;
    if (accept("(")) { a = expr(); expect(")"); }
    else if (words[i]!.kind === "number") a = { is: "number", value: Number(words[i++]!.text), line };
    else {
      const n = name();
      a = accept("(") ? { is: "call", name: n, args: many(")"), line } : { is: "name", name: n, line };
    }
    while (accept("[")) { a = { is: "item", list: a, index: expr(), line }; expect("]"); }
    return a;
  }
  function block(): Statement[] {
    const list: Statement[] = [];
    expect("{");
    while (!accept("}")) list.push(statement());
    return list;
  }
  function statement(): Statement {
    const { line } = words[i]!;
    if (accept("if")) {
      const test = expr(), then = block();
      return { is: "if", test, then, other: accept("else") ? (peek("if") ? [statement()] : block()) : [], line };
    }
    if (accept("while")) return { is: "while", test: expr(), body: block(), line };
    let s: Statement;
    if (accept("let")) { const n = name(); expect("="); s = { is: "let", name: n, value: expr(), line }; }
    else if (accept("return")) s = { is: "return", value: expr(), line };
    else {
      const target = expr();
      if (!accept("=")) s = { is: "do", value: target, line };
      else if (target.is === "name") s = { is: "set", name: target.name, value: expr(), line };
      else if (target.is === "item") s = { is: "store", list: target.list, index: target.index, value: expr(), line };
      else throw new Mistake("Only a name or a list item can go on the left of “=”", line);
    }
    accept(";");
    return s;
  }
  const functions: Func[] = [], main: Func = { name: "main", params: [], body: [], line: 1 };
  while (words[i]!.kind !== "end") {
    const { line } = words[i]!;
    if (!accept("fn")) { main.body.push(statement()); continue; }
    const f: Func = { name: name(), params: [], body: [], line };
    expect("(");
    while (!accept(")")) { if (f.params.length) expect(","); f.params.push(name()); }
    f.body = block();
    if (["main", "print", "list"].includes(f.name) || functions.some((g) => g.name === f.name)) throw new Mistake(`There is already a function called “${f.name}”`, line);
    functions.push(f);
  }
  return [main, ...functions];
}

// ---- 3. Write instructions -------------------------------------------------------------
const TEMP = ["t0", "t1", "t2", "t3", "t4", "t5", "t6"].map(reg);
const KEPT = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11"].map(reg); // variables live here
const [zero, ra, sp, a0, a7, heap] = ["zero", "ra", "sp", "a0", "a7", "gp"].map(reg) as [number, number, number, number, number, number];
export const MEMORY = 65536, LISTS_START = 4096;

export interface Program { words: number[]; lines: number[]; functions: { name: string; pc: number }[] }

export function compile(source: string): Program {
  const functions = parse(source), code: (Instruction & { line: number; label?: string })[] = [], labels = new Map<string, number>();
  let line = 1, unique = 0;
  const put = (op: string, rd: number, rs1: number, rs2: number, imm = 0, label?: string) => code.push({ op, rd, rs1, rs2, imm, line, label });
  const mark = (label: string) => labels.set(label, code.length * 4);
  const push = (r: number) => { put("addi", sp, sp, 0, -4); put("sw", 0, sp, r, 0); };
  const pop = (r: number) => { put("lw", r, sp, 0, 0); put("addi", sp, sp, 0, 4); };
  const number = (r: number, v: number) => {
    if (v >= -2048 && v < 2048) { put("addi", r, zero, 0, v); return; }
    const low = (v << 20) >> 20;
    put("lui", r, 0, 0, ((v - low) >>> 12) & 0xfffff);
    if (low) put("addi", r, r, 0, low);
  };

  put("lui", sp, 0, 0, MEMORY >> 12);          // the stack grows down from the top of memory
  put("lui", heap, 0, 0, LISTS_START >> 12);   // lists grow up from here
  functions.forEach((f) => {
    line = f.line;
    const names: string[] = [];
    const scopes: Map<string, number>[] = [];
    const find = (name: string) => {
      for (let k = scopes.length - 1; k >= 0; k--) { const r = scopes[k]!.get(name); if (r !== undefined) return r; }
      throw new Mistake(`There is no variable called “${name}”. Make it with “let ${name} = …”`, line);
    };
    const declare = (name: string) => {
      if (scopes.at(-1)!.has(name)) throw new Mistake(`“${name}” already exists. Drop the “let” to change it`, line);
      if (names.length === KEPT.length) throw new Mistake(`A function can have up to ${KEPT.length} variables`, line);
      const r = KEPT[names.length]!;
      names.push(name); scopes.at(-1)!.set(name, r);
      return r;
    };
    /** Work out `e` and leave the answer in register `into`, which is only written at the very end. TEMP[depth] and later are free. */
    const expr = (e: Expr, depth: number, into?: number): number => {
      line = e.line;
      const t = TEMP[depth], out = into ?? t;
      if (t === undefined || out === undefined) throw new Mistake("This line is too deeply nested. Split it up", line);
      switch (e.is) {
        case "number": number(out, e.value); break;
        case "name": { const r = find(e.name); if (into === undefined) return r; put("addi", out, r, 0, 0); break; }
        case "unary": {
          const a = expr(e.a, depth);
          line = e.line;
          if (e.op === "-") put("sub", out, zero, a); else put("sltiu", out, a, 0, 1);
          break;
        }
        case "binary": {
          if (e.op === "&&" || e.op === "||") { // the right side only runs if it matters
            const end = `skip${unique++}`;
            put("sltu", t, zero, expr(e.a, depth));
            put(e.op === "&&" ? "beq" : "bne", 0, t, zero, 0, end);
            put("sltu", t, zero, expr(e.b, depth));
            mark(end);
            if (out !== t) put("addi", out, t, 0, 0);
            break;
          }
          let a = expr(e.a, depth);
          // A call on the right could change nothing here: variables are private to each function.
          const b = expr(e.b, a === t ? depth + 1 : depth);
          line = e.line;
          const flip = e.op === ">" || e.op === "<=", [x, y] = flip ? [b, a] : [a, b];
          const op = { "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "rem", "<": "slt", ">": "slt", "<=": "slt", ">=": "slt", "==": "xor", "!=": "xor" }[e.op]!;
          put(op, out, x, y);
          if (e.op === "<=" || e.op === ">=") put("xori", out, out, 0, 1);
          if (e.op === "==") put("sltiu", out, out, 0, 1);
          if (e.op === "!=") put("sltu", out, zero, out);
          break;
        }
        case "item": address(e.list, e.index, depth); line = e.line; put("lw", out, t, 0, 0); break;
        case "call": {
          const g = functions.find((q) => q.name === e.name && q.name !== "main"), wants = e.name === "print" || e.name === "list" ? 1 : g?.params.length;
          if (wants === undefined) throw new Mistake(`There is no function called “${e.name}”`, line);
          if (wants !== e.args.length) throw new Mistake(`“${e.name}” needs ${wants} value${wants === 1 ? "" : "s"}, not ${e.args.length}`, line);
          if (wants > 7) throw new Mistake("A function can take up to 7 values", line);
          if (e.name === "list") {
            const size = expr(e.args[0]!, depth);
            put("slli", t, size, 0, 2);
            put("add", heap, heap, t);
            put("sub", out, heap, t);
            break;
          }
          if (e.name === "print") {
            expr(e.args[0]!, depth, a0);
            line = e.line;
            number(a7, 1); put("ecall", 0, 0, 0);
          } else {
            for (let k = 0; k < depth; k++) push(TEMP[k]!); // the function may use these registers
            if (e.args.length === 1) expr(e.args[0]!, 0, a0);
            else {
              e.args.forEach((a) => push(expr(a, 0)));
              for (let k = e.args.length - 1; k >= 0; k--) pop(a0 + k);
            }
            line = e.line;
            put("jal", ra, 0, 0, 0, "fn " + e.name);
            for (let k = depth - 1; k >= 0; k--) pop(TEMP[k]!);
          }
          if (out !== a0) put("addi", out, a0, 0, 0);
          break;
        }
      }
      return out;
    };
    /** Leave the place in memory of list[index] in TEMP[depth]. */
    const address = (list: Expr, index: Expr, depth: number) => {
      const t = TEMP[depth]!, a = expr(list, depth), next = a === t ? depth + 1 : depth, i = expr(index, next), u = TEMP[next];
      if (u === undefined) throw new Mistake("This line is too deeply nested. Split it up", line);
      put("slli", u, i, 0, 2);
      put("add", t, a, u);
    };
    const block = (list: Statement[]) => { scopes.push(new Map()); list.forEach(statement); scopes.pop(); };
    const branchIfFalse = (test: Expr, to: string) => { const r = expr(test, 0); line = test.line; put("beq", 0, r, zero, 0, to); };
    const statement = (s: Statement) => {
      line = s.line;
      switch (s.is) {
        case "let": { const v = expr(s.value, 0); line = s.line; const r = declare(s.name); // “let x = x” means the outer x
          put("addi", r, v, 0, 0); break; }
        case "set": { expr(s.value, 0, find(s.name)); break; }
        case "store": {
          address(s.list, s.index, 0);
          const v = expr(s.value, 1);
          line = s.line; put("sw", 0, TEMP[0]!, v, 0);
          break;
        }
        case "if": {
          const other = `else${unique}`, end = `end${unique++}`;
          branchIfFalse(s.test, other);
          block(s.then);
          if (s.other.length) put("jal", zero, 0, 0, 0, end);
          mark(other);
          block(s.other);
          mark(end);
          break;
        }
        case "while": {
          const top = `top${unique}`, end = `done${unique++}`;
          mark(top);
          branchIfFalse(s.test, end);
          block(s.body);
          line = s.line; put("jal", zero, 0, 0, 0, top);
          mark(end);
          break;
        }
        case "return":
          if (f.name === "main") throw new Mistake("“return” only works inside a function", line);
          expr(s.value, 0, a0); put("jal", zero, 0, 0, 0, "leave " + f.name);
          break;
        case "do": expr(s.value, 0); break;
      }
    };
    mark("fn " + f.name);
    // How many variables this function needs isn't known yet, so the opening is filled in afterwards.
    const body = code.length, isMain = f.name === "main";
    scopes.push(new Map());
    f.params.forEach((p, k) => put("addi", declare(p), a0 + k, 0, 0));
    f.body.forEach(statement);
    line = f.line;
    if (isMain) { number(a7, 10); put("ecall", 0, 0, 0); return; }
    put("addi", a0, zero, 0, 0);               // without a return, the answer is 0
    mark("leave " + f.name);
    const saved = [ra, ...KEPT.slice(0, names.length)], size = saved.length * 4;
    saved.forEach((r, k) => put("lw", r, sp, 0, k * 4));
    put("addi", sp, sp, 0, size);
    put("jalr", zero, ra, 0, 0);
    const opening = [{ op: "addi", rd: sp, rs1: sp, rs2: 0, imm: -size, line },
      ...saved.map((r, k) => ({ op: "sw", rd: 0, rs1: sp, rs2: r, imm: k * 4, line }))];
    code.splice(body, 0, ...opening);
    for (const [label, pc] of labels) if (pc >= body * 4 && label !== "fn " + f.name) labels.set(label, pc + opening.length * 4);
  });

  const words = code.map((c, k) => {
    const imm = c.label === undefined ? c.imm : labels.get(c.label)! - k * 4;
    if (c.op[0] === "b" && Math.abs(imm) > 4094) throw new Mistake("This block is too long for one jump. Split it into functions", c.line);
    return encode({ ...c, imm });
  });
  if (words.length * 4 > LISTS_START) throw new Mistake("The program is too long. It has to fit in 4 KB", 1);
  return { words, lines: code.map((c) => c.line), functions: functions.map((f) => ({ name: f.name, pc: labels.get("fn " + f.name)! })) };
}
