// Schemas for the data-only editor boundary. Engine checks still enforce media,
// clip-kind, revision, ordering and other state-dependent constraints.
import { EFFECTS } from "../ui/effects.js";
export const obj = (properties, required = [], description) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
  ...(description ? { description } : {}),
});
const s = (description) => ({ type: "string", description });
const n = (description) => ({ type: "number", description });
const b = (description) => ({ type: "boolean", description });
const choice = (values, description) => ({
  type: "string",
  enum: values,
  description,
});
const arr = (items, description, extra = {}) => ({
  type: "array",
  items,
  description,
  ...extra,
});
const nullable = (schema) => ({
  anyOf: [schema, { type: "null" }],
  description: schema.description + " Null clears the setting.",
});
const seconds = n("Seconds on the timeline, from zero.");
const id = s("Clip ID from frame_project_state (c_…).");
const track = {
  ...s("Timeline track: V for picture, T for text, A for audio; e.g. V1."),
  pattern: "^[VTA][0-9]+$",
};
const revision = {
  ...s(
    "Current rev returned by frame_project_state; reread after a stale-timeline error.",
  ),
  pattern: "^[0-9a-f]{16}$",
  minLength: 16,
  maxLength: 16,
};

const caption = obj(
  {
    size: n("Letter height as a fraction of frame height; default 0.055."),
    color: s("CSS text color; default #ffffff."),
    stroke: s("CSS outline color; default #000000."),
    strokeWidth: n("Outline width relative to letter height; default 0.14."),
    bg: nullable(s("CSS background color.")),
    weight: n("Font weight; default 800."),
    x: n("Horizontal center in frame fractions; default 0.5."),
    y: n("Vertical center in frame fractions; default 0.72."),
    maxWidth: n("Maximum line width in frame fractions; default 0.84."),
    uppercase: b("Convert text to capitals; default false."),
    font: s("CSS font family list."),
  },
  [],
  "Caption style; omitted values retain their current value.",
);
const grade = nullable(
  obj(
    Object.fromEntries(
      ["brightness", "contrast", "saturation"].map((k) => [
        k,
        n(`${k} multiplier; 1 is unchanged.`),
      ]),
    ),
    [],
    "Picture color multipliers.",
  ),
);
const pictureProps = {
  fit: choice(["cover", "contain"], "Fit picture to the output frame."),
  scale: n("Picture scale multiplier; 1 is unchanged."),
  x: n("Horizontal offset as a fraction of frame width."),
  y: n("Vertical offset as a fraction of frame height."),
  opacity: n("Opacity fraction; 0 transparent, 1 opaque."),
  volume: n("Audio amplitude multiplier; 1 original level."),
  muted: b("Mute the source audio."),
  grade,
  fadeIn: n("Fade-in duration in seconds."),
  fadeOut: n("Fade-out duration in seconds."),
};
const picture = obj(
  pictureProps,
  [],
  "Picture/audio style; omitted values retain their current value.",
);
// Graphics use normalized frame geometry and clip-local time. The engine also
// checks kind-specific prerequisites and ordered cue/keyframe times.
const graphicProps = {
  id: {
    ...s("Stable graphic node identifier, unique within its layer."),
    pattern: "^[\\w-]{1,64}$",
  },
  kind: choice(
    ["rect", "line", "text", "invader", "slider", "brand", "pixtext", "sprite"],
    "Graphic node kind.",
  ),
  ...Object.fromEntries(
    ["x", "y"].map((k) => [
      k,
      { ...n(k + " coordinate in frame fractions."), minimum: -2, maximum: 3 },
    ]),
  ),
  ...Object.fromEntries(
    ["w", "h", "radius", "lineWidth", "size", "shadow", "dash"].map((k) => [
      k,
      { ...n(k + " in frame fractions."), minimum: 0, maximum: 4 },
    ]),
  ),
  ...Object.fromEntries(
    ["at", "until", "highlightAt"].map((k) => [
      k,
      {
        ...n(k + " in seconds from effect start."),
        minimum: 0,
        maximum: 86400,
      },
    ]),
  ),
  ...Object.fromEntries(
    ["fade", "fadeOut", "speed", "phase", "value", "hz"].map((k) => [
      k,
      {
        ...n(
          k +
            "; fades are seconds, hz is cycles per second, other values are kind-specific.",
        ),
        minimum: 0,
        maximum: 100,
      },
    ]),
  ),
  ...Object.fromEntries(
    ["color", "fill", "fill2", "stroke", "accent", "edge", "eye"].map((k) => [
      k,
      { ...s(k + " as a six-digit hex color."), pattern: "^#[0-9a-fA-F]{6}$" },
    ]),
  ),
  text: { ...s("Graphic words."), maxLength: 2000 },
  font: choice(["sans", "serif", "mono"], "Graphic typeface."),
  align: choice(["left", "center", "right"], "Graphic text alignment."),
  weight: {
    enum: [400, 500, 600, 700, 800, "italic", "italic bold"],
    description: "Graphic font weight or italic style.",
  },
  reveal: choice(
    ["none", "type", "words", "wipe", "wipeup", "wipedown", "tiles"],
    "Text reveal style.",
  ),
  motion: choice(["none", "float"], "Built-in motion."),
  asset: s("Official brand or sprite asset key from the graphic catalog."),
  cues: arr(
    { ...n("Seconds from effect start."), minimum: 0, maximum: 86400 },
    "Ordered word reveal times.",
    { maxItems: 100 },
  ),
  anim: arr(
    obj(
      {
        t: {
          ...n("Seconds from effect start, ordered ascending."),
          minimum: 0,
          maximum: 86400,
        },
        e: choice(
          ["lin", "out", "in", "io", "back", "step"],
          "Ease into keyframe.",
        ),
        ...Object.fromEntries(
          Object.entries({
            x: [-3, 3],
            y: [-3, 3],
            s: [0, 20],
            a: [0, 1],
            r: [-100, 100],
            p: [0, 1],
          }).map(([k, [minimum, maximum]]) => [
            k,
            {
              ...n(
                {
                  x: "Horizontal frame offset.",
                  y: "Vertical frame offset.",
                  s: "Scale multiplier.",
                  a: "Opacity fraction.",
                  r: "Rotation in radians.",
                  p: "Reveal progress fraction.",
                }[k],
              ),
              minimum,
              maximum,
            },
          ]),
        ),
      },
      ["t"],
    ),
    "Ordered motion keyframes.",
    { maxItems: 64 },
  ),
  rows: arr(
    {
      ...s("Pixel row: dots, word characters or #."),
      maxLength: 64,
      pattern: "^[.\\w#]*$",
    },
    "Custom sprite rows.",
    { minItems: 1, maxItems: 64 },
  ),
  pal: {
    type: "object",
    additionalProperties: {
      type: "string",
      pattern: "^#[0-9a-fA-F]{6}$",
      description: "Six-digit hex color.",
    },
    description:
      "Sprite palette maps single characters to colors; engine limits to 16 entries.",
  },
  ...Object.fromEntries(
    ["spin", "from", "to", "pad"].map((k) => [
      k,
      n("Kind-specific " + k + " value; validated by the graphic engine."),
    ]),
  ),
};
graphicProps.tall = b("Use double-height sprite pixels.");
graphicProps.flip = b("Mirror sprite horizontally.");
const graphic = obj(
  graphicProps,
  ["id", "kind", "x", "y"],
  "Declarative graphic node.",
);
const patch = obj(
  Object.fromEntries(
    Object.entries(graphicProps).filter(([k]) => !["id", "kind"].includes(k)),
  ),
  [],
  "Partial existing graphic node; identity and kind remain unchanged.",
);
const listParams = {
  nodes: arr(graphic, "Graphic nodes with unique IDs.", { maxItems: 400 }),
  layers: arr(
    obj(
      {
        start: seconds,
        end: seconds,
        in: n("Clip source in-point in seconds."),
        opacity: n("Layer opacity fraction."),
        fadeIn: n("Fade-in seconds."),
        fadeOut: n("Fade-out seconds."),
        nodes: arr(graphic, "Graphic nodes in this layer."),
      },
      [],
    ),
    "Composited graphic layers; engine validates layer data.",
  ),
  jobs: arr(
    obj(
      {
        agent: s("Agent display name."),
        effect: s("Effect catalog name."),
        start: seconds,
        end: seconds,
        params: {
          type: "object",
          description:
            "Historical effect settings used for swarm display; not executable code.",
        },
      },
      [],
    ),
    "Effect edit-history jobs; normally generated by the engine.",
  ),
};
const paramSchema = (spec) =>
  spec.kind === "number"
    ? {
        ...n(spec.about),
        minimum: spec.min,
        maximum: spec.max,
        default: spec.default,
      }
    : spec.kind === "choice"
      ? { ...choice(spec.options, spec.about), default: spec.default }
      : spec.kind === "color"
        ? {
            ...s(spec.about),
            pattern: "^#[0-9a-fA-F]{6}$",
            default: spec.default,
          }
        : spec.kind === "list"
          ? listParams[spec.key]
          : { ...s(spec.about), default: spec.default };
