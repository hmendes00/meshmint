/**
 * The result envelope every MeshMint check and builder report carries, next to
 * its own fields. Agents can read any command the same way:
 * - ok: for a check, whether it passed. A builder that returns at all built its
 *   output, so ok is true and any missed target is a warning; --strict turns
 *   those warnings into errors where a command supports it.
 * - checked: what this run verified.
 * - unchecked: what it did not verify, why, and how to enable it.
 * - warnings: inputs or targets that had no effect or were not met.
 * No silent success: a no-op input, a skipped item or a missed target is
 * always a warning or ok:false, never just absent.
 */
export type OutcomeWarning={code:string;path:string;message:string};
export type Unchecked={area:string;reason:string;enable?:string};
export type Outcome={ok:boolean;checked:string[];unchecked:Unchecked[];warnings:OutcomeWarning[]};
export function outcome(o:Partial<Outcome>&{ok:boolean}):Outcome{
 return {ok:o.ok,checked:o.checked??[],unchecked:o.unchecked??[],warnings:o.warnings??[]};
}
