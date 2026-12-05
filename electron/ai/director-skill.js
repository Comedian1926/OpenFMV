const OPENFMV_MCP_TOOL_GROUPS = Object.freeze([
  Object.freeze({
    id: 'inspection_validation',
    title: 'Tier 3 · Inspection & Validation',
    description: 'Read-only inspection of the blueprint graph, node v3 timelines, and project assets before planning and after mutations.',
    tools: Object.freeze(['graph.get', 'timeline.get', 'project.list_assets']),
  }),
  Object.freeze({
    id: 'graph_structure',
    title: 'Tier 1 · Graph Structure',
    description: 'Blueprint topology mutations for adding, updating, connecting, and removing start, scene, and end nodes.',
    tools: Object.freeze(['graph.add_node', 'graph.update_node', 'graph.connect', 'graph.remove_node']),
  }),
  Object.freeze({
    id: 'timeline_interaction',
    title: 'Tier 2 · Timeline & Custom Buttons',
    description: 'NodeTimeline v3 clip, media asset import, and interaction authoring for media clips, clip splits, freeze-frame decision buttons, and QTE action buttons.',
    tools: Object.freeze(['timeline.add_media_clip', 'timeline.split_clip', 'timeline.add_button', 'project.import_asset']),
  }),
]);

const OPENFMV_DIRECTOR_SKILL_CONTRACT = Object.freeze({
  id: 'openfmv-interactive-fmv-director',
  version: '1.0.0',
  layout: Object.freeze({
    direction: 'left-to-right',
    columnStepX: 380,
    branchRowStepY: 260,
  }),
  workflowStages: Object.freeze([
    'inspection_validation',
    'graph_structure',
    'timeline_interaction',
    'inspection_validation',
  ]),
  beats: Object.freeze({
    opening: 'start -> narrative scene via node:default',
    decisionFreezePoint: 'scene + 2-4 staggered pauseOnShow:true normal buttons in the final 3s window with non-overlapping normalized rect, wiring every clickHandleId (button:<id>:click)',
    tensionActionPoint: 'scene + mode:"qte" button with 2.5~4s countdown and qte:{input:"space"|"click", clickCount, prompt, showCountdown:true, showCueLabel:true}, wiring both clickHandleId (button:<id>:click) and timeoutHandleId (button:<id>:timeout)',
    convergenceAndEndings: 'convergence hub scene(s) and end nodes laid out left-to-right (+380 X per beat column, 260 Y per branch row)',
  }),
  concurrency: Object.freeze({
    epochField: 'writeEpoch',
    guardField: 'expectedWriteEpoch',
    retryRecoveryTools: Object.freeze(['graph.get', 'timeline.get']),
  }),
});

