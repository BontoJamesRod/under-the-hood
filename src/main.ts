import "./style.css";
import { LISTS_START, MEMORY, Mistake, compile, type Program } from "./compiler";
import { Cpu, STAGES, type Flight } from "./cpu";
import { EXAMPLES } from "./examples";
import { REGISTERS, reg, text } from "./riscv";

const $ = <T extends Element = HTMLButtonElement>(id: string) => document.getElementById(id) as unknown as T;
function make(tag: string, className = "", content = "") {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.textContent = content;
  return e;
}
const hex = (n: number, digits: number) => (n >>> 0).toString(16).padStart(digits, "0");
const LIMIT = 2_000_000, WIDTH = 18, ROWS = 14;

const code = $<HTMLTextAreaElement>("code"), example = $<HTMLSelectElement>("example");
let program: Program | null = null, cpu: Cpu, recent: Flight[] = [], before = new Int32Array(32);
let running = false, owed = 0, rows: HTMLElement[] = [];

function build() {
  pause();
  $("mistake").textContent = "";
  try { program = compile(code.value); } catch (e) {
    if (!(e instanceof Mistake)) throw e;
    program = null;
    $("mistake").textContent = `Line ${e.line}: ${e.message}.`;
    drawSource([], e.line);
  }
  for (const e of document.querySelectorAll(".line, .panel:not(:first-child), .wide")) e.classList.toggle("stale", !program);
  for (const id of ["run", "step", "finish", "reset"]) $(id).disabled = !program;
  if (!program) return;
  $("size").textContent = `${program.words.length} instructions`;
  const starts = new Map(program.functions.map((f) => [f.pc, f.name]));
  reset();
  rows = [];
  $("listing").replaceChildren(...program.words.flatMap((w, i) => {
    const row = make("div", "ins"), out: HTMLElement[] = [row];
    row.append(make("span", "pc", hex(i * 4, 3)), make("span", "word", hex(w, 8)), make("span", "asm", text(cpuText(i), i * 4)));
    row.onpointerenter = () => { if (!running) drawSource([program!.lines[i]!]); };
    row.onpointerleave = () => draw();
    rows.push(row);
    if (starts.has(i * 4)) out.unshift(make("div", "fn", starts.get(i * 4) === "main" ? "start" : `fn ${starts.get(i * 4)}`));
    return out;
  }));
  draw();
}
const cpuText = (i: number) => cpu.instruction(i);

function reset() {
  cpu = new Cpu(program!.words, $<HTMLInputElement>("shortcuts").checked);
  recent = []; before = cpu.registers.slice();
}

function tick() {
  if (cpu.halted || cpu.ticks >= LIMIT) return;
  before = cpu.registers.slice();
  cpu.tick();
  const fresh = cpu.line[0];
  if (fresh && fresh !== recent.at(-1)) recent.push(fresh);
  if (recent.length > ROWS) recent.shift();
}

function pause() { running = false; $("run").textContent = "Run"; }

function drawSource(lines: number[], wrong = 0) {
  $("under").replaceChildren(...code.value.split("\n").map((t, i) => {
    const e = make("span", i + 1 === wrong ? "wrong" : lines.includes(i + 1) ? "on" : "", t || " ");
    return e;
  }));
}

