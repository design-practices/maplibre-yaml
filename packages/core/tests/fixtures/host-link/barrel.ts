// A barrel the entry imports: it re-exports shared's names, a let among them.
export { reassigned as viaBarrel } from "./shared";
export * from "./shared";
