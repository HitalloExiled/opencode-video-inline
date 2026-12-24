/**
 * Pure-helper tests for the video-inline port.
 *
 * The pure helpers (`videoAttachments`, `stripAttachedFileLine`,
 * `modelAcceptsVideo`, `inlineVideoFile`) are exercised directly; the hook
 * (`index.ts`) is exercised through `Plugin.define`'s setup against a fake
 * host context, driving the real prompt-admission path — guards, file read,
 * inline, text strip, logging — without a live session or model. The file
 * read is backed by a throwaway tmp dir.
 */

import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  inlineVideoFile,
  MAX_INLINE_BYTES,
  modelAcceptsVideo,
  stripAttachedFileLine,
  videoAttachments,
} from "../src/inline.js";
import plugin from "../index.js";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "video-inline-test-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("videoAttachments", () => {
  test("keeps video/* attachments and drops images/text", () => {
    expect(
      videoAttachments([
        { name: "clip.mp4", mime: "video/mp4", path: "/u/clip.mp4" },
        { name: "pic.png", mime: "image/png", path: "/u/pic.png" },
        { name: "notes.txt", mime: "text/plain", path: "/u/notes.txt" },
      ]),
    ).toEqual([{ name: "clip.mp4", mime: "video/mp4", path: "/u/clip.mp4" }]);
  });

  test("derives the mime from the extension when mime is missing", () => {
    expect(videoAttachments([{ name: "a.webm", path: "/u/a.webm" }])).toEqual([
      { name: "a.webm", mime: "video/webm", path: "/u/a.webm" },
    ]);
    expect(videoAttachments([{ path: "/u/a.mkv" }])).toEqual([
      { name: "a.mkv", mime: "video/x-matroska", path: "/u/a.mkv" },
    ]);
  });

  test("derives the mime from the extension when mime is generic (octet-stream)", () => {
    // Rune sends uploaded videos with mime application/octet-stream.
    expect(
      videoAttachments([
        {
          name: "Gravação_de_tela.webm",
          mime: "application/octet-stream",
          path: "/tmp/opencode/uploads/msg_x/Gravação_de_tela.webm",
        },
      ]),
    ).toEqual([
      {
        name: "Gravação_de_tela.webm",
        mime: "video/webm",
        path: "/tmp/opencode/uploads/msg_x/Gravação_de_tela.webm",
      },
    ]);
    expect(videoAttachments([{ name: "clip.mp4", mime: "application/octet-stream", path: "/u/upload" }])).toEqual([
      { name: "clip.mp4", mime: "video/mp4", path: "/u/upload" },
    ]);
  });

  test("deduplicates by name keeping the first entry (two paths, one file)", () => {
    const duplicates: Array<{ name: string; mime: string; path: string }> = [];
    const result = videoAttachments(
      [
        { name: "clip.webm", mime: "application/octet-stream", path: "/home/user/clip.webm" },
        { name: "clip.webm", mime: "video/webm", path: "/tmp/opencode/uploads/msg_1/clip.webm" },
      ],
      (entry) => duplicates.push(entry),
    );
    expect(result).toEqual([{ name: "clip.webm", mime: "video/webm", path: "/home/user/clip.webm" }]);
    expect(duplicates).toEqual([
      { name: "clip.webm", mime: "video/webm", path: "/tmp/opencode/uploads/msg_1/clip.webm" },
    ]);
  });

  test("keeps distinct names", () => {
    expect(
      videoAttachments([
        { name: "a.mp4", mime: "video/mp4", path: "/u/a.mp4" },
        { name: "b.mp4", mime: "video/mp4", path: "/u/b.mp4" },
      ]).map((entry) => entry.name),
    ).toEqual(["a.mp4", "b.mp4"]);
  });

  test("ignores generic mime with an unknown extension", () => {
    expect(
      videoAttachments([{ name: "blob.bin", mime: "application/octet-stream", path: "/u/blob.bin" }]),
    ).toEqual([]);
  });

  test("ignores entries without a path and non-objects", () => {
    expect(videoAttachments([{ name: "x.mp4", mime: "video/mp4" }])).toEqual([]);
    expect(videoAttachments([null, 42, "video/mp4"])).toEqual([]);
  });

  test("falls back to the basename when name is missing", () => {
    expect(videoAttachments([{ mime: "video/mp4", path: "/u/movie.mp4" }])).toEqual([
      { name: "movie.mp4", mime: "video/mp4", path: "/u/movie.mp4" },
    ]);
  });

  test("returns [] for a non-array", () => {
    expect(videoAttachments(undefined)).toEqual([]);
    expect(videoAttachments({})).toEqual([]);
  });
});