const effectParams = Object.fromEntries(
  Object.entries(EFFECTS).map(([name, e]) => [
    name,
    obj(
      Object.fromEntries(
        Object.entries(e.params).map(([k, v]) => [
          k,
          paramSchema({ ...v, key: k }),
        ]),
      ),
      [],
      `${e.label || name} settings; omitted settings use catalog defaults.`,
    ),
  ]),
);
// Swarm jobs are historical effect records, not a second executable language.
const swarmJob = listParams.jobs.items;
swarmJob.properties.op = s("Operation recorded in edit history.");
swarmJob.properties.clock = s("Recorded wall-clock display string.");
swarmJob.properties.log = arr(
  obj(
    {
      k: choice(
        ["heard", "placed", "matte", "face", "frames", "edit"],
        "Recorded step kind.",
      ),
      s: s("Recorded history text."),
    },
    ["k", "s"],
  ),
  "Recorded steps displayed by the swarm.",
);
swarmJob.properties.params = {
  anyOf: Object.entries(effectParams)
    .filter(([name]) => name !== "agent_swarm")
    .map(([, schema]) => schema),
  description:
    "Historical settings of the recorded effect, using its catalog fields.",
};
const params = {
  anyOf: Object.values(effectParams),
  description:
    "Settings for the selected effect; engine checks the matching effect catalog and graphic node data.",
};
const effectNames = Object.keys(EFFECTS).filter((k) => !EFFECTS[k].hidden);
const effectBranches = (legacyAlias = false) =>
  effectNames.map((effect) => ({
    properties: { params: effectParams[effect] },
    anyOf: [
      {
        properties: {
          effect: {
            const: effect,
            description: "Effect whose settings are validated here.",
          },
        },
        required: ["effect"],
      },
      ...(legacyAlias
        ? [
            {
              properties: {
                type: {
                  const: effect,
                  description:
                    "Legacy effect alias whose settings are validated here.",
                },
              },
              required: ["type"],
            },
          ]
        : []),
    ],
  }));
