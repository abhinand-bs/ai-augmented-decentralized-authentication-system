// Hand-calculated SUS and Wilcoxon cases, shared by sus.test.mjs and render.mjs.
// SCORER TEST DATA, NOT PARTICIPANT RESULTS.
// Each "by hand" line: odd items (a-1), even items (5-a), sum x 2.5.
export const VECTORS = [
  { answers: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3], byHand: 'odd 5x2=10, even 5x2=10, 20 x 2.5', expected: 50 },
  { answers: [5, 1, 5, 1, 5, 1, 5, 1, 5, 1], byHand: 'odd 5x4=20, even 5x4=20, 40 x 2.5', expected: 100 },
  { answers: [1, 5, 1, 5, 1, 5, 1, 5, 1, 5], byHand: 'odd 5x0=0, even 5x0=0, 0 x 2.5', expected: 0 },
  { answers: [4, 2, 4, 1, 5, 2, 4, 1, 4, 2], byHand: 'odd 3+3+4+3+3=16, even 3+4+3+4+3=17, 33 x 2.5', expected: 82.5 },
  { answers: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5], byHand: 'odd 5x4=20, even 5x0=0, 20 x 2.5', expected: 50 },
  { answers: [2, 4, 3, 3, 2, 4, 3, 2, 2, 4], byHand: 'odd 1+2+1+2+1=7, even 1+2+1+3+1=8, 15 x 2.5', expected: 37.5 },
];
export const INVALID = [
  { answers: [3, 3, 3, 3, 3, 3, 3, 3, 3], why: '9 answers' },
  { answers: [3, 3, 3, 3, 3, 3, 3, 3, 3, 0], why: 'answer 0' },
  { answers: [3, 3, 3, 3, 3, 3, 3, 3, 3, 6], why: 'answer 6' },
  { answers: [3, 3, 3, 3, 3, 3, 3, 3, 3, 2.5], why: 'answer 2.5' },
];
export const WILCOXON = [
  { a: [2, 3, 4, 5, 6], b: [1, 1, 1, 1, 1], byHand: 'd=1..5 all positive: W+=15, W-=0; 2 of 32 sign patterns as extreme', wPlus: 15, wMinus: 0, p: 0.0625 },
  { a: [1, 2, 3], b: [1, 1, 1], byHand: 'zero dropped, d=1,2: W+=3; 2 of 4 patterns', wPlus: 3, wMinus: 0, p: 0.5 },
  { a: [2, 1, 4], b: [1, 2, 2], byHand: 'd=1,-1,2, ranks 1.5,1.5,3: W+=4.5, W-=1.5; 6 of 8 patterns', wPlus: 4.5, wMinus: 1.5, p: 0.75 },
];