describe("stripAttachedFileLine", () => {
  test("removes the line when other text remains", () => {
    expect(stripAttachedFileLine("hello\nAttached file: `/u/a.mp4`", "/u/a.mp4")).toBe("hello");
    expect(stripAttachedFileLine("Attached file: `/u/a.mp4`\nhello", "/u/a.mp4")).toBe("hello");
  });

  test("keeps the original text when the line is the only text", () => {
    const only = "Attached file: `/u/a.mp4`";
    expect(stripAttachedFileLine(only, "/u/a.mp4")).toBe(only);
  });

  test("ignores a line for a different path", () => {
    const text = "hello\nAttached file: `/u/other.mp4`";
    expect(stripAttachedFileLine(text, "/u/a.mp4")).toBe(text);
  });
});

describe("modelAcceptsVideo", () => {
  const models = [
    { id: "glimmer", providerID: "local-video", capabilities: { input: ["text", "video"] } },
    { id: "chat", providerID: "local-video", capabilities: { input: ["text"] } },
    { id: "glimmer", providerID: "other", capabilities: { input: ["text", "video"] } },
  ];

  test("accepts when the session model declares video", () => {
    expect(modelAcceptsVideo({ id: "glimmer", providerID: "local-video" }, models)).toBe(true);
  });

  test("rejects when the session model does not declare video", () => {
    expect(modelAcceptsVideo({ id: "chat", providerID: "local-video" }, models)).toBe(false);
  });

  test("matches by modelID when id is absent", () => {
    expect(
      modelAcceptsVideo({ id: "m1" }, [
        { modelID: "m1", providerID: "p", capabilities: { input: ["video"] } },
      ]),
    ).toBe(true);
  });

  test("providerID must match when the session carries one", () => {
    expect(modelAcceptsVideo({ id: "glimmer", providerID: "other" }, models)).toBe(true);
    expect(
      modelAcceptsVideo({ id: "glimmer", providerID: "local-video" }, [
        { id: "glimmer", providerID: "other", capabilities: { input: ["video"] } },
      ]),
    ).toBe(false);
  });

  test("rejects unknown models and missing session model", () => {
    expect(modelAcceptsVideo({ id: "nope", providerID: "local-video" }, models)).toBe(false);
    expect(modelAcceptsVideo(undefined, models)).toBe(false);
    expect(modelAcceptsVideo({}, models)).toBe(false);
  });
});

describe("inlineVideoFile", () => {
  test("builds a data URI with the mime and name", () => {
    const file = inlineVideoFile(
      { name: "a.mp4", mime: "video/mp4", path: "/u/a.mp4" },
      Buffer.from("fake-bytes"),
    );
    expect(file.name).toBe("a.mp4");
    expect(file.uri).toBe(`data:video/mp4;base64,${Buffer.from("fake-bytes").toString("base64")}`);
  });
});

describe("cap", () => {
  test("is 256 MiB", () => {
    expect(MAX_INLINE_BYTES).toBe(256 * 1024 * 1024);
  });
});

/* ------------------------------------------------------------------ */
/* Hook (fake host context)                                            */
/* ------------------------------------------------------------------ */

type FakeModel = { id?: string; modelID?: string; providerID?: string; capabilities?: { input?: unknown } };

function makeCtx(opts: {
  sessionModel?: { id: string; providerID?: string };
  models?: FakeModel[];
}) {
  const hooks: Array<(event: PromptEvent) => Promise<void>> = [];
  const ctx = {
    session: {
      get: async () => ({ model: opts.sessionModel }),
      hook: async (_kind: string, handler: (event: PromptEvent) => Promise<void>) => {
        hooks.push(handler);
        return { dispose: async () => undefined };
      },
    },
    model: {
      list: async () => ({ data: opts.models ?? [] }),
    },
    __hooks: hooks,
  };
  return ctx as never;
}

type PromptEvent = {
  sessionID: string;
  metadata: { attachments: unknown[] };
  prompt: { text: string; files: Array<{ uri: string; name?: string }> };
};

async function runHook(ctx: unknown, event: PromptEvent) {
  const setup = (plugin as { setup: (ctx: unknown) => Promise<() => Promise<void>> }).setup;
  const dispose = await setup(ctx);
  const hooks = (ctx as unknown as { __hooks: Array<(e: PromptEvent) => Promise<void>> }).__hooks;
  expect(hooks).toHaveLength(1);
  await hooks[0]!(event);
  await dispose();
  return event;
}

function promptEvent(overrides: Partial<PromptEvent> = {}): PromptEvent {
  return {
    sessionID: "ses_1",
    metadata: { attachments: [] },
    prompt: { text: "", files: [] },
    ...overrides,
  };
}

const videoModel: FakeModel = {
  id: "glimmer",
  providerID: "local-video",
  capabilities: { input: ["text", "video"] },
};