const step = (type, props = {}, required = []) =>
  obj({ type: { const: type, description: "Workflow step kind." }, ...props }, [
    "type",
    ...required,
  ]);
const pacing = {
  style: choice(
    ["natural", "tight", "aggressive"],
    "Pause-cut preset; default tight.",
  ),
  keep: {
    ...n("Total seconds of air retained per cut; overrides preset."),
    minimum: -120,
    maximum: 120,
  },
  min_silence: {
    ...n("Minimum pause in seconds; overrides preset."),
    minimum: -120,
    maximum: 120,
  },
  threshold_db: {
    ...n("Audio threshold in dB; omit for measured automatic threshold."),
    minimum: -120,
    maximum: 120,
  },
};
export const WORKFLOW_SCHEMA = obj(
  {
    name: {
      ...s(
        "Command name without slash; 2–48 lowercase letters, digits or underscores; start with a letter.",
      ),
      pattern: "^[a-z][a-z0-9_]{1,47}$",
    },
    description: {
      ...s("What this reusable sequence does."),
      minLength: 1,
      maxLength: 500,
    },
    instructions: {
      ...s("Optional instructions for future agents; not executable code."),
      maxLength: 4000,
    },
    steps: arr(
      {
        oneOf: [
          step("assemble"),
          step("cut_deadspace", pacing),
          step(
            "caption_style",
            {
              style: caption,
              target: choice(
                ["all", "selected"],
                "Default all; selected requires a clip ID at run time.",
              ),
            },
            ["style"],
          ),
          step(
            "picture_style",
            {
              style: picture,
              target: choice(
                ["all", "selected"],
                "Default all; selected requires a clip ID at run time.",
              ),
            },
            ["style"],
          ),
          {
            ...step(
              "effect",
              {
                effect: choice(effectNames, "Installed effect identifier."),
                params,
                duration: {
                  ...n(
                    "Effect duration in seconds, starting at timeline zero.",
                  ),
                  exclusiveMinimum: 0,
                  maximum: 300,
                },
              },
              ["effect", "duration"],
            ),
            oneOf: effectBranches(),
          },
          step("click_on_cuts", {
            sound: {
              anyOf: [
                { const: "mouse_click" },
                obj(
                  {
                    pack: {
                      ...s("Saved audio pack ID."),
                      pattern: "^[a-z0-9][a-z0-9-]{0,63}$",
                    },
                    item: {
                      ...s("Saved audio pack item ID."),
                      pattern: "^[a-z0-9][a-z0-9-]{0,63}$",
                    },
                  },
                  ["pack", "item"],
                ),
              ],
              description: "Default mouse_click, or a saved pack/item pair.",
            },
            volume: {
              ...n("Click amplitude multiplier; default 0.5."),
              minimum: 0,
              maximum: 2,
            },
            source_track: {
              ...s(
                "Video track whose contiguous cuts receive clicks; default V1.",
              ),
              pattern: "^V[1-9][0-9]*$",
            },
            track: {
              ...s("Audio track for clicks; default A3."),
              pattern: "^A[1-9][0-9]*$",
            },
          }),
        ],
      },
      "Ordered data steps; each run is one undo batch.",
      { minItems: 1, maxItems: 32 },
    ),
    version: {
      type: "integer",
      description:
        "Read-back version; saving uses expected_version, not this field.",
    },
    updatedAt: s("Read-back timestamp; regenerated when saved."),
  },
  ["name", "description", "steps"],
  'Private reusable workflow. Example: {"name":"my_cut","description":"Assemble footage","steps":[{"type":"assemble"}]}',
);
const move = nullable(
  arr(
    obj(
      {
        t: { ...n("Seconds from clip start, ordered ascending."), minimum: 0 },
        x: {
          ...n("Horizontal offset in frame fractions."),
          minimum: -3,
          maximum: 3,
        },
        y: {
          ...n("Vertical offset in frame fractions."),
          minimum: -3,
          maximum: 3,
        },
        e: choice(
          ["lin", "out", "in", "io"],
          "Ease into this keyframe; default lin.",
        ),
      },
      ["t"],
    ),
    "Ordered picture-motion keyframes.",
    { minItems: 1, maxItems: 16 },
  ),
);
const clipProps = {
  ...pictureProps,
  start: seconds,
  in: n("Source in-point in seconds."),
  out: n("Source out-point in seconds."),
  track,
  speed: n("Playback speed multiplier, clamped by engine to 0.25–4."),
  label: s("Human-readable clip label."),
  duration: n("Duration in seconds for text, image or effect clips."),
  text: s("Caption words."),
  style: caption,
  params,
  source: {
    ...s("Video track read by an effect; default V1."),
    pattern: "^V[0-9]+$",
  },
  move,
  key: nullable(
    obj(
      {
        color: s("Chroma-key CSS color; default #00ff00."),
        similarity: n("Chroma similarity; default 0.3."),
        blend: n("Chroma blend; default 0.08."),
      },
      [],
      "Chroma-key settings.",
    ),
  ),
};
const meta = {
  why: s("Reason shown in the edit history."),
  agent: s("Agent name recorded in history."),
  ripple: {
    anyOf: [{ type: "boolean" }, { const: "track" }],
    description:
      "Ripple following clips; default follows magnetic-track settings; track restricts deletion ripple.",
  },
};
const op = (name, props = {}, required = []) =>
  obj(
    {
      op: { const: name, description: "Editing operation." },
      ...meta,
      ...props,
    },
    ["op", ...required],
  );
