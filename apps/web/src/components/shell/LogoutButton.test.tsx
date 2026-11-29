import { fireEvent, screen, waitFor } from "@testing-library/react";
import { logout } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { hardNavigate } from "@/lib/hard-navigate";
import { renderWithIntl } from "@/test/render";
import { LogoutButton } from "./LogoutButton";

jest.mock("@/lib/api/auth");
jest.mock("@/lib/hard-navigate");

beforeEach(() => {
  jest.resetAllMocks();
});

describe("LogoutButton", () => {
  it("calls logout and hard-navigates to /login", async () => {
    jest.mocked(logout).mockResolvedValue(undefined);
    renderWithIntl(<LogoutButton />, "en");

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith("/login"));
  });

  it("shows Try again when logout fails and lets the user retry", async () => {
    jest
      .mocked(logout)
      .mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR", "offline"))
      .mockResolvedValueOnce(undefined);
    renderWithIntl(<LogoutButton />, "en");

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry).toBeEnabled();
    expect(hardNavigate).not.toHaveBeenCalled();

    fireEvent.click(retry);
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledWith("/login"));
  });

  it("renders in Thai", () => {
    renderWithIntl(<LogoutButton />, "th");
    expect(screen.getByRole("button", { name: "ออกจากระบบ" })).toBeInTheDocument();
  });
});
