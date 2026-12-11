// Inspect generated MCP schemas or a captured tools/list JSON; never execute tools.
import fs from "node:fs";
import { TOOLS } from "../src/remote-studio.js";
import { enhanceTools } from "../src/remote-schemas.js";
const args = process.argv.slice(2),
  file = args.find((a) => !a.startsWith("--"));
let tools = TOOLS;
if (file) {
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  tools = Array.isArray(value) ? value : value.tools || value.result?.tools;
  if (!Array.isArray(tools)) throw Error("Expected tools/list JSON");
}
if (args.includes("--hosted"))
  tools = enhanceTools(tools, { legacyWorkflows: true });
let topLevel = 0,
  topMissing = 0,
  nested = 0;
const missing = [],
  unresolved = [],
  openObjects = [];
for (const tool of tools) {
  const root = tool.inputSchema;
  for (const [key, value] of Object.entries(root.properties || {})) {
    topLevel++;
    if (!value.description) {
      topMissing++;
      missing.push(tool.name + "." + key);
    }
  }
  function visit(schema, at, seen = new Set()) {
    if (schema.$ref) {
      const key = schema.$ref.replace("#/$defs/", "");
      if (!root.$defs?.[key]) unresolved.push(at);
      else if (!seen.has(key))
        visit(root.$defs[key], at, new Set([...seen, key]));
      return;
    }
    if (
      schema.type === "object" &&
      !schema.properties &&
      (schema.additionalProperties === undefined ||
        schema.additionalProperties === true)
    )
      openObjects.push(at);
    for (const [key, value] of Object.entries(schema.properties || {})) {
      nested++;
      if (!value.description) missing.push(at + "." + key);
      visit(value, at + "." + key, seen);
    }
    if (schema.items) visit(schema.items, at + "[]", seen);
    for (const k of ["oneOf", "anyOf", "allOf"])
      for (const [i, branch] of (schema[k] || []).entries())
        visit(branch, at + ":" + k + "[" + i + "]", seen);
    if (
      schema.additionalProperties &&
      typeof schema.additionalProperties === "object"
    )
      visit(schema.additionalProperties, at + ".*", seen);
  }
  visit(root, tool.name);
}
const report = {
  tools: tools.length,
  topLevelInputs: topLevel,
  topLevelMissing: topMissing,
  expandedPropertyOccurrences: nested,
  missingDescriptions: [...new Set(missing)],
  unresolvedReferences: unresolved,
  openObjects: [...new Set(openObjects)],
  serializedBytes: Buffer.byteLength(JSON.stringify(tools)),
};
console.log(JSON.stringify(report, null, 2));
if (missing.length || unresolved.length) process.exitCode = 1;