const pickProps = (keys) =>
  Object.fromEntries(keys.map((key) => [key, clipProps[key]]));
const addClipProps = pickProps([
  "start",
  "in",
  "out",
  "track",
  "speed",
  "volume",
  "muted",
  "fit",
  "scale",
  "x",
  "y",
  "opacity",
  "fadeIn",
  "fadeOut",
  "label",
  "duration",
  "grade",
  "key",
  "move",
]);
const addTextProps = pickProps([
  "text",
  "style",
  "start",
  "in",
  "out",
  "duration",
  "track",
  "speed",
  "opacity",
  "fadeIn",
  "fadeOut",
  "label",
]);
const addEffectProps = pickProps([
  "start",
  "duration",
  "track",
  "source",
  "params",
  "opacity",
  "fadeIn",
  "fadeOut",
  "label",
]);
export const OP_SCHEMA = {
  oneOf: [
    op(
      "add_clip",
      { asset: s("Imported asset ID from project state."), ...addClipProps },
      ["asset"],
    ),
    op("add_text", addTextProps, ["text"]),
    op("update_clip", { id, ...clipProps }, ["id"]),
    {
      ...op(
        "add_effect",
        {
          ...addEffectProps,
          effect: choice(effectNames, "Installed effect identifier."),
          type: choice(effectNames, "Legacy alias for effect."),
          params,
        },
        ["start"],
      ),
      oneOf: effectBranches(true),
    },
    op(
      "patch_graphic",
      {
        id,
        node_id: s("Existing graphic node ID from effect params.nodes."),
        patch,
      },
      ["id", "node_id", "patch"],
    ),
    op(
      "trim_clip",
      {
        id,
        by: {
          ...n("Seconds removed from the clip on the timeline."),
          minimum: 0,
        },
        edge: choice(["start", "end"], "Edge to trim; default end."),
      },
      ["id", "by"],
    ),
    {
      ...op(
        "extend_clip",
        {
          id,
          by: {
            ...n(
              "Timeline seconds to extend; omit when all or to_end is true.",
            ),
            minimum: 0,
          },
          edge: choice(["start", "end"], "Edge to extend; default end."),
          all: b("Use all remaining source footage."),
          to_end: b("Alias for all."),
        },
        ["id"],
      ),
      anyOf: [
        { required: ["by"] },
        {
          properties: {
            all: {
              const: true,
              description: "Use all remaining source footage.",
            },
          },
          required: ["all"],
        },
        {
          properties: {
            to_end: {
              const: true,
              description: "Use all remaining source footage (legacy alias).",
            },
          },
          required: ["to_end"],
        },
      ],
    },
    {
      ...op(
        "slip_clip",
        {
          id,
          by: n("Source-second offset; positive selects later footage."),
          in: n("Absolute source in-point in seconds; overrides by."),
        },
        ["id"],
      ),
      anyOf: [{ required: ["by"] }, { required: ["in"] }],
    },
    op("split_clip", { id, at: seconds }, ["id", "at"]),
    {
      ...op(
        "delete_clip",
        { id, ids: arr(id, "Clip IDs; overrides id.", { minItems: 1 }) },
        [],
      ),
      anyOf: [{ required: ["id"] }, { required: ["ids"] }],
    },
    op(
      "cut_range",
      {
        from: seconds,
        to: seconds,
        track,
        tracks: arr(track, "Tracks to cut; default all tracks."),
      },
      ["from", "to"],
    ),
    op(
      "remove_silences",
      {
        ...pacing,
        track,
        pad: n("Legacy half of keep, in seconds."),
        dry_run: b("Report cuts without changing clips."),
      },
      [],
    ),
    op("set_project", {
      name: s("Project display name."),
      aspect: choice(
        ["9:16", "16:9", "1:1", "4:5", "4:3"],
        "Output aspect ratio.",
      ),
      fps: n("Frames per second; engine clamps to 12–60."),
      magnetic: b("Pack magnetic tracks when true."),
    }),
  ],
  description:
    "Supported manual operations; source, timing and clip-kind constraints are checked against project state.",
};
const action = (name, props = {}, required = []) =>
  obj(
    {
      test_context: {
        const: "automated-ui-check",
        description:
          "Automated UI attribution marker; omitted for manual interaction.",
      },
      t: seconds,
      clip: id,
      prompt_job: obj(
        {
          id: s("Claimed prompt job ID."),
          client: s("Client owning the prompt claim."),
        },
        ["id", "client"],
        "Existing prompt claim for canvas execution.",
      ),
      action: { const: name, description: "Studio action." },
      ...props,
    },
    ["action", ...required],
  );
