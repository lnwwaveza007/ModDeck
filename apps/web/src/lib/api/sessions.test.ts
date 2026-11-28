/** @jest-environment node */

import { ApiError } from "./client";
import { downloadName, exportSession } from "./sessions";

describe("exportSession", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  it("asks the same-origin api with the host cookie and the language", async () => {
    const thai = "ModDeck บทที่ 1 2026-11-27.zip";
    fetchMock.mockResolvedValue(
      new Response("zip", {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="ModDeck _ 1 2026-11-27.zip"; filename*=UTF-8''${encodeURIComponent(thai)}`,
        },
      }),
    );

    const { blob, filename } = await exportSession("s1", "th");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/sessions/s1/export?lang=th");
    expect(init).toMatchObject({ credentials: "include", cache: "no-store" });
    expect(filename).toBe(thai);
    expect(await blob.text()).toBe("zip");
  });

  it("turns an error reply into an ApiError", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "SESSION_LIVE", message: "open" } }), {
        status: 409,
      }),
    );
    await expect(exportSession("s1", "en")).rejects.toMatchObject({
      status: 409,
      code: "SESSION_LIVE",
    });
  });

  it("turns a network failure into an ApiError", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(exportSession("s1", "en")).rejects.toBeInstanceOf(ApiError);
  });
});

describe("downloadName", () => {
  it("prefers the UTF-8 name and falls back to the plain one", () => {
    expect(downloadName(`attachment; filename="a.zip"; filename*=UTF-8''%E0%B8%81.zip`)).toBe(
      "ก.zip",
    );
    expect(downloadName(`attachment; filename="a.zip"; filename*=UTF-8''%E0%ZZ`)).toBe("a.zip");
    expect(downloadName(`attachment; filename="a.zip"`)).toBe("a.zip");
    expect(downloadName(null)).toBeNull();
  });
});
