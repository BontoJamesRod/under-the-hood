export interface Example { name: string; code: string }

export const EXAMPLES: Example[] = [
  { name: "Count to five", code: `// Numbers live in registers, right inside the chip.
let i = 1
while i <= 5 {
  print(i)
  i = i + 1
}` },
  { name: "Fibonacci", code: `// A function that calls itself. Watch the stack grow.
fn fib(n) {
  if n < 2 { return n }
  return fib(n - 1) + fib(n - 2)
}

print(fib(7))` },
  { name: "Prime numbers", code: `// Cross out every multiple. What is left is prime.
let size = 30
let crossed = list(size)
let n = 2
while n < size {
  if !crossed[n] {
    print(n)
    let m = n * n
    while m < size {
      crossed[m] = 1
      m = m + n
    }
  }
  n = n + 1
}` },
  { name: "Sorting", code: `// Bubble sort: swap neighbours until nothing moves.
let a = list(6)
a[0] = 42  a[1] = 7  a[2] = 19
a[3] = 3   a[4] = 88 a[5] = 11

let end = 5
while end > 0 {
  let i = 0
  while i < end {
    if a[i] > a[i + 1] {
      let kept = a[i]
      a[i] = a[i + 1]
      a[i + 1] = kept
    }
    i = i + 1
  }
  end = end - 1
}

let k = 0
while k < 6 { print(a[k])  k = k + 1 }` },
];
