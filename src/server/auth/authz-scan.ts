// A source scanner for the authorization coverage tests (authz-coverage.test.ts). It reads
// TypeScript SOURCE TEXT (never imports the app code) and reports which entry points do not
// start with an auth gate. It lives next to the auth code so the rule and the code it guards are
// reviewed together. Test-only: nothing in the app imports it.

import ts from "typescript";

export interface EntryPoint {
  name: string;
  /** The function node, or null when the export is not a plain function (a re-export, a destructured handler). */
  node: ts.FunctionLikeDeclaration | null;
  kind: "function" | "other";
}

export function parse(source: string, fileName = "file.tsx"): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

const isExported = (n: ts.Node) =>
  ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (n: ts.Node) =>
  ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);

/**
 * Every runtime export of the file. Types and interfaces are skipped. Anything that is not a plain
 * function (`export const { GET } = handlers`, `export { a } from "./b"`, `export default someFn`)
 * comes back as kind "other", so a test can refuse it instead of silently skipping it.
 */
export function exportedEntryPoints(source: string, fileName?: string): EntryPoint[] {
  const sf = parse(source, fileName);
  const out: EntryPoint[] = [];
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && isExported(st)) {
      out.push({ name: isDefault(st) ? "default" : (st.name?.text ?? "default"), node: st, kind: "function" });
    } else if (ts.isVariableStatement(st) && isExported(st)) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        const isFn = init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
        if (ts.isIdentifier(d.name) && isFn) out.push({ name: d.name.text, node: init, kind: "function" });
        else out.push({ name: d.name.getText(sf), node: null, kind: "other" });
      }
    } else if (ts.isExportAssignment(st)) {
      out.push({ name: "default", node: null, kind: "other" });
    } else if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
      const names = st.exportClause && ts.isNamedExports(st.exportClause) ? st.exportClause.elements.filter((e) => !e.isTypeOnly).map((e) => e.name.text) : ["*"];
      for (const n of names) out.push({ name: n, node: null, kind: "other" });
    }
  }
  return out;
}

/** A default-exported function that is declared separately and exported by name: `export default Page`. */
export function resolveDefaultExport(source: string, fileName?: string): ts.FunctionLikeDeclaration | null {
  const sf = parse(source, fileName);
  const list = exportedEntryPoints(source, fileName);
  const direct = list.find((e) => e.name === "default" && e.node);
  if (direct?.node) return direct.node;
  for (const st of sf.statements) {
    if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
      const target = st.expression.text;
      for (const s of sf.statements) {
        if (ts.isFunctionDeclaration(s) && s.name?.text === target) return s;
      }
    }
  }
  return null;
}

/** The awaited calls in `node`, in source order: `await f(...)` gives "f". Nested functions count. */
export function awaitedCalls(node: ts.Node): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isAwaitExpression(n)) {
      const e = unwrap(n.expression);
      if (ts.isCallExpression(e)) out.push(calleeName(e));
      else out.push(`id:${e.getText()}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

function calleeName(call: ts.CallExpression): string {
  const c = call.expression;
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.getText();
  return "?";
}

/**
 * Does the function begin with an auth gate? The FIRST `await` in the function body (source order,
 * looking inside the `run(async () => { ... })` wrapper actions use) must be a call to one of
 * `gates`. An un-awaited `requireCtx()` (a promise nobody reads) does not count, and neither does
 * a gate that comes after other asynchronous work.
 */
export function startsWithGate(fn: ts.FunctionLikeDeclaration, gates: readonly string[]): boolean {
  const awaited = awaitedCalls(fn);
  return awaited.length > 0 && gates.includes(awaited[0]);
}

/**
 * For pages: the gate must come before any real work. The only awaits allowed before it are plain
 * values (`await searchParams`, `await params`: Promises Next hands the page), never a call.
 */
export function gateBeforeWork(fn: ts.FunctionLikeDeclaration, gates: readonly string[]): boolean {
  const awaited = awaitedCalls(fn);
  const i = awaited.findIndex((a) => gates.includes(a));
  return i >= 0 && awaited.slice(0, i).every((a) => a.startsWith("id:"));
}

/** True when `source` imports `name` from `moduleSpecifier` (so a local function of the same name cannot stand in for it). */
export function importsFrom(source: string, name: string, moduleSpecifier: string): boolean {
  const sf = parse(source);
  return sf.statements.some(
    (st) =>
      ts.isImportDeclaration(st) &&
      ts.isStringLiteral(st.moduleSpecifier) &&
      st.moduleSpecifier.text === moduleSpecifier &&
      !!st.importClause?.namedBindings &&
      ts.isNamedImports(st.importClause.namedBindings) &&
      st.importClause.namedBindings.elements.some((e) => (e.propertyName ?? e.name).text === name && e.name.text === name),
  );
}

/** True when the file starts with the "use server" directive. */
export function hasUseServer(source: string): boolean {
  const sf = parse(source);
  const first = sf.statements[0];
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server";
}

export interface Finding {
  name: string;
  problem: string;
}

/**
 * Check a file whose every export is an entry point (a "use server" actions file, a route file).
 * `allow` lists exports that need no gate, each with a reason (the reason is required so the list
 * reads as a decision, not a shrug). Returns one finding per problem.
 */
export function findUngated(
  source: string,
  opts: { gates: readonly string[]; gateModule: string; allow?: Record<string, string>; only?: (name: string) => boolean; fileName?: string },
): Finding[] {
  const findings: Finding[] = [];
  const allow = opts.allow ?? {};
  for (const [n, reason] of Object.entries(allow)) if (!reason.trim()) findings.push({ name: n, problem: "allowlist entry has no reason" });
  const imported = opts.gates.some((g) => importsFrom(source, g, opts.gateModule));
  const entries = exportedEntryPoints(source, opts.fileName).filter((e) => !opts.only || opts.only(e.name));
  const seen = new Set<string>();
  for (const e of entries) {
    seen.add(e.name);
    if (allow[e.name]) continue;
    if (e.kind !== "function" || !e.node) {
      findings.push({ name: e.name, problem: "exported but not a plain function: the scanner cannot see its gate (allowlist it with a reason or rewrite it)" });
    } else if (!imported) {
      findings.push({ name: e.name, problem: `no gate (${opts.gates.join(" / ")}) imported from ${opts.gateModule}` });
    } else if (!startsWithGate(e.node, opts.gates)) {
      findings.push({ name: e.name, problem: `does not start with \`await ${opts.gates.join("() / await ")}()\`` });
    }
  }
  for (const n of Object.keys(allow)) if (!seen.has(n)) findings.push({ name: n, problem: "allowlisted but no longer exported: remove it from the allowlist" });
  return findings;
}
