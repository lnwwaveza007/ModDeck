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
