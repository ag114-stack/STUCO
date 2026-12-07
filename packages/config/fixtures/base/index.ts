import { double } from "./util.ts";
export const answer: number = double(21);
const list: number[] = [1];
// noUncheckedIndexedAccess: indexing yields number | undefined.
export const first: number | undefined = list[0];
