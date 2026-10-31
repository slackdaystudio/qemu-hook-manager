# QEMU Hook Manager

QEMU Hook Manager (`qhm`) is a CLI tool that sets up **PCI passthrough** for libvirt/QEMU virtual machines. It lets you hand a physical device — typically a GPU and its HDMI audio controller — to a VM while the VM is running, and gives it back to the host when the VM shuts down.

It does this by installing [libvirt hook scripts](https://www.libvirt.org/hooks.html#etc-libvirt-hooks-qemu). libvirt runs these scripts automatically at points in a VM's lifecycle. The default scripts:

- **Before the VM starts:** detach the device from its normal host driver (for example `nvidia` or `amdgpu`) and attach it to `vfio-pci`, the kernel driver that lets QEMU hand the device to a VM.
- **After the VM shuts down:** detach the device from `vfio-pci` and rescan the PCI bus so the host driver picks it up again.

You choose which devices to pass through and which VMs should get them; qhm writes and wires up the scripts.

## Before you start

qhm automates the hook scripts, not the hardware and kernel setup underneath them. Before running it you need:

- A CPU and motherboard that support virtualization and an IOMMU (Intel VT-x/VT-d or AMD-V/AMD-Vi), with both enabled in your BIOS/UEFI.
- The IOMMU enabled in the Linux kernel, so that `/sys/kernel/iommu_groups/` is populated.
- libvirt and QEMU installed, with at least one VM defined.

[These notes](https://github.com/slackdaystudio/qemu-gpu-passthrough) walk through that setup. Follow steps 1–3 there, then use qhm in place of the remaining steps.

## Requirements

- Linux with root access (qhm writes to `/etc/libvirt/hooks`)
- Node.js 20+
- libvirt (`virsh`) and QEMU
- `lspci` (usually from the `pciutils` package)

## Installation

```bash
npm i -g @sentry0/qemu-hook-manager
```

### From a local checkout

```bash
git clone https://github.com/slackdaystudio/qemu-hook-manager.git
cd qemu-hook-manager
npm install
sudo npm run qemu-hook-manager
```

## Usage

1. Run `qemu-hook-manager` as root:

   ```bash
   sudo qemu-hook-manager
   ```

   If `sudo` can't find the command (common with nvm or other per-user Node installs), use `sudo "$(which qemu-hook-manager)"`.

2. Answer **no** to "Will you use your own hooks?" to use the built-in passthrough scripts. (See [Custom hooks](#custom-hooks) for the alternative.)

3. Pick the devices to pass through. Devices are listed under the IOMMU group they belong to.

   ![Pick Hardware](https://github.com/slackdaystudio/qemu-hook-manager/blob/69a292a160eff09469fd7d9bbe1ecb71b629d991/pick-hardware.png?raw=true)

   > **Pick every device in the group.** An IOMMU group is the smallest set of devices the hardware can isolate from each other, so the kernel will only hand a group to a VM as a whole. A GPU is usually in a group with its own audio controller (for example `07:00.0` and `07:00.1`); select both. PCI bridges listed in a group can be left alone.

4. Pick the VMs (libvirt calls them *domains*) that should get the devices. VMs that already have passthrough enabled are pre-selected; un-select one to turn passthrough off for it.

   ![Pick VMs](https://github.com/slackdaystudio/qemu-hook-manager/blob/69a292a160eff09469fd7d9bbe1ecb71b629d991/pick-vms.png?raw=true)

5. **The first time you run qhm, restart libvirt** so it notices the new hook script:

   ```bash
   sudo systemctl restart libvirtd
   ```

   On systems that use the split libvirt daemons, restart `virtqemud` instead.

You still need to add the device to the VM itself (in virt-manager: *Add Hardware → PCI Host Device*, or a `<hostdev>` entry in the domain XML). qhm makes the device *available* to the VM when it starts; the VM's configuration decides that it *uses* it.

### When your device shares a group with something you need

Sometimes the device you want to pass through shares an IOMMU group with something the host can't do without, like a USB controller, a network card or the chipset. Since a group can only go to a VM as a whole, you'd lose those devices too. Try these in order:

1. **Move the card to a different PCIe slot.** Slots wired straight to the CPU (usually the top x16 slot) often get their own group, while slots that run through the chipset tend to share one.
2. **Check your BIOS/UEFI** for an update or for settings such as ACS, IOMMU or "PCIe ARI" support. These can split groups up on some boards.
3. **As a last resort, use a kernel with the ACS override patch.** It makes the kernel treat devices as isolated even when the hardware doesn't say they are. You don't have to compile it yourself: prebuilt kernels such as [Liquorix](https://liquorix.net/) (Debian/Ubuntu), `linux-zen` (Arch) and the Proxmox kernel ship with it. Install one, add this to your kernel boot parameters and reboot:

   ```
   pcie_acs_override=downstream,multifunction
   ```

   Then run qhm again; your device should now show up in a group of its own. Check your kernel's documentation to confirm it supports the parameter.

   > **This weakens isolation between devices.** Devices the override splits apart may still be able to read each other's memory, so a VM with a passed-through device could reach devices left with the host. That's usually acceptable on a personal desktop. Avoid it where the VM runs untrusted code or the host holds sensitive data.

### Things to know

- **All passthrough-enabled VMs share one set of hooks.** Each one gets the same devices, so don't run two of them at the same time.
- **Re-running qhm adds devices; it doesn't remove them.** Scripts for devices you selected on an earlier run stay installed. To stop passing a device through, delete its `qhm_*` scripts from `/etc/libvirt/hooks/qemu.d/.qhm-passthrough/` (see the layout below).

### Command-line options

Every question can be answered up front with a command-line option. Supply all of them to skip the prompts entirely.

| Option          | Value                    | Example            | Notes |
|-----------------|--------------------------|--------------------|-------|
| `--iommuGroups` | PCI address of a device  | `07:00.0`          | Despite the name, this takes a device's **PCI address** (`bus:device.function`, as shown by `lspci`), not an IOMMU group number. Repeat for each device. |
| `--domains`     | VM name                  | `My-Awesome-VM`    | As listed by `virsh list --all`. Repeat for each VM. VMs left out have passthrough turned off. |
| `--useOwnHooks` | `yes` or `no`            | `no`               | `yes` to install your own scripts from `--hooksDir`. |
| `--hooksDir`    | Absolute path            | `/home/me/hooks`   | Only used with `--useOwnHooks=yes`. |
| `--verbose`     | (flag)                   |                    | More detailed log output. |

For example, to pass a GPU (`07:00.0`) and its audio controller (`07:00.1`) through to two VMs without any prompts:

```bash
sudo qemu-hook-manager --useOwnHooks=no \
  --iommuGroups=07:00.0 --iommuGroups=07:00.1 \
  --domains=My-Awesome-VM --domains=My-Other-Awesome-VM
```

### What gets installed

The command above produces this under `/etc/libvirt/hooks`:

```
/etc/libvirt/hooks/
├── qemu                       ← dispatcher libvirt calls for every VM event
└── qemu.d
   ├── My-Awesome-VM -> /etc/libvirt/hooks/qemu.d/.qhm-passthrough
   ├── My-Other-Awesome-VM -> /etc/libvirt/hooks/qemu.d/.qhm-passthrough
   └── .qhm-passthrough        ← the scripts, shared by every enabled VM
       ├── prepare
       │   └── begin           ← runs before the VM starts
       │       ├── qhm_bind_vfio_00000700.0.sh
       │       └── qhm_bind_vfio_00000700.1.sh
       └── release
           └── end             ← runs after the VM has shut down
               ├── qhm_unbind_vfio_00000700.0.sh
               └── qhm_unbind_vfio_00000700.1.sh
```

When libvirt starts or stops a VM it calls `/etc/libvirt/hooks/qemu`, which runs every executable script in `qemu.d/<VM name>/<hook>/<state>/`. Enabling passthrough for a VM just creates the `qemu.d/<VM name>` symlink; disabling it removes the symlink. You'll get one script per device, per hook.

## Custom hooks

Instead of the built-in scripts, you can have qhm install your own. Answer **yes** to "Will you use your own hooks?" (or pass `--useOwnHooks=yes --hooksDir=/path/to/hooks`) and point it at a directory laid out like this:

```
/path/to/hooks
├── prepare
│   └── begin
│       └── qhm_bind_vfio_device.sh
└── release
    └── end
        └── qhm_unbind_vfio_device.sh
```

This is the layout of the built-in hooks, and it's what qhm expects:

- **First level: the hook name** — *when* in the VM's lifecycle the script runs (`prepare`, `release`, …).
- **Second level: the state** — which phase of that hook (`begin`, `end`, …).
- **Inside: your scripts**, named `qhm_<name>_device.sh`. You can have more than one per state.

For example, a script that should run when a migration begins goes in `migrate/begin/qhm_<name>_device.sh`.

### Naming rules

- Keep the `qhm_` prefix. It marks the script as one qhm manages.
- Keep the `device` part and end in `.sh`. qhm installs a separate copy of each script **for every device you select**, replacing `device` with that device's address (`qhm_mything_device.sh` becomes `qhm_mything_00000700.0.sh`).
- Don't use the word `device` anywhere else in the name; only the first occurrence is replaced.

### Referring to the device in your script

Write `${IOMMU_GROUP_ID}` (with the braces) wherever you need the device. When qhm installs each copy, it replaces that text with the device's full PCI address, e.g. `0000:07:00.0` — the form used under `/sys/bus/pci/devices/`. The value is filled in at install time, not looked up when the script runs, and `$IOMMU_GROUP_ID` without braces is left alone.

```bash
#!/usr/bin/env bash
DEVICE="${IOMMU_GROUP_ID}"   # becomes DEVICE="0000:07:00.0"
echo "Preparing ${DEVICE}"
```

### Hook names and states

| Hook        | State   | Runs when                                           |
|-------------|---------|-----------------------------------------------------|
| `prepare`   | `begin` | Before libvirt allocates resources for the VM        |
| `start`     | `begin` | After resources are allocated, before QEMU starts    |
| `started`   | `begin` | After QEMU has started                               |
| `stopped`   | `end`   | After QEMU has stopped, before resources are freed   |
| `release`   | `end`   | After the VM has stopped and its resources are freed |
| `migrate`   | `begin` | When an incoming migration begins                   |
| `restore`   | `begin` | When the VM is restored from a saved state          |
| `reconnect` | `begin` | When libvirtd restarts and reconnects to a running VM |
| `attach`    | `begin` | When libvirt attaches to an externally started QEMU process |

Full details are in the [libvirt hooks documentation](https://www.libvirt.org/hooks.html#etc-libvirt-hooks-qemu).

## Development

### Running tests

The project uses [Vitest](https://vitest.dev/) for unit testing.

```bash
npm test               # run once
npm run test:watch     # watch mode
npm run test:coverage  # with coverage report
```

### Building

```bash
npm run build
```

### Linting and formatting

```bash
npm run lint
npm run check-format
npm run format
```

## Contributing

Contributions are welcome! Fork the repository and open a pull request with your changes.

## License

This project is licensed under the BSD 2-Clause License. See the [LICENSE](LICENSE) file for details.

## Contact

For questions or problems, please open an issue on the [GitHub repository](https://github.com/slackdaystudio/qemu-hook-manager/issues).
