// Seeded replacement for Math.random (mulberry32), with a call counter.
// The game uses plain Math.random(); both the oracle and the fast port draw from this in tests.
const realRandom = Math.random;
let calls = 0;

export function installSeed(seed) {
  let a = seed >>> 0;
  calls = 0;
  Math.random = () => {
    calls++;
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function restoreRandom() {
  Math.random = realRandom;
}

export function randomCalls() {
  return calls;
}
