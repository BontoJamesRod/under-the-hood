# Under the hood

**Type a small program. Watch it become machine code and run through a processor.**

### [Try it in your browser](https://bontojamesrod.github.io/under-the-hood/)

![A sorting program beside its machine code, with instructions moving through the five stages of the processor](docs/sorting.gif)

Two things are built here from scratch: a compiler that turns a tiny language into real RISC-V machine code, and
the five-stage processor that runs it. Step through one clock tick at a time and see every instruction, register
and stack entry change.

## Things to try

- Run **Sorting** with forwarding shortcuts on, then off. It goes from 647 ticks to 1,314, because
  instructions have to wait for numbers that aren't saved yet.
- Run **Fibonacci** and watch the stack grow as the function calls itself.
- Point at a machine instruction to see which line of your program it came from.

## The language

```
fn add(a, b) { return a + b }

let numbers = list(3)
numbers[0] = 5
let i = 1
while i < 3 {
  numbers[i] = add(numbers[i - 1], i)
  if numbers[i] > 6 { print(numbers[i]) } else { print(0) }
  i = i + 1
}
```

Everything is a 32-bit whole number. Operators are `+ - * / %`, comparisons, `&&`, `||` and `!`.

## How it works

1. [src/compiler.ts](src/compiler.ts) splits the text into words, builds a tree, and writes instructions. Variables
   live in registers.
2. [src/riscv.ts](src/riscv.ts) packs them into real 32-bit RISC-V machine code (RV32IM).
3. [src/cpu.ts](src/cpu.ts) unpacks that code and runs it through Fetch, Decode, Execute, Memory and Write. It
   handles forwarding, waiting for memory, and throwing away wrong guesses after a jump.

## How I know it's right

- 2,000 random programs run on the processor, with and without shortcuts, and must print the same as a separate
  interpreter that never touches machine code. This caught a real bug: copying one variable into another could
  pick up a leftover value.
- The machine code was compared with [Capstone](https://www.capstone-engine.org/), an outside disassembler. All 125
  instructions matched, and a sample of them is kept in the tests.
- Small hand-worked cases check the exact number of ticks spent waiting and thrown away.

## What it simplifies

- Multiplying, dividing and reading memory each take one tick. On a real chip they are slower.
- It always guesses that a branch won't jump. Real processors predict much better.
- Up to 11 variables per function. A list item past the end is only caught if it falls outside memory.

## Run it

Needs Node 22 or newer.

```
npm install
npm run dev
npm test
```

Written in TypeScript with no libraries at run time.
