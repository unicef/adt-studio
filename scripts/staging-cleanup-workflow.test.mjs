import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

// GitHub blocks `pull_request_target` on public repositories unless an Actions
// policy allows it. The repository's policy exempts this one workflow file, by
// path, for exactly the events listed here (see docs/RELEASING.md, "Staging
// cleanup"). These tests keep the file within what that exemption assumes.
const WORKFLOWS_DIR = new URL("../.github/workflows/", import.meta.url);
const CLEANUP_WORKFLOW = "staging-cleanup.yml";
const EVENTS_ALLOWED_BY_POLICY = ["pull_request_target", "workflow_dispatch"];
// Nothing in this list is text a pull request author controls: the number and
// the base branch come from GitHub, and `inputs.pr` is typed by a maintainer.
const CONTEXT_VALUES_ALLOWED = new Set([
  "github.event_name",
  "github.event.pull_request.number",
  "github.event.pull_request.base.ref",
  "github.repository",
  "github.token",
  "inputs.pr",
]);

/** Event names declared directly under the top-level `on:` key. */
function triggerEvents(workflow) {
  const events = [];
  let insideOn = false;
  for (const line of workflow.split("\n")) {
    if (/^on:\s*$/.test(line)) {
      insideOn = true;
    } else if (insideOn && /^\S/.test(line)) {
      break;
    } else if (insideOn) {
      const event = line.match(/^ {2}([a-z_]+):/);
      if (event) events.push(event[1]);
    }
  }
  return events;
}

describe("staging cleanup workflow", () => {
  it("triggers on exactly the events its Actions policy allows", async () => {
    const workflow = await readFile(new URL(CLEANUP_WORKFLOW, WORKFLOWS_DIR), "utf8");

    expect(triggerEvents(workflow).sort()).toEqual(EVENTS_ALLOWED_BY_POLICY);
  });

  it("runs no action, so it can never check out or execute pull request code", async () => {
    const workflow = await readFile(new URL(CLEANUP_WORKFLOW, WORKFLOWS_DIR), "utf8");

    expect(workflow).not.toMatch(/^\s*(?:-\s*)?uses:/m);
  });

  it("reads only the pull request number from the event, never text the author controls", async () => {
    const workflow = await readFile(new URL(CLEANUP_WORKFLOW, WORKFLOWS_DIR), "utf8");
    const used = [...workflow.matchAll(/\$\{\{([^}]*)\}\}/g)].flatMap(
      ([, expression]) =>
        expression.match(/\b(?:github|inputs|env|steps|needs|vars|secrets)(?:\.[\w-]+)+/g) ?? [],
    );

    expect(used.filter((name) => !CONTEXT_VALUES_ALLOWED.has(name))).toEqual([]);
  });

  it("never fetches pull request code in a script", async () => {
    const workflow = await readFile(new URL(CLEANUP_WORKFLOW, WORKFLOWS_DIR), "utf8");

    expect(workflow).not.toMatch(
      /\bgh\s+pr\s+checkout\b|\bgit\s+(?:clone|fetch|checkout|switch|pull)\b|refs\/pull\//,
    );
  });

  it("is the only workflow that uses pull_request_target", async () => {
    const files = (await readdir(WORKFLOWS_DIR)).filter((file) => /\.ya?ml$/.test(file));
    const users = [];
    for (const file of files) {
      const workflow = await readFile(new URL(file, WORKFLOWS_DIR), "utf8");
      // Any mention outside a comment counts, so `on: [pull_request_target]`
      // and a quoted `"on":` key are caught as well as the block form.
      if (/^[^#\n]*\bpull_request_target\b/m.test(workflow)) users.push(file);
    }

    expect(users).toEqual([CLEANUP_WORKFLOW]);
  });
});
