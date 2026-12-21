import process from 'node:process';

// Both runners accept named tests with synchronous or asynchronous callbacks.
/** @typedef {() => void | Promise<void>} Callback */
const runner = process.env.VITEST ? await import('vitest') : await import('node:test');

/** @type {(name: string, callback: Callback) => void} */
export const test = runner.test;
/** @type {(callback: Callback) => void} */
export const before = 'beforeAll' in runner ? runner.beforeAll : runner.before;
/** @type {(callback: Callback) => void} */
export const after = 'afterAll' in runner ? runner.afterAll : runner.after;
