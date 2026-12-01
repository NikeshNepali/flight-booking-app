/**
 * ⚠️ INTENTIONAL CI FAILURE — demonstration only. Do not merge.
 *
 * Breaks "Lint, typecheck and build" (ESLint: unused variable; TypeScript: a string assigned
 * to a number) and, because the Docker image compiles the backend, "Docker images build" too.
 * Nothing imports this file, so the running app is unaffected. Delete it to make CI green.
 */

// ESLint error: @typescript-eslint/no-unused-vars
const unusedDemoValue = 'never used';

// TypeScript error TS2322: Type 'string' is not assignable to type 'number'.
export const demoFlightDurationMinutes: number = 'two hours and thirty minutes';