export const EDITOR_SCHEMA = {
  oneOf: [
    action(
      "ops",
      {
        ops: arr(
          OP_SCHEMA,
          "Operations applied in order; preflighted against a copy before mutation.",
          { minItems: 1, maxItems: 100 },
        ),
        surface: choice(
          ["canvas", "timeline", "inspector"],
          "UI origin for history attribution.",
        ),
      },
      ["ops"],
    ),
    ...["undo", "redo", "pause", "resume"].map((k) => action(k)),
    action(
      "revert_revision",
      { id: s("Revision ID from project revision history.") },
      ["id"],
    ),
    action("cutout", { asset: s("Imported video asset ID.") }, ["asset"]),
    action("workflow_list"),
    action(
      "workflow_save",
      {
        workflow: WORKFLOW_SCHEMA,
        expected_version: {
          type: "integer",
          minimum: 0,
          description:
            "0 for new; current version from frame_list_workflows for updates.",
        },
      },
      ["workflow", "expected_version"],
    ),
    action(
      "workflow_run",
      {
        name: s("Command name from frame_list_workflows without slash."),
        selected: id,
      },
      ["name"],
    ),
    action(
      "prompt",
      {
        text: {
          ...s(
            "Saved slash command, e.g. /cut_deadspace; arbitrary prompts are not supported here.",
          ),
          pattern: "^/",
        },
        clip: id,
      },
      ["text"],
    ),
  ],
  description:
    'Studio request. Example: {"action":"ops","ops":[{"op":"split_clip","id":"c_example","at":1.5}]}',
};

// The deployed hosted workflow engine predates click_on_cuts. Describe its
// actual language without adding a step the deployed engine cannot execute.
export const LEGACY_WORKFLOW_SCHEMA = {
  ...WORKFLOW_SCHEMA,
  properties: {
    ...WORKFLOW_SCHEMA.properties,
    steps: {
      ...WORKFLOW_SCHEMA.properties.steps,
      items: {
        oneOf: WORKFLOW_SCHEMA.properties.steps.items.oneOf.filter(
          (branch) => branch.properties.type.const !== "click_on_cuts",
        ),
      },
    },
  },
};
const LEGACY_EDITOR_SCHEMA = {
  ...EDITOR_SCHEMA,
  oneOf: EDITOR_SCHEMA.oneOf.map((branch) =>
    branch.properties.action.const === "workflow_save"
      ? {
          ...branch,
          properties: {
            ...branch.properties,
            workflow: LEGACY_WORKFLOW_SCHEMA,
          },
        }
      : branch,
  ),
};

