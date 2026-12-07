import { describe, expect, it } from "vitest";
import { HELP_GUIDES, HELP_ORDER, UNLISTED_HELP, type HelpTopic } from "@/lib/help";

describe("help guides", () => {
  const topics = Object.keys(HELP_GUIDES) as HelpTopic[];

  it("lists every guide exactly once on the /help page, except the unlisted ones", () => {
    expect([...HELP_ORDER, ...UNLISTED_HELP].sort()).toEqual([...topics].sort());
  });

  it("keeps the unlisted guides off /help", () => {
    for (const topic of UNLISTED_HELP) expect(HELP_ORDER).not.toContain(topic);
  });

  it.each(topics)("%s has a title, summary and at least one step", (topic) => {
    const guide = HELP_GUIDES[topic];
    expect(guide.title.trim()).not.toBe("");
    expect(guide.summary.trim()).not.toBe("");
    expect(guide.steps.length).toBeGreaterThan(0);
    for (const step of guide.steps) expect(step.trim()).not.toBe("");
  });
});
