/**
 * `attachment` with the file name twice (RFC 6266): `filename*` in UTF-8 for the Thai deck title,
 * and a plain ASCII `filename` for any client that does not read the first.
 */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "_");
  // encodeURIComponent leaves ' ( ) * ! as they are; RFC 5987 wants all but ! encoded.
  const utf8 = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/**
 * A deck title as part of a file name: no characters Windows refuses, at most 80 characters.
 * The cut counts code points, never UTF-16 units: half an emoji would make encodeURIComponent
 * above throw.
 */
export function fileSafe(title: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(clean).slice(0, 80).join("").trim() || "session";
}
