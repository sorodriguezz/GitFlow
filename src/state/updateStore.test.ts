import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ appInfo: vi.fn(), holdOpen: vi.fn(), updateCheck: vi.fn(), updateDownload: vi.fn(), updateInstall: vi.fn(), getSetting: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock("../lib/tauri/commands", () => calls);
vi.mock("../lib/tauri/events", () => ({ onUpdateProgress: () => Promise.resolve(() => {}) }));
vi.mock("./languageStore", () => ({ translate: (key: string) => key }));
vi.mock("./profileStore", () => ({ getSetting: calls.getSetting, setSetting: vi.fn() }));
vi.mock("./confirmStore", () => ({ confirmAction: calls.confirm }));
vi.mock("./toastStore", () => ({ pushErrorToast: calls.toast }));
import { startUpdates, useUpdateStore } from "./updateStore";

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  calls.holdOpen.mockResolvedValue(undefined);
  calls.updateInstall.mockResolvedValue(undefined);
  calls.confirm.mockResolvedValue(true);
  useUpdateStore.setState({ enabled: false, version: null, checking: false, done: null });
});
afterEach(() => void vi.useRealTimers());

describe("looking for a new version", () => {
  const day = 24 * 3_600_000;
  it("begins once it is known that this build can be replaced, however long that takes", async () => {
    calls.appInfo.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve({ updates: true }), 20_000)));
    calls.updateCheck.mockResolvedValue("0.2.0");
    const stop = startUpdates(true);
    await vi.advanceTimersByTimeAsync(24_000);
    expect(calls.updateCheck).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(useUpdateStore.getState().version).toBe("0.2.0");
    await vi.advanceTimersByTimeAsync(day);
    expect(calls.updateCheck).toHaveBeenCalledTimes(5);
    stop();
    await vi.advanceTimersByTimeAsync(day);
    expect(calls.updateCheck).toHaveBeenCalledTimes(5);
  });
  it.each([
    ["it was turned off", true, "off", true],
    ["another window does it", true, null, false],
    ["this build cannot be replaced", false, null, true],
  ])("does not happen when %s", async (_, updates, setting, first) => {
    calls.appInfo.mockResolvedValue({ updates });
    calls.getSetting.mockReturnValue(setting);
    const stop = startUpdates(first);
    await vi.advanceTimersByTimeAsync(day);
    expect(calls.updateCheck).not.toHaveBeenCalled();
    stop();
  });
  it("says nothing of a failure nobody asked about", async () => {
    useUpdateStore.setState({ enabled: true });
    calls.updateCheck.mockRejectedValue("UPDATE_UNREACHABLE: ");
    expect(await useUpdateStore.getState().check(true)).toBe(false);
    expect(calls.toast).not.toHaveBeenCalled();
    await useUpdateStore.getState().check(false);
    expect(calls.toast).toHaveBeenCalledTimes(1);
  });
});

describe("installing it", () => {
  beforeEach(() => useUpdateStore.setState({ enabled: true, version: "0.2.0" }));

  it("asks again when closing would lose something, and only then lets it go", async () => {
    calls.updateInstall.mockRejectedValueOnce("UPDATE_UNFINISHED: ");
    await useUpdateStore.getState().install();
    expect(calls.confirm.mock.calls.map(([message]) => message)).toEqual(["update.confirm", "update.unfinished"]);
    expect(calls.updateInstall.mock.calls).toEqual([[false], [true]]);
  });
  it("keeps this version when that is not let go", async () => {
    calls.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    calls.updateInstall.mockRejectedValueOnce("UPDATE_UNFINISHED: ");
    await useUpdateStore.getState().install();
    expect(calls.updateInstall).toHaveBeenCalledTimes(1);
    expect(calls.toast).not.toHaveBeenCalled();
    expect(useUpdateStore.getState()).toMatchObject({ done: null, version: "0.2.0" });
  });
  it.each(["UPDATE_BUSY: ", "UPDATE_FAILED: x"])("tells of %s and offers it again", async (failure) => {
    calls.updateInstall.mockRejectedValue(failure);
    await useUpdateStore.getState().install();
    expect(calls.toast).toHaveBeenCalledWith(failure);
    expect(useUpdateStore.getState()).toMatchObject({ done: null, version: "0.2.0" });
  });
});
