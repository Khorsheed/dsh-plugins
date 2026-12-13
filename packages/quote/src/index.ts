/**
 * Quote-anything (引用任意内容), host entry. This is a pure UI plugin: the empty
 * apply keeps the package visible to the loader and client discovery. Chat
 * quotation and optional side conversations belong to the official plugins;
 * this package adds its selection, attribution, formula and copy enhancements
 * without a host Remote or a second conversation store.
 *
 * @module @khorsheed/dsh-quote
 */

export * from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'quote'

/** Host plugin body — no host-side behavior for this UI plugin. */
export function apply(): void {}
