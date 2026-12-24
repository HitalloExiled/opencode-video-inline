/**
 * video-inline plugin — server entry.
 *
 * The Rune composer (OpenCode desktop UI) inlines images as `data:` URIs in
 * `prompt.files`, but treats videos as generic binary uploads: it writes the
 * bytes to `/tmp/opencode/uploads/...` and sends only a path in
 * `metadata.attachments` plus an `Attached file: \`<path>\`` text line.
 *
 * The server only materializes `prompt.files`, so those uploaded videos never
 * reach the model as native video parts. This plugin hooks prompt admission
 * and, when the selected model declares `video` in `capabilities.input`,
 * reads the uploaded file and appends it to `prompt.files` as an inline data
 * URI (the same shape the UI uses for images and the CLI uses for `-f`).
 * The redundant "Attached file" line is removed when other text remains.
 */

import { appendFile, readFile } from "node:fs/promises";
import { Plugin } from "@opencode/plugin";
import {
  inlineVideoFile,
  MAX_INLINE_BYTES,
  modelAcceptsVideo,
  stripAttachedFileLine,
  videoAttachments,
  type VideoAttachment,
} from "./src/inline.js";

type Ctx = Plugin.Context;

const LOG = "/tmp/opencode/video-inline.log";

/** Best-effort diagnostics; a failed log write must never break a prompt. */
function log(message: string): void {
  appendFile(LOG, `${new Date().toISOString()} ${message}\n`).catch(() => undefined);
}

async function modelSupportsVideo(ctx: Ctx, sessionID: string): Promise<boolean> {
  try {
    const session = await ctx.session.get({ sessionID } as never);
    const sessionModel = session.model
      ? { id: String(session.model.id), providerID: String(session.model.providerID) }
      : undefined;
    if (!sessionModel) return false;
    const response = await ctx.model.list();
    return modelAcceptsVideo(sessionModel, response.data);
  } catch (error) {
    log(`modelSupportsVideo failed: ${String(error)}`);
    return false;
  }
}

export default Plugin.define({
  id: "video-inline",
  async setup(ctx) {
    const hook = await ctx.session.hook("prompt", async (event) => {
      try {
        const duplicates: VideoAttachment[] = [];
        const videos = videoAttachments(event.metadata?.attachments, (duplicate) => {
          duplicates.push(duplicate);
          log(`skip duplicate attachment ${event.sessionID}: ${duplicate.name} (${duplicate.path})`);
        });
        if (videos.length === 0) return;

        if (!(await modelSupportsVideo(ctx, event.sessionID))) {
          log(`skip ${event.sessionID}: model does not accept video`);
          return;
        }

        const files = event.prompt.files ?? [];
        const existingNames = new Set(
          files
            .map((file) => (file && typeof file === "object" ? file.name : undefined))
            .filter((name): name is string => typeof name === "string"),
        );
        const inlined: VideoAttachment[] = [];
        for (const video of videos) {
          if (existingNames.has(video.name)) continue;
          const bytes = await readFile(video.path);
          if (bytes.length > MAX_INLINE_BYTES) {
            log(`skip ${video.path}: ${bytes.length} bytes exceeds cap`);
            continue;
          }
          files.push(inlineVideoFile(video, bytes));
          existingNames.add(video.name);
          inlined.push(video);
        }
        if (inlined.length === 0) return;

        event.prompt.files = files;
        let text = event.prompt.text;
        for (const video of inlined) {
          text = stripAttachedFileLine(text, video.path);
        }
        // The duplicate's "Attached file:" line goes too: it was never inlined
        // and must not survive as a dangling reference in the prompt text.
        for (const duplicate of duplicates) {
          text = stripAttachedFileLine(text, duplicate.path);
        }
        event.prompt.text = text;
        log(
          `inlined ${inlined.length} video(s) for ${event.sessionID}: ` +
            inlined.map((video) => `${video.name} (${video.mime})`).join(", "),
        );
      } catch (error) {
        log(`prompt hook failed: ${String(error)}`);
      }
    });
    return async () => {
      await hook.dispose().catch(() => undefined);
    };
  },
});
