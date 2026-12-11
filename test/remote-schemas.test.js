import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  TOOLS,
  INSTRUCTIONS,
  createRemoteStudio,
} from "../src/remote-studio.js";
import { validateSchema, enhanceTools } from "../src/remote-schemas.js";
import { createWorkflows } from "../src/workflows.js";
export function auditTools(tools) {
  const missing = [];
  let inputs = 0;
  for (const tool of tools) {
    const root = tool.inputSchema;
    function visit(schema, at, seen = new Set()) {
      if (schema.$ref) {
        assert.match(schema.$ref, /^#\/\$defs\//);
        const key = schema.$ref.slice(8);
        assert.ok(root.$defs?.[key], at + " unresolved " + schema.$ref);
        if (!seen.has(key)) visit(root.$defs[key], at, new Set([...seen, key]));
        return;
      }
      for (const [key, value] of Object.entries(schema.properties || {})) {
        inputs++;
        if (!value.description?.trim()) missing.push(at + "." + key);
        visit(value, at + "." + key, seen);
      }
      if (schema.items) {
        assert.ok(schema.items.description, at + " items description");
        visit(schema.items, at + "[]", seen);
      }
      for (const k of ["oneOf", "anyOf", "allOf"])
        for (const branch of schema[k] || []) visit(branch, at, seen);
      if (
        schema.additionalProperties &&
        typeof schema.additionalProperties === "object"
      )
        visit(schema.additionalProperties, at + ".*", seen);
    }
    visit(root, tool.name);
  }
  return { inputs, missing };
}
const check = (name, args) =>
  validateSchema(TOOLS.find((t) => t.name === name).inputSchema, args);
const editor = (request) =>
  check("frame_editor_action", {
    project_id: "p_test",
    expected_rev: "0123456789abcdef",
    request,
  });
test("advertised schemas document nested properties, items and references", () => {
  const audit = auditTools(TOOLS);
  assert.deepEqual(audit.missing, []);
  assert.ok(audit.inputs > 108);
  assert.match(INSTRUCTIONS, /frame_list_projects then frame_project_state/);
  assert.match(INSTRUCTIONS, /completed or failed/);
  assert.equal(
    TOOLS.find((t) => t.name === "frame_undo").annotations.destructiveHint,
    true,
  );
});
test("explicit editor shapes preserve effect aliases and studio metadata and reject guesses", () => {
  for (const request of [
    {
      action: "ops",
      test_context: "automated-ui-check",
      surface: "canvas",
      ops: [{ op: "update_clip", id: "c_test", out: 2 }],
    },
    {
      action: "ops",
      ops: [
        { op: "add_effect", type: "impact_frame", start: 0, duration: 0.2 },
      ],
    },
    { action: "prompt", text: "/cut_deadspace", t: 1, clip: "c_test" },
    { action: "undo" },
    { action: "ops", ops: [{ op: "extend_clip", id: "c_test", all: true }] },
  ])
    assert.doesNotThrow(() => editor(request));
  for (const request of [
    { action: "guess" },
    { action: "ops", ops: [] },
    { action: "ops", ops: [{ op: "split_clip", id: "c_test" }] },
    {
      action: "ops",
      ops: [{ op: "update_clip", id: "c_test", style: { made_up: true } }],
    },
    { action: "ops", ops: [{ op: "slip_clip", id: "c_test" }] },
    { action: "ops", ops: [{ op: "delete_clip" }] },
    { action: "ops", ops: [{ op: "extend_clip", id: "c_test", all: false }] },
    {
      action: "ops",
      ops: [{ op: "add_effect", effect: "invented", start: 0 }],
    },
    {
      action: "ops",
      ops: [
        {
          op: "patch_graphic",
          id: "c_test",
          node_id: "n",
          patch: { kind: "text" },
        },
      ],
    },
  ])
    assert.throws(() => editor(request));
});
test("workflow schema and direct persistence agree, including read-back versions", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "frame-schema-"));
  try {
    const store = createWorkflows({ dir }),
      workflow = {
        name: "my_cut",
        description: "Assemble and pace",
        steps: [
          { type: "assemble" },
          { type: "cut_deadspace", style: "natural" },
          { type: "caption_style", style: { size: 0.05 }, target: "selected" },
        ],
      };
    check("frame_save_workflow", { workflow, expected_version: 0 });
    const saved = store.save(workflow, 0);
    check("frame_save_workflow", { workflow: saved, expected_version: 1 });
    assert.equal(store.save(saved, 1).version, 2);
    for (const steps of [
      [{ type: "exec" }],
      [{ type: "assemble", command: "ignored?" }],
      [{ type: "caption_style", style: { size: "huge" } }],
      [{ type: "click_on_cuts", volume: 3 }],
      [{ type: "effect", effect: "invented", duration: 1 }],
    ]) {
      assert.throws(() =>
        check("frame_save_workflow", {
          workflow: { ...workflow, steps },
          expected_version: 0,
        }),
      );
      assert.throws(() => store.save({ ...workflow, steps }, 2));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("tools/list over HTTP exposes the validated definitions; malformed writes never reach engine", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "frame-schema-http-"));
  let calls = 0;
  const server = createRemoteStudio({
    root,
    publicUrl: "http://127.0.0.1",
    token: "x".repeat(32),
    callEngine: async () => {
      calls++;
      throw Error("Unexpected engine call");
    },
    readProject: () => null,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const rpc = async (method, params) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/mcp`, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + "x".repeat(32),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await r.json()).result;
  };
  try {
    const list = await rpc("tools/list", {});
    assert.deepEqual(list.tools, JSON.parse(JSON.stringify(TOOLS)));
    assert.deepEqual(auditTools(list.tools).missing, []);
    const bad = await rpc("tools/call", {
      name: "frame_editor_action",
      arguments: {
        project_id: "p_test",
        expected_rev: "0123456789abcdef",
        request: { action: "ops", ops: [{ op: "split_clip" }] },
      },
    });
    assert.equal(bad.isError, true);
    assert.equal(calls, 0);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("hosted cancellation annotation is explicit and preserves tool membership", () => {
  const tools = enhanceTools([
    {
      name: "frame_render_cancel",
      inputSchema: {
        type: "object",
        properties: { job_id: { type: "string" } },
        required: ["job_id"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
  ]);
  assert.equal(tools[0].annotations.destructiveHint, true);
  assert.equal(tools[0].annotations.readOnlyHint, false);
});

test("all 41 captured hosted tools are documented without adding unsupported steps", () => {
  const original = JSON.parse(
    fs.readFileSync(
      new URL("./fixtures/aura-hosted-tools.json", import.meta.url),
    ),
  );
  const props = original.flatMap((t) =>
    Object.values(t.inputSchema.properties),
  );
  assert.equal(original.length, 41);
  assert.equal(props.length, 108);
  assert.equal(props.filter((p) => !p.description).length, 60);
  const generated = enhanceTools(original, { legacyWorkflows: true });
  assert.deepEqual(
    generated.map((t) => t.name),
    original.map((t) => t.name),
  );
  assert.deepEqual(auditTools(generated).missing, []);
  assert.equal(
    generated.find((t) => t.name === "frame_list_workflows").title,
    "List saved workflows",
  );
  assert.equal(
    generated.find((t) => t.name === "frame_import_drive_package").annotations
      .openWorldHint,
    true,
  );
  const save = generated.find(
    (t) => t.name === "frame_save_workflow",
  ).inputSchema;
  assert.throws(() =>
    validateSchema(save, {
      workflow: {
        name: "not_supported",
        description: "No invented hosted capability",
        steps: [{ type: "click_on_cuts" }],
      },
      expected_version: 0,
    }),
  );
  assert.doesNotThrow(() =>
    validateSchema(save, {
      workflow: {
        name: "my_cut",
        description: "Supported hosted sequence",
        steps: [
          { type: "assemble" },
          { type: "cut_deadspace", style: "natural" },
        ],
      },
      expected_version: 0,
    }),
  );
});

test("blank revisions cannot bypass optimistic edit guards", () => {
  for (const name of ["frame_editor_action", "frame_run_workflow"])
    for (const expected_rev of ["", "stale", "0".repeat(17)])
      assert.throws(() =>
        check(name, {
          project_id: "p_test",
          expected_rev,
          ...(name === "frame_editor_action"
            ? { request: { action: "undo" } }
            : { name: "cut_deadspace" }),
        }),
      );
});