function draw() {
  if (!program) return;
  const p = program, stage = new Map<number, number>();
  cpu.line.forEach((f, s) => { if (f) stage.set(f.pc / 4, s); });
  $("stages").replaceChildren(...STAGES.map((name, s) => {
    const f = cpu.line[s], box = make("div", `stage s${s}${f ? "" : " empty"}`);
    box.append(make("b", "", name), make("span", "asm", f ? text(f.ins, f.pc) : cpu.ticks ? "nothing" : ""), make("small", "", f ? `line ${p.lines[f.pc / 4]}` : " "));
    return box;
  }));
  const inExecute = cpu.line[2] ?? cpu.line[3];
  drawSource(cpu.trouble ? [] : inExecute ? [p.lines[inExecute.pc / 4]!] : [], cpu.trouble ? p.lines[cpu.trouble.pc / 4] : 0);
  rows.forEach((r, i) => { const s = stage.get(i); r.className = `ins${s === undefined ? "" : ` in s${s}`}`; });
  if (inExecute && !cpu.halted) {
    const box = $("listing"), row = rows[inExecute.pc / 4]!; // scroll the listing only, never the page
    if (row.offsetTop < box.scrollTop + 30 || row.offsetTop > box.scrollTop + box.clientHeight - 60) box.scrollTop = row.offsetTop - box.clientHeight / 2;
  }
  $("output").textContent = cpu.output.length ? cpu.output.slice(-200).join("  ") : "Nothing yet";
  $("output").className = cpu.output.length ? "" : "none";
  $("note").textContent = cpu.trouble ? `Stopped on line ${p.lines[cpu.trouble.pc / 4]}. ${cpu.trouble.message}.`
    : cpu.halted ? `Finished: ${cpu.finished.toLocaleString("en")} instructions in ${cpu.ticks.toLocaleString("en")} ticks.`
    : cpu.ticks >= LIMIT ? "Stopped after 2 million ticks. Is there a loop that never ends?"
    : cpu.note || (cpu.ticks ? " " : "Press Run, or go one tick at a time.");
  $("counts").textContent = cpu.ticks ? `${cpu.ticks.toLocaleString("en")} ticks, ${cpu.finished.toLocaleString("en")} instructions finished, ${cpu.waits.toLocaleString("en")} ticks spent waiting, ${cpu.dropped.toLocaleString("en")} wrong guesses thrown away` : "Nothing has run yet.";

  const used = REGISTERS.map((name, i) => ({ name, i, v: cpu.registers[i]! })).filter(({ i, v }) => i && (v || before[i]));
  $("registers").replaceChildren(...used.map(({ name, i, v }) => {
    const cell = make("div", `cell${before[i] !== v ? " new" : ""}`);
    cell.append(make("small", "", name), make("span", "", String(v)));
    return cell;
  }));
  const top = cpu.registers[reg("gp")]!, sp = cpu.registers[reg("sp")]!, cells: [string, number][] = [];
  for (let a = LISTS_START; a < Math.min(top, LISTS_START + 160); a += 4) cells.push([`list ${(a - LISTS_START) / 4}`, cpu.memory[a / 4]!]);
  if (sp) for (let a = Math.max(sp, MEMORY - 160); a < MEMORY; a += 4) cells.push([`stack ${(MEMORY - a) / 4}`, cpu.memory[a / 4]!]);
  $("memory").replaceChildren(...(cells.length ? cells.map(([n, v]) => { const c = make("div", "cell"); c.append(make("small", "", n), make("span", "", String(v))); return c; }) : [make("p", "soft", "None. Lists and function calls use it.")]));
  drawStairs();
}

function drawStairs() {
  const end = Math.max(WIDTH, cpu.ticks), start = end - WIDTH + 1, table = $("stairs"), head = make("tr");
  head.append(make("th", "", "Tick"), ...Array.from({ length: WIDTH }, (_, k) => make("th", "t", String(start + k))));
  const body = recent.map((f) => {
    const row = make("tr", f.dropped ? "dropped" : ""), name = make("th", "asm", text(f.ins, f.pc));
    row.append(name);
    for (let t = start; t <= end; t++) {
      const s = f.history[t - f.born], prev = f.history[t - f.born - 1], cell = make("td");
      if (s !== undefined) {
        const box = make("span", `s${s}${s === prev ? " wait" : ""}`, STAGES[s]![0]);
        box.title = `Tick ${t}: ${STAGES[s]}${s === prev ? ", waiting" : ""}${f.dropped ? ", thrown away" : ""}`;
        cell.append(box);
      }
      row.append(cell);
    }
    return row;
  });
  while (body.length < ROWS) { const r = make("tr"); r.append(make("th", "asm", " ")); body.push(r); }
  table.replaceChildren(head, ...body);
  // On a narrow screen, keep the newest ticks in view.
  const box = table.parentElement!, newest = Math.min(cpu.ticks, WIDTH) / WIDTH;
  box.scrollLeft = (box.scrollWidth - box.clientWidth) * newest;
}

$("run").onclick = () => {
  if (running) { pause(); return; }
  if (cpu.halted || cpu.ticks >= LIMIT) reset();
  running = true; owed = 1; $("run").textContent = "Pause";
};
$("step").onclick = () => { pause(); tick(); draw(); };
$("finish").onclick = () => { pause(); while (!cpu.halted && cpu.ticks < LIMIT) tick(); draw(); };
$("reset").onclick = () => { pause(); reset(); draw(); };
$("shortcuts").addEventListener("change", () => { if (program) { pause(); reset(); draw(); } });
code.oninput = () => { example.value = ""; build(); };
code.onscroll = () => { const u = $("under"); u.scrollTop = code.scrollTop; u.scrollLeft = code.scrollLeft; };
example.append(...EXAMPLES.map((e) => new Option(e.name, e.name)), Object.assign(new Option("Your own", ""), { hidden: true }));
example.onchange = () => { code.value = EXAMPLES.find((e) => e.name === example.value)!.code; code.scrollTop = 0; build(); };

code.value = EXAMPLES[0]!.code;
build();
let last = 0;
function frame(now: number) {
  const passed = Math.min(100, now - last);
  last = now;
  if (running) {
    owed += passed / 1000 * 400 ** ($<HTMLInputElement>("speed").valueAsNumber / 100); // 1 to 400 ticks a second
    if (owed >= 1) {
      for (; owed >= 1; owed--) tick();
      if (cpu.halted || cpu.ticks >= LIMIT) pause();
      draw();
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