describe("prompt hook", () => {
  test("inlines a video for a video-capable model and strips the line", async () => {
    const path = join(dir, "clip.mp4");
    await writeFile(path, "video-bytes");
    const event = await runHook(
      makeCtx({ sessionModel: { id: "glimmer", providerID: "local-video" }, models: [videoModel] }),
      promptEvent({
        metadata: { attachments: [{ name: "clip.mp4", mime: "video/mp4", path }] },
        prompt: { text: `watch this\nAttached file: \`${path}\``, files: [] },
      }),
    );
    expect(event.prompt.text).toBe("watch this");
    expect(event.prompt.files).toHaveLength(1);
    expect((event.prompt.files[0] as { name?: string }).name).toBe("clip.mp4");
    expect((event.prompt.files[0] as { uri: string }).uri).toBe(
      `data:video/mp4;base64,${Buffer.from("video-bytes").toString("base64")}`,
    );
  });

  test("inlines a Rune upload sent with mime application/octet-stream", async () => {
    const path = join(dir, "Gravação_de_tela.webm");
    await writeFile(path, "webm-bytes");
    const event = await runHook(
      makeCtx({
        sessionModel: { id: "muse-ember-1.1-free", providerID: "opencode" },
        models: [
          {
            id: "muse-ember-1.1-free",
            providerID: "opencode",
            capabilities: { input: ["text", "image", "video", "pdf"] },
          },
        ],
      }),
      promptEvent({
        metadata: { attachments: [{ name: "Gravação_de_tela.webm", mime: "application/octet-stream", path }] },
        prompt: { text: `descreva\nAttached file: \`${path}\``, files: [] },
      }),
    );
    expect(event.prompt.text).toBe("descreva");
    expect(event.prompt.files).toHaveLength(1);
    expect(event.prompt.files[0]).toEqual({
      uri: `data:video/webm;base64,${Buffer.from("webm-bytes").toString("base64")}`,
      name: "Gravação_de_tela.webm",
    });
  });

  test("inlines only the first of two same-name attachments (local + upload paths)", async () => {
    const local = join(dir, "local.webm");
    const upload = join(dir, "upload.webm");
    await writeFile(local, "local-bytes");
    await writeFile(upload, "upload-bytes");
    const event = await runHook(
      makeCtx({ sessionModel: { id: "glimmer", providerID: "local-video" }, models: [videoModel] }),
      promptEvent({
        metadata: {
          attachments: [
            { name: "Gravação.webm", mime: "application/octet-stream", path: local },
            { name: "Gravação.webm", mime: "application/octet-stream", path: upload },
          ],
        },
        prompt: {
          text: `watch\nAttached file: \`${local}\`\nAttached file: \`${upload}\``,
          files: [],
        },
      }),
    );
    expect(event.prompt.files).toHaveLength(1);
    expect((event.prompt.files[0] as { uri: string }).uri).toBe(
      `data:video/webm;base64,${Buffer.from("local-bytes").toString("base64")}`,
    );
    // The first path's line is stripped; the duplicate's line stays (it was
    // never inlined) but the first was inlined, so text is not empty.
    expect(event.prompt.text).toBe(`watch\nAttached file: \`${upload}\``);
  });

  test("skips when the model does not accept video", async () => {
    const path = join(dir, "clip2.mp4");
    await writeFile(path, "video-bytes");
    const event = await runHook(
      makeCtx({
        sessionModel: { id: "chat", providerID: "local-video" },
        models: [{ id: "chat", providerID: "local-video", capabilities: { input: ["text"] } }],
      }),
      promptEvent({
        metadata: { attachments: [{ name: "clip2.mp4", mime: "video/mp4", path }] },
        prompt: { text: `Attached file: \`${path}\``, files: [] },
      }),
    );
    expect(event.prompt.files).toHaveLength(0);
    expect(event.prompt.text).toContain("Attached file:");
  });

  test("skips a duplicate name already in prompt.files", async () => {
    const path = join(dir, "dup.mp4");
    await writeFile(path, "video-bytes");
    const event = await runHook(
      makeCtx({ sessionModel: { id: "glimmer", providerID: "local-video" }, models: [videoModel] }),
      promptEvent({
        metadata: { attachments: [{ name: "clip.mp4", mime: "video/mp4", path }] },
        prompt: { text: "hi", files: [{ uri: "data:video/mp4;base64,AAA", name: "clip.mp4" }] },
      }),
    );
    expect(event.prompt.files).toHaveLength(1);
  });

  test("ignores non-video attachments without touching the prompt", async () => {
    const event = await runHook(
      makeCtx({ sessionModel: { id: "glimmer", providerID: "local-video" }, models: [videoModel] }),
      promptEvent({
        metadata: { attachments: [{ name: "pic.png", mime: "image/png", path: "/u/pic.png" }] },
        prompt: { text: "hi", files: [] },
      }),
    );
    expect(event.prompt.files).toHaveLength(0);
    expect(event.prompt.text).toBe("hi");
  });

  test("keeps the Attached file line when it is the only text", async () => {
    const path = join(dir, "only.mp4");
    await writeFile(path, "video-bytes");
    const event = await runHook(
      makeCtx({ sessionModel: { id: "glimmer", providerID: "local-video" }, models: [videoModel] }),
      promptEvent({
        metadata: { attachments: [{ name: "only.mp4", mime: "video/mp4", path }] },
        prompt: { text: `Attached file: \`${path}\``, files: [] },
      }),
    );
    expect(event.prompt.files).toHaveLength(1);
    expect(event.prompt.text).toBe(`Attached file: \`${path}\``);
  });
});
