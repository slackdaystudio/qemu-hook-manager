import { env } from "node:process";
import {
  mkdir,
  readdir,
  rm,
  readFile,
  writeFile,
  chown,
  chmod,
} from "node:fs/promises";
import { join, sep } from "node:path";
import sanitize from "sanitize-filename";
import { dirExists, ls } from "./general.js";

/**
 * Functions for interacting with our hooks.
 *
 * @author: Philip J. Guinchard <phil.guinchard@slackdaystudio.ca>
 */

// The directory where the hooks are stored on the host system
export const QEMU_HOOK_DIR = "/etc/libvirt/hooks";

// The root directory for our hooks on the host system
export const HOOKS_ROOT = join(QEMU_HOOK_DIR, "qemu.d", ".qhm-passthrough");

// Matches ${IOMMU_GROUP_ID} in hook templates, including the optional
// ${IOMMU_GROUP_ID:-default} form and padding spaces inside the braces
const IOMMU_GROUP_ID_PLACEHOLDER = /\$\{ *IOMMU_GROUP_ID(?::-[^}]*)? *\}/g;

/**
 * Replaces every IOMMU_GROUP_ID placeholder in a hook template.
 *
 * @param {string} template the hook template contents
 * @param {string} iommuGroup the value to substitute
 * @returns {string} the template with all placeholders replaced
 */
const renderHookTemplate = (template, iommuGroup) =>
  // Use a replacer function so "$" sequences in the value are not interpreted
  template.replace(IOMMU_GROUP_ID_PLACEHOLDER, () => iommuGroup);

/**
 * Cleans up the hooks directory by removing any hooks found matching hooks
 * directories and removing any scripts prefixed with "qhm_".
 */
const cleanHooks = async () => {
  for (const dir of await readdir(env.QHM_HOOKS_DIR, { recursive: true })) {
    if (dir.endsWith(".sh")) {
      const dirPaths = dir.split(sep).slice(-1);

      await cleanOwnedHooks(join(HOOKS_ROOT, ...dirPaths));
    }
  }
};

/**
 * Creates the hook directories if they don't exist.
 *
 * @param {PathLike} hookPath the hook path to create
 */
const makeHookDirectories = async (hookPath) => {
  if (!(await dirExists(hookPath))) {
    await mkdir(hookPath, {
      recursive: true,
    });
  }
};

/**
 * Cleans up hooks that are owned by the app for a given hook path.  Only cleans
 * hooks that start with "qhm_".
 *
 * @param {PathLike} hooksPath the path to the hooks to clean up
 */
const cleanOwnedHooks = async (hooksPath) => {
  const releaseHooks = await ls(hooksPath);

  if (Array.isArray(releaseHooks)) {
    for (const file of releaseHooks) {
      if (file && file.name.startsWith("qhm_")) {
        await rm(join(file.path, file.name));
      }
    }
  }
};

/**
 * Installs a hook to the host system.
 *
 * @param {string} iommuGroup the IOMMU group the hook is for
 * @param {string} hookName the name of the hook
 * @param {string} fileName the name of the file to install from the qemu_hook_skeleton directory
 */
const installHook = async (
  iommuGroup,
  hookName,
  fileName,
  useOwnHooks
) => {
  const hookTemplatePath = useOwnHooks
    ? join(env.QHM_HOOKS_DIR, hookName, fileName)
    : join(env.QHM_HOOKS_DIR, "hooks", hookName, fileName);

  const hookPath = join(
    HOOKS_ROOT,
    hookName,
    fileName.replace("device", sanitize(iommuGroup))
  );

  const template = await readFile(hookTemplatePath, "utf8");

  await writeFile(hookPath, renderHookTemplate(template, iommuGroup));

  await chown(hookPath, 0, 0);

  await chmod(hookPath, "755");
};

export { cleanHooks, installHook, makeHookDirectories, renderHookTemplate };
