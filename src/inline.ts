/**
 * Pure helpers for the video-inline prompt hook: which attachments are
 * videos, how to strip the redundant "Attached file" line, how to tell when a
 * model accepts video, and how to build the inline data-URI file. No host
 * context and no I/O, so all of it is unit-testable.
 */

import { basename, extname } from "node:path";

export const MAX_INLINE_BYTES = 256 * 1024 * 1024;

export const VIDEO_EXT_MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".ogv": "video/ogg",
  ".mkv": "video/x-matroska",
};

export type VideoAttachment = { name: string; mime: string; path: string };

/** A prompt file, as the host mutates it (only the fields this plugin uses). */
export type PromptFile = { uri: string; name?: string };

/**
 * MIME values Rune sends for uploads it could not type by magic bytes (the
 * composer's path uploads fall back to these) — treat them as unknown so the
 * extension decides.
 */
const GENERIC_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"]);

export function asVideoAttachment(value: unknown): VideoAttachment | undefined {
  if (!value || typeof value !== "object") return undefined;
  const entry = value as { name?: unknown; mime?: unknown; path?: unknown };
  if (typeof entry.path !== "string" || !entry.path) return undefined;
  const declared = typeof entry.mime === "string" ? entry.mime.trim().toLowerCase() : "";
  const name =
    typeof entry.name === "string" && entry.name ? entry.name : basename(entry.path);
  let mime = declared;
  if (GENERIC_MIMES.has(mime)) {
    mime =
      VIDEO_EXT_MIME[extname(entry.path).toLowerCase()] ??
      VIDEO_EXT_MIME[extname(name).toLowerCase()] ??
      "";
  }
  if (!mime.startsWith("video/")) return undefined;
  return { name, mime, path: entry.path };
}

/** Video attachments out of a raw `metadata.attachments` value. */
export function videoAttachments(
  attachments: unknown,
  onDuplicate?: (entry: VideoAttachment) => void,
): VideoAttachment[] {
  if (!Array.isArray(attachments)) return [];
  const seen = new Set<string>();
  const videos: VideoAttachment[] = [];
  for (const value of attachments) {
    const entry = asVideoAttachment(value);
    if (!entry) continue;
    // The composer can attach the same file twice under two paths (local
    // drag + upload); the first one wins, the duplicate is dropped.
    if (seen.has(entry.name)) {
      onDuplicate?.(entry);
      continue;
    }
    seen.add(entry.name);
    videos.push(entry);
  }
  return videos;
}

/** Remove the `Attached file: `<path>`` line, but only when other text remains. */
export function stripAttachedFileLine(text: string, path: string): string {
  const needle = `Attached file: \`${path}\``;
  const lines = text.split(/\r?\n/);
  const kept = lines.filter((line) => line.trim() !== needle);
  const next = kept.join("\n").replace(/\s+$/, "");
  return next.trim() ? next : text;
}

/** Whether the session's model declares `video` in `capabilities.input`. */
export function modelAcceptsVideo(
  sessionModel: { id?: string; providerID?: string } | undefined,
  models: ReadonlyArray<{ id?: string; modelID?: string; providerID?: string; capabilities?: { input?: unknown } }>,
): boolean {
  const modelID = sessionModel?.id;
  if (!modelID) return false;
  const match = models.find((entry) => {
    const id = entry.id ?? entry.modelID;
    return id === modelID && (!sessionModel.providerID || entry.providerID === sessionModel.providerID);
  });
  const input = match?.capabilities?.input;
  return Array.isArray(input) && input.includes("video");
}

/** Inline a video's bytes as a `data:` URI file, in the shape the UI/CLI use. */
export function inlineVideoFile(video: VideoAttachment, bytes: Buffer): PromptFile {
  return { uri: `data:${video.mime};base64,${bytes.toString("base64")}`, name: video.name };
}