// Small validator for the JSON Schema keywords used at this boundary; no coercion.
export function validateSchema(
  schema,
  value,
  where = "arguments",
  root = schema,
) {
  if (schema.$ref) {
    const target = root.$defs?.[schema.$ref.replace("#/$defs/", "")];
    if (!target) throw new Error("Unresolved schema reference " + schema.$ref);
    return validateSchema(target, value, where, root);
  }
  const fail = (message) => {
    throw new Error(`${where}: ${message}`);
  };
  for (const keyword of ["oneOf", "anyOf"])
    if (schema[keyword]) {
      let matches = 0;
      for (const branch of schema[keyword])
        try {
          validateSchema(branch, value, where, root);
          matches++;
        } catch {}
      if (!matches || (keyword === "oneOf" && matches !== 1))
        fail(`does not match ${keyword} request shapes`);
    }
  if (Object.hasOwn(schema, "const") && value !== schema.const)
    fail(`expected ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value))
    fail(`use one of ${schema.enum.join(", ")}`);
  if (schema.type) {
    const valid = {
      object:
        value !== null && typeof value === "object" && !Array.isArray(value),
      array: Array.isArray(value),
      string: typeof value === "string",
      boolean: typeof value === "boolean",
      number: typeof value === "number" && Number.isFinite(value),
      integer: Number.isSafeInteger(value),
      null: value === null,
    };
    if (!valid[schema.type]) fail(`expected ${schema.type}`);
  }
  if (typeof value === "string") {
    if (
      value.length < (schema.minLength ?? 0) ||
      value.length > (schema.maxLength ?? Infinity)
    )
      fail("invalid text length");
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      fail("invalid text format");
  }
  if (typeof value === "number") {
    if (
      value < (schema.minimum ?? -Infinity) ||
      value > (schema.maximum ?? Infinity) ||
      (schema.exclusiveMinimum !== undefined &&
        value <= schema.exclusiveMinimum)
    )
      fail("number outside supported range");
  }
  if (Array.isArray(value)) {
    if (
      value.length < (schema.minItems ?? 0) ||
      value.length > (schema.maxItems ?? Infinity)
    )
      fail("invalid item count");
    if (schema.items)
      value.forEach((v, i) =>
        validateSchema(schema.items, v, `${where}[${i}]`, root),
      );
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const k of schema.required || [])
      if (!Object.hasOwn(value, k)) fail(`Missing ${k}`);
    for (const [k, v] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties || {}, k)) {
        if (schema.additionalProperties === false)
          fail(`Unexpected argument "${k}"`);
      } else validateSchema(schema.properties[k], v, `${where}.${k}`, root);
      if (
        !Object.hasOwn(schema.properties || {}, k) &&
        schema.additionalProperties &&
        typeof schema.additionalProperties === "object"
      )
        validateSchema(schema.additionalProperties, v, `${where}.${k}`, root);
    }
  }
}

// Keep large reusable shapes once per tool, with only reachable definitions.
export function compactSchema(input) {
  const candidates = {
    caption,
    picture,
    grade,
    params,
    move,
    graphic,
    patch,
    workflow: WORKFLOW_SCHEMA,
    legacyWorkflow: LEGACY_WORKFLOW_SCHEMA,
    operation: OP_SCHEMA,
    ...Object.fromEntries(
      Object.entries(effectParams).map(([k, v]) => ["effect_" + k, v]),
    ),
  };
  const names = new Map(Object.entries(candidates).map(([k, v]) => [v, k])),
    defs = {};
  function walk(v, inline = false) {
    if (!v || typeof v !== "object") return v;
    if (!inline && names.has(v)) {
      const name = names.get(v);
      if (!defs[name]) {
        defs[name] = {};
        defs[name] = walk(v, true);
      }
      return { $ref: "#/$defs/" + name, description: v.description };
    }
    if (Array.isArray(v)) return v.map((x) => walk(x));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
  }
  const result = walk(input, true);
  return { ...result, ...(Object.keys(defs).length ? { $defs: defs } : {}) };
}

const inputDescriptions = {
  limit:
    "Maximum results; footage defaults to 25, events to 50; see schema bounds.",
  footage_ids:
    "Footage IDs from frame_list_footage; 1–12 ready library entries.",
  skill: "Installed skill name from frame_list_skills.",
  track:
    "Destination track; V1–V3 picture, A1–A3 audio, T1–T3 text where permitted. Omitted uses the tool default.",
  start: "Timeline start in seconds; omitted when adding appends to the track.",
  source_in: "Source in-point in seconds; default 0.",
  source_out: "Source out-point in seconds; default end of asset.",
  muted:
    "Mute source audio; omitted preserves current value (new clips default false).",
  volume: "Audio amplitude multiplier, 0–4; 1 original level.",
  seconds:
    "Seconds to trim, extend or slip; slip may be negative to select earlier footage.",
  edge: "Clip edge to change; default end.",
  at: "Timeline split time in seconds; must lie strictly inside the clip.",
  close_gap: "Close the removed clip gap; default true. Undo restores it.",
  speed: "Playback speed multiplier, 0.25–4; 1 original speed.",
  fit: "cover fills the frame; contain preserves the entire picture.",
  scale: "Picture scale multiplier, 0.1–4.",
  x: "Horizontal offset as a fraction of output frame width; -1–1.",
  y: "Vertical position as a frame fraction; see bounds (caption center or picture offset).",
  fade_in: "Fade-in duration in seconds, 0–5.",
  fade_out: "Fade-out duration in seconds, 0–5.",
  text: "Caption words; 1–200 characters. Use a newline for a line break.",
  duration: "Duration in timeline seconds; greater than zero.",
  position: "Caption position preset; default bottom; y overrides it.",
  size: "Letter height as a fraction of output frame height; default 0.055.",
  style: "Pause-cut preset; default tight. Requires measured source audio.",
  time: "Timeline time in seconds; default 0.",
  times: "Up to four timeline times in seconds; overrides time.",
  quality:
    "draft is half resolution; final is full resolution (default). Preview approval precedes final export.",
  job_id:
    "Job ID returned by frame_render_start; use it to poll the same export.",
  cursor: "Opaque next_cursor from frame_events; omit for the first page.",
  expected_digest:
    "Digest returned by frame_list_skills for the selected version; rejects changed instructions.",
  media_id:
    "Identifier returned by authenticated /media staging; API clients only.",
  expected_rev:
    "Current rev from frame_project_state; reread after a stale-timeline error.",
  request:
    "Supported studio action and its fields; examples are included in the request schema.",
  workflow:
    "Versioned data-only workflow; list existing definitions before saving.",
  expected_version:
    "0 for new definitions; current version from frame_list_workflows when updating.",
  name: "Saved command name from frame_list_workflows, without the leading slash.",
  selected:
    "Selected clip ID from frame_project_state, required when a step targets selected.",
  // Hosted-only inputs are decorated when this module is integrated in that runtime.
  package_id:
    "Production package ID from frame_list_production_packages or frame_import_drive_package.",
  offset: "Zero-based asset-list offset for package pagination; default 0.",
  asset_id:
    "Asset ID from project state or frame_read_production_package, as required by this tool.",
  asset_ids:
    "Editable asset IDs from frame_read_production_package; 1–12 entries.",
  source:
    "Explicit Google Drive file/folder URL or file ID selected by the owner.",
  max_bytes:
    "Maximum permitted upload size in bytes; limited by server upload policy.",
  filename: "Original upload filename, including a supported media extension.",
  label: "Human-readable footage label.",
  query: "Words matched in footage name, label or transcript.",
  video: "Footage video label used to narrow the library.",
  project_id: "Project ID from frame_create_project or frame_list_projects.",
  clip_id: "Clip ID from frame_project_state.",
};
const workflowTitles = {
  frame_list_workflows: "List saved workflows",
  frame_save_workflow: "Save workflow",
  frame_run_workflow: "Run workflow",
};
const toolGuidance = {
  frame_save_workflow:
    "Save an explicitly requested private reusable data sequence. List definitions first; use expected_version 0 for new or the current listed version for updates. Supported steps and examples are in workflow. Do not save project-specific corrections without owner intent.",
  frame_run_workflow:
    "Run a saved data sequence as one undoable timeline batch. Read frame_project_state and pass its current rev; choose a command from frame_list_workflows. selected is needed when a step targets a selected clip.",

  frame_list_projects:
    "List existing projects in this workspace. To resume, choose the requested project_id and call frame_project_state; keep that project for revisions.",
  frame_list_skills:
    "List installed instruction/media packages and versions. Read instructions with frame_read_skill; import packaged media with frame_import_skill_media. Executable saved sequences are listed separately by frame_list_workflows.",
  frame_list_workflows:
    "List saved executable data sequences, command names, current versions and steps. Use the current version when updating a definition; read project rev before running it. Generated instruction packages may also appear in frame_list_skills.",
  frame_studio:
    "Open the current project studio for playback and review. This is a preview, not an exported MP4. After approval or an explicit export request, call frame_render_start then poll frame_render_status for the completed download.",
  frame_preview_video:
    "Make a temporary playable review preview. This is not the final MP4 export. After approval or an explicit export request, call frame_render_start then poll frame_render_status.",
};
export function enhanceTools(tools, { legacyWorkflows = false } = {}) {
  return tools.map((tool) => {
    const properties = Object.fromEntries(
      Object.entries(tool.inputSchema.properties || {}).map(([key, value]) => {
        const schema =
          key === "request" && tool.name === "frame_editor_action"
            ? legacyWorkflows
              ? LEGACY_EDITOR_SCHEMA
              : EDITOR_SCHEMA
            : key === "workflow" && tool.name === "frame_save_workflow"
              ? legacyWorkflows
                ? LEGACY_WORKFLOW_SCHEMA
                : WORKFLOW_SCHEMA
              : key === "expected_rev"
                ? { ...value, ...revision }
                : value;
        const description = schema.description || inputDescriptions[key];
        if (!description)
          throw new Error(`Missing input documentation: ${tool.name}.${key}`);
        return [key, { ...schema, description }];
      }),
    );
    // Every item is independently documented, including primitive array elements.
    function describeItems(v) {
      if (!v || typeof v !== "object") return;
      if (v.items && !v.items.description)
        v.items = {
          ...v.items,
          description: "One " + (v.description || "list item"),
        };
      for (const child of Object.values(v))
        if (child && typeof child === "object") describeItems(child);
    }
    const schema = { ...tool.inputSchema, properties };
    describeItems(schema);
    const destructive = new Set([
      "frame_delete_clip",
      "frame_trim_clip",
      "frame_cut_silences",
      "frame_fit_to_picture",
      "frame_undo",
      "frame_redo",
      "frame_editor_action",
      "frame_run_workflow",
      "frame_render_cancel",
    ]);
    return {
      ...tool,
      ...(workflowTitles[tool.name]
        ? { title: workflowTitles[tool.name] }
        : {}),
      ...(toolGuidance[tool.name]
        ? { description: toolGuidance[tool.name] }
        : {}),
      inputSchema: compactSchema(schema),
      annotations: {
        ...tool.annotations,
        ...(workflowTitles[tool.name]
          ? { title: workflowTitles[tool.name] }
          : {}),
        ...(tool.name === "frame_import_drive_package"
          ? { openWorldHint: true }
          : {}),
        ...(destructive.has(tool.name)
          ? {
              readOnlyHint: false,
              destructiveHint: true,
              idempotentHint: tool.name === "frame_render_cancel",
            }
          : {}),
      },
    };
  });
}

export const JOURNEY_GUIDANCE = `Choose an existing edit with frame_list_projects then frame_project_state; keep its project_id for revisions. Create a project only for a new edit. Discover installed instruction/media packages with frame_list_skills and frame_read_skill. Saved executable data sequences are frame_list_workflows; frame_run_workflow requires the current project rev and runs one undo batch. Saving requires explicit user intent, expected_version 0 for new or the listed current version for updates. Workflows also generate instruction packages, so a saved workflow may appear in both lists.
Review playback with frame_studio or frame_preview_video and inspect frames with frame_preview. These are previews, not final MP4 exports. After the user approves the preview or explicitly requests export, call frame_render_start with quality final. Keep the returned job_id and poll frame_render_status until completed or failed. Share only the completed job's download link, which expires; reread status for a fresh link. On failure, report its error, fix the stated prerequisite, and start a new job only when appropriate. Never claim completion from a started job or preview.`;

export function setupGuidance({
  hosted = false,
  publicUrl,
  uploadLimits,
} = {}) {
  if (!hosted)
    return "New installation: follow docs/REMOTE-STUDIO.md to run frame remote in an isolated root and connect its public /mcp URL in the AI host. This single-owner mode has no cloud signup. The owner approves the OAuth connection using the code shown on their own local approvals page. Never request passwords in chat. Import footage already present in the owner library; this mode does not advertise a hosted upload tool.";
  return `Getting access: this FRAME Cloud release requires an account provisioned by the FRAME service owner; there is no verified public self-service signup URL. If the user has no account, direct them to the service owner for access. Connect ${publicUrl}/mcp as a custom MCP connector in a compatible AI host, then sign in on FRAME's OAuth page with the provisioned account email and password. Never ask for their password in chat or a code on an operator's computer. New footage: call frame_upload_footage for a private upload page; explain ${uploadLimits || "that upload limits are shown on the upload page before selecting files"} before choosing footage, then call frame_list_footage until the upload is ready. Accounts do not share footage, projects, exports or personal workflows.`;
}