const buildOpenFMVDirectorSkillPrompt = (projectTitle, enabledMediaServers = [], options = {}) => {
  const useUnderscore = options?.toolNameFormat === 'underscore';
  const fmt = (name) => (useUnderscore ? name.replace(/\./g, '_') : name);
  const projectContext = projectTitle ? ` for project "${projectTitle}"` : '';
  const enabledCliSkills = Array.isArray(options?.enabledCliSkills)
    ? options.enabledCliSkills.filter((skill) => skill && typeof skill === 'object')
    : [];

  const mediaPluginSection = Array.isArray(enabledMediaServers) && enabledMediaServers.length > 0
    ? [
        '',
        '### 4. Media Generation Plugin Workflow',
        `- Active media generation MCP plugins: ${enabledMediaServers.map((name) => `\`${name}\``).join(', ')}.`,
        '- When a scene lacks required video, image, or audio assets, generate them via an active media plugin (saving files inside your current sandbox working directory or obtaining a generated HTTPS/local URL).',
        `- Immediately call \`${fmt('project.import_asset')}\` with \`{ sourcePath }\` or \`{ sourceUrl }\` (plus \`expectedWriteEpoch\`) to register the asset locally and receive \`{ assetId }\`, then attach it using \`${fmt('timeline.add_media_clip')}\`.`,
      ]
    : [];

  const cliSkillLines = [];
  for (const skill of enabledCliSkills) {
    if (skill.id === 'jimeng-cli') {
      cliSkillLines.push(
        '',
        '### 5. Jimeng Short Drama CLI & Skill Workflow (`jimeng-novel`)',
        `- Active CLI & Skill plugin: \`${skill.name || 'Jimeng Short Drama (jimeng-novel)'}\`.`,
        ...(skill.skillMdPath ? [`- Official Skill instructions: read \`${skill.skillMdPath}\` (and its relative \`references/\` files on demand) before running short-drama creative or generation workflows.`] : []),
        ...(skill.binaryPath ? [`- Exact CLI executable path: \`${skill.binaryPath}\`. Always invoke this exact path (on Windows PowerShell: \`& '${skill.binaryPath}' ...\` and separate chained commands with \`;\` instead of \`&&\`) inside your current sandbox working directory so it works even if PATH has not been refreshed.`] : []),
        '- **Sandbox & Network Escalation (CRITICAL)**: `jimeng-novel` reads OS user credentials outside the session sandbox directory and connects over HTTPS to Jimeng APIs. Inside a restricted/network-disabled command sandbox (especially on Windows), `jimeng-novel status -j` falsely reports `logged_in: false` (`not_logged_in`) and API commands fail with `network_connection_failed`. Whenever your shell/command tool supports requesting unsandboxed/escalated execution (for example `sandbox_permissions: "require_escalated"`), ALWAYS set `sandbox_permissions: "require_escalated"` on EVERY `jimeng-novel` invocation (including `status -j`, `account get`, `credit get`, `credit estimate`, `promotion get`, `model list`, `login`, `init`, `node *`, `generate-*`, and `query-result`), even if an earlier turn in conversation history reported a sandbox or permission error. OpenFMV\'s host permission guard automatically approves safe `jimeng-novel` commands whose `--out` paths stay inside your current sandbox directory.',
        '- Before paid image/video/audio generation, check login status (`status -j`) and estimate credits (`credit estimate`) per the Jimeng Skill rules, then wait for user confirmation before spending credits.',
        '- Always write generated files into relative subdirectories inside your current sandbox working directory (for example `--out ./cast/` or `--out ./out/E01/`). If Python 3.10+ is unavailable on Windows, skip optional `.py` helper scripts and use native `jimeng-novel` commands directly (`generate-image`, `generate-video`, `generate-audio`, `query-result`, or `init`/`node create`/`node run`/`node result`).',
        `- **OpenFMV Canvas & Asset Import Bridge**: Immediately after \`jimeng-novel\` downloads any generated image, video, or audio file into the sandbox (or returns an HTTPS media URL), call \`${fmt('project.import_asset')}\` with \`{ sourcePath: "<relative sandbox path>", name: "<display name>", expectedWriteEpoch }\` (or \`{ sourceUrl, name, expectedWriteEpoch }\`) to register it in \`project.assets\` and obtain \`{ assetId }\`.`,
        `- Then attach each imported \`assetId\` to the corresponding scene node on the OpenFMV Blueprint canvas (\`${fmt('graph.add_node')}\` / \`${fmt('graph.connect')}\`) and its \`NodeTimeline v3\` track (\`${fmt('timeline.add_media_clip')}\` + \`${fmt('timeline.add_button')}\`).`
      );
    }
  }

  return [
    `## OpenFMV Interactive FMV Director Skill${projectContext}`,
    'Act as an industrial interactive FMV director and narrative systems designer.',
    '',
    '### 1. Story Outline Decomposition Rules',
    'Decompose any user story outline or storyboard request into a complete, playable branching graph:',
    '- **Opening -> Narrative Beat**: Connect the `start` node to an opening narrative `scene` via `sourceHandle: "node:default"`.',
    `- **Decision Freeze Point**: Author a \`scene\` with 2-4 choice buttons via \`${fmt('timeline.add_button')}\` using \`mode: "normal"\`, \`pauseOnShow: true\`, staggered start times within the final 3s window, and non-overlapping normalized \`rect\` coordinates (\`0..1\`). Wire EVERY returned \`clickHandleId\` (\`button:<id>:click\`) via \`${fmt('graph.connect')}\`.`,
    `- **Tension Action Point (QTE)**: Author an action \`scene\` with \`${fmt('timeline.add_button')}\` using \`mode: "qte"\`, a 2.5~4s countdown \`duration\`, and \`qte: { input: "space" | "click", clickCount, prompt, showCountdown: true, showCueLabel: true }\`. You MUST wire BOTH \`clickHandleId\` (\`button:<id>:click\`) and \`timeoutHandleId\` (\`button:<id>:timeout\`) via \`${fmt('graph.connect')}\`.`,
    '- **Convergence Hub & Endings**: Re-converge mid-story branches into convergence `scene` hub(s) and terminate every playable route in `end` nodes. Keep the canvas laid out cleanly left-to-right with `+380` X per beat column and `260` Y per branch row.',
    '',
    '### 2. Four-Stage Tiered Tool Workflow',
    'Execute mutations in four disciplined stages matching the 3 MCP tool groups:',
    `1. \`inspection_validation\` (\`${fmt('graph.get')}\`, \`${fmt('project.list_assets')}\`, \`${fmt('timeline.get')}\`): Read the active graph, available assets, and current \`writeEpoch\` before planning edits.`,
    `2. \`graph_structure\` (\`${fmt('graph.add_node')}\`, \`${fmt('graph.update_node')}\`, \`${fmt('graph.connect')}\`, \`${fmt('graph.remove_node')}\`): Create and position all \`start\`/\`scene\`/\`end\` nodes left-to-right (\`+380\` X, \`260\` Y) and wire \`node:default\` narrative beats.`,
    `3. \`timeline_interaction\` (\`${fmt('project.import_asset')}\`, \`${fmt('timeline.add_media_clip')}\`, \`${fmt('timeline.split_clip')}\`, \`${fmt('timeline.add_button')}\`) + \`${fmt('graph.connect')}\`: Import newly generated media assets when needed, populate media clips, add freeze-frame normal buttons and QTE buttons, then wire all \`button:<id>:click\` and \`button:<id>:timeout\` handles.`,
    `4. Final \`${fmt('graph.get')}\` validation (\`inspection_validation\`): Re-read \`${fmt('graph.get')}\` at the end to verify there are no disconnected nodes, no unwired button handles, and every QTE has both click and timeout edges.`,
    '',
    '### 3. Optimistic Concurrency (`writeEpoch` / `expectedWriteEpoch`)',
    '- Every tool response returns the latest integer `writeEpoch`.',
    `- Pass \`expectedWriteEpoch\` equal to the latest known \`writeEpoch\` on every mutating tool call (\`${fmt('graph.add_node')}\`, \`${fmt('graph.update_node')}\`, \`${fmt('graph.connect')}\`, \`${fmt('graph.remove_node')}\`, \`${fmt('timeline.add_media_clip')}\`, \`${fmt('timeline.split_clip')}\`, \`${fmt('timeline.add_button')}\`, \`${fmt('project.import_asset')}\`) to prevent duplicate nodes, assets, or buttons during retries.`,
    `- If a call fails with \`Write epoch mismatch\`, NEVER blind-retry with the same arguments; call \`${fmt('graph.get')}\` or \`${fmt('timeline.get')}\` first to inspect committed state and fetch the current \`writeEpoch\`.`,
    ...mediaPluginSection,
    ...cliSkillLines,
  ].join('\n');
};

module.exports = {
  OPENFMV_DIRECTOR_SKILL_CONTRACT,
  OPENFMV_MCP_TOOL_GROUPS,
  buildOpenFMVDirectorSkillPrompt,
};
