import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Create a mock env object that we can modify
const mockEnv = {};

// Mock dependencies before importing the module under test
vi.mock("node:process", () => ({
  env: mockEnv,
}));

vi.mock("node:fs/promises", () => ({
  mkdir: vi.fn(),
  readdir: vi.fn(),
  rm: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  chown: vi.fn(),
  chmod: vi.fn(),
}));

vi.mock("sanitize-filename", () => ({
  default: vi.fn((str) => str.replace(/:/g, "")),
}));

vi.mock("../general.js", () => ({
  dirExists: vi.fn(),
  ls: vi.fn(),
}));

// Import after mocks are set up
const { mkdir, readdir, rm, readFile, writeFile, chown, chmod } =
  await import("node:fs/promises");
const sanitize = (await import("sanitize-filename")).default;
const { dirExists, ls } = await import("../general.js");
const {
  cleanHooks,
  installHook,
  makeHookDirectories,
  renderHookTemplate,
  QEMU_HOOK_DIR,
  HOOKS_ROOT,
} = await import("../hooks.js");

describe("hooks.js", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Clear mock env
    Object.keys(mockEnv).forEach((key) => delete mockEnv[key]);
  });

  describe("constants", () => {
    it("QEMU_HOOK_DIR should be /etc/libvirt/hooks", () => {
      expect(QEMU_HOOK_DIR).toBe("/etc/libvirt/hooks");
    });

    it("HOOKS_ROOT should be /etc/libvirt/hooks/qemu.d/.qhm-passthrough", () => {
      expect(HOOKS_ROOT).toBe("/etc/libvirt/hooks/qemu.d/.qhm-passthrough");
    });
  });

  describe("makeHookDirectories", () => {
    it("should create directory when it doesn't exist", async () => {
      dirExists.mockResolvedValue(false);
      mkdir.mockResolvedValue();

      await makeHookDirectories("/etc/libvirt/hooks/qemu.d/.qhm-passthrough/prepare/begin");

      expect(dirExists).toHaveBeenCalledWith(
        "/etc/libvirt/hooks/qemu.d/.qhm-passthrough/prepare/begin"
      );
      expect(mkdir).toHaveBeenCalledWith(
        "/etc/libvirt/hooks/qemu.d/.qhm-passthrough/prepare/begin",
        { recursive: true }
      );
    });

    it("should not create directory when it already exists", async () => {
      dirExists.mockResolvedValue(true);

      await makeHookDirectories("/existing/path");

      expect(dirExists).toHaveBeenCalledWith("/existing/path");
      expect(mkdir).not.toHaveBeenCalled();
    });
  });

  describe("installHook", () => {
    beforeEach(() => {
      mockEnv.QHM_HOOKS_DIR = "/app/qemu_hook_skeleton";
      readFile.mockResolvedValue('IOMMU_GROUP="${IOMMU_GROUP_ID}"\n');
      writeFile.mockResolvedValue();
      chown.mockResolvedValue();
      chmod.mockResolvedValue();
    });

    it("should render hook template to correct location", async () => {
      await installHook(
        "0000:07:00.0",
        "prepare/begin",
        "qhm_bind_vfio_device.sh",
        false
      );

      expect(readFile).toHaveBeenCalledWith(
        "/app/qemu_hook_skeleton/hooks/prepare/begin/qhm_bind_vfio_device.sh",
        "utf8"
      );
      expect(writeFile).toHaveBeenCalledWith(
        "/etc/libvirt/hooks/qemu.d/.qhm-passthrough/prepare/begin/qhm_bind_vfio_00000700.0.sh",
        'IOMMU_GROUP="0000:07:00.0"\n'
      );
    });

    it("should use custom hooks path when useOwnHooks is true", async () => {
      mockEnv.QHM_HOOKS_DIR = "/custom/hooks";

      await installHook(
        "0000:07:00.0",
        "prepare/begin",
        "qhm_bind_vfio_device.sh",
        true
      );

      expect(readFile).toHaveBeenCalledWith(
        "/custom/hooks/prepare/begin/qhm_bind_vfio_device.sh",
        "utf8"
      );
    });

    it("should set permissions to 755", async () => {
      await installHook(
        "0000:07:00.0",
        "prepare/begin",
        "qhm_bind_vfio_device.sh",
        false
      );

      expect(chmod).toHaveBeenCalledWith(expect.any(String), "755");
    });

    it("should set ownership to root:root (0:0)", async () => {
      await installHook(
        "0000:07:00.0",
        "prepare/begin",
        "qhm_bind_vfio_device.sh",
        false
      );

      expect(chown).toHaveBeenCalledWith(expect.any(String), 0, 0);
    });

    it("should set ownership and permissions after writing", async () => {
      await installHook(
        "0000:07:00.0",
        "prepare/begin",
        "qhm_bind_vfio_device.sh",
        false
      );

      const writeOrder = writeFile.mock.invocationCallOrder[0];
      expect(chown.mock.invocationCallOrder[0]).toBeGreaterThan(writeOrder);
      expect(chmod.mock.invocationCallOrder[0]).toBeGreaterThan(writeOrder);
    });

    it("should propagate errors reading the template", async () => {
      readFile.mockRejectedValue(new Error("ENOENT"));

      await expect(
        installHook(
          "0000:07:00.0",
          "prepare/begin",
          "qhm_bind_vfio_device.sh",
          false
        )
      ).rejects.toThrow("ENOENT");
      expect(writeFile).not.toHaveBeenCalled();
    });

    it("should sanitize IOMMU group in filename", async () => {
      await installHook(
        "0000:07:00.0",
        "release/end",
        "qhm_unbind_vfio_device.sh",
        false
      );

      expect(sanitize).toHaveBeenCalledWith("0000:07:00.0");
    });
  });

  describe("renderHookTemplate", () => {
    it("should replace every ${IOMMU_GROUP_ID} occurrence", () => {
      expect(
        renderHookTemplate("a=${IOMMU_GROUP_ID} b=${IOMMU_GROUP_ID}", "0000:07:00.0")
      ).toBe("a=0000:07:00.0 b=0000:07:00.0");
    });

    it("should replace placeholders with a default value or padding", () => {
      expect(
        renderHookTemplate("${IOMMU_GROUP_ID:-none} ${ IOMMU_GROUP_ID }", "X")
      ).toBe("X X");
    });

    it("should leave other variables and bare $IOMMU_GROUP_ID untouched", () => {
      const template =
        '${IOMMU_GROUP} ${OTHER} $IOMMU_GROUP_ID "${IOMMU_GROUP_ID_2}"';

      expect(renderHookTemplate(template, "X")).toBe(template);
    });

    it("should not interpret $ sequences in the value", () => {
      expect(renderHookTemplate("${IOMMU_GROUP_ID}", "$&$1")).toBe("$&$1");
    });
  });

  describe("cleanHooks", () => {
    beforeEach(() => {
      mockEnv.QHM_HOOKS_DIR = "/app/hooks";
    });

    it("should process .sh files from hooks directory", async () => {
      readdir.mockResolvedValue([
        "prepare/begin/qhm_bind_vfio_device.sh",
        "release/end/qhm_unbind_vfio_device.sh",
      ]);
      ls.mockResolvedValue([]);

      await cleanHooks();

      expect(readdir).toHaveBeenCalledWith("/app/hooks", { recursive: true });
    });

    it("should remove only files prefixed with qhm_", async () => {
      readdir.mockResolvedValue(["prepare/begin/qhm_test.sh"]);
      ls.mockResolvedValue([
        { name: "qhm_bind_vfio_0000.sh", path: "/hooks/path" },
        { name: "other_script.sh", path: "/hooks/path" },
        { name: "qhm_another.sh", path: "/hooks/path" },
      ]);
      rm.mockResolvedValue();

      await cleanHooks();

      expect(rm).toHaveBeenCalledTimes(2);
      expect(rm).toHaveBeenCalledWith("/hooks/path/qhm_bind_vfio_0000.sh");
      expect(rm).toHaveBeenCalledWith("/hooks/path/qhm_another.sh");
    });

    it("should handle empty directory listing", async () => {
      readdir.mockResolvedValue(["test.sh"]);
      ls.mockResolvedValue({});

      await cleanHooks();

      expect(rm).not.toHaveBeenCalled();
    });

    it("should skip non-.sh files", async () => {
      readdir.mockResolvedValue(["readme.md", "config.json"]);

      await cleanHooks();

      expect(ls).not.toHaveBeenCalled();
    });
  });
});
