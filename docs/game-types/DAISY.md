# DAISY

[DAISY](https://github.com/nullmoth/daisy) converts a program into a Mac application for the current Mac. **Play** prepares the app on first use and starts its executable. Subsequent launches reuse the conversion. Audio plug-ins have a separate [Convert action](#audio-plug-ins).

## Choosing a runtime

Games that MacLauncher already recognizes keep their game type, inspector tools and usual runtime. **DAISY** appears in the runtime menu when the selected program is compatible.

| Input | Selection |
| --- | --- |
| [macOS Game](MACOS.md) | An Intel application bundle with an i386 executable and no 64-bit slice. On Apple silicon, Intel bundles with x86_64 code and no arm64 slice also qualify. |
| [Windows Game](WINDOWS.md) and games with a Windows build | The selected x86 or x64 Windows executable and its game folder. DAISY runs independently of Wine, installed bottles and Wine translator settings. |
| [Java](JAVA.md) | An executable JAR whose manifest names a main class. DAISY compiles the program ahead of time and can download a Java toolchain. The Java runtime's JVM settings apply only to the original JAR launch. |
| An engine with a compatible Mac or Linux build | The detected app, Linux executable or AppImage. Engine-specific settings for other runtimes stay separate. |

DAISY is also a game type for the following inputs when another engine has no match.

- **Linux programs** include little-endian ELF executables and position-independent executables, with or without a file extension. Detection checks the program header and entry point. DAISY supports x86, x86_64 and arm64 programs. Its converters for 32-bit ARM, little-endian MIPS, little-endian PowerPC 64 and RISC-V 64 have more limited coverage.
- **Linux folders** can contain a program directly, in `bin` or in `usr/bin`. When there are several programs, import offers a choice. A folder that also contains a Windows executable follows Windows selection. Selecting the Linux program directly chooses that build.
- **Linux distributions** include AppImages, Debian and RPM packages, Snap and SquashFS images, Flatpak bundles, references and extracted applications, and Makeself installers. A Flatpak reference describes a download. Ordinary shell launchers keep their usual script handling.
- **Archives and installers** include tar archives with optional gzip, bzip2, xz or zstd compression, program ZIPs, Windows Installer packages and Mac disk images. Detection recognizes the container and, for ZIPs, inspects its directory. Conversion determines which enclosed program can run. Selecting an extracted program gives an explicit choice.

Detection and runtime selection work offline. A recognized format does not guarantee that DAISY can translate the program, its libraries or every graphics API it uses. The [publisher's compatibility notes](https://github.com/nullmoth/daisy#what-works) cover program and engine restrictions.

## Installation and conversion

**Runtimes → DAISY** lists the publisher's [Mac releases](https://github.com/nullmoth/daisy/releases). **Reload versions** updates the catalog. **Play** and **Convert** offer to download a missing runtime and continue after approval. DAISY needs macOS 13 or later and Apple's command line developer tools. If those tools are missing, the launcher offers to open the system installer. Conversion can resume on the next attempt after installation.

The first conversion can take several minutes. It may fetch additional tools, libraries or package contents. The selected version must support an app output folder and, for plug-ins, a plug-in output folder. Selecting a specific executable inside a program folder requires the program selector in DAISY 1.3 or a later compatible release.

MacLauncher checks the input again at launch. It rebuilds a missing conversion or one whose program, selected runtime or target processor has changed. Conversion uses a temporary output folder. Only completed output replaces an earlier app or plug-in export. The original input stays read-only. For a loose program or library in the home folder, Applications, Desktop, Documents or Downloads, the converter receives that file alone. Programs that depend on neighboring files need a game folder of their own.

For an older universal Mac bundle that also contains PowerPC code, DAISY receives an Intel slice in a temporary copy. The original app and installed DAISY tools remain unchanged. Compatibility with legacy system libraries and C++ code depends on the selected DAISY release. The [32-bit Mac runtime](MACOS.md) remains available for i386 games.

## Storage and saves

| Content | Location |
| --- | --- |
| Downloaded `DAISY.app` | The DAISY installation under `runtimes/daisy` in MacLauncher app data |
| Converted app | `games/<game-id>/runtimes/daisy/output/Apps` in MacLauncher app data |
| Conversion log | `games/<game-id>/runtimes/daisy/conversion.log` in MacLauncher app data |
| DAISY game files | `~/Library/Application Support/DAISY/Games/<title>` |
| DAISY's shared tools and caches | `~/Library/Application Support/DAISY` |

The game runs with its normal home directory. DAISY and the game choose the locations of saves, preferences and other files. MacLauncher leaves those paths unchanged and offers no save location override. **Open Windows files** for a DAISY launch opens the converted game's DAISY folder. Files in DAISY's own data folder remain separate from the launcher entry and its runtime installation.

DAISY names its game folders by title. MacLauncher protects existing folders belonging to other conversions. If two inputs would produce the same title, giving the second input a distinct name avoids a collision.

## Graphics and launch controls

MacLauncher starts and tracks the converted Mac executable. **Stop**, window activation and the shared [graphics controls](../graphics/README.md) apply to that process. Graphics libraries match the Mac processor, including when the original game is 32-bit. The converted app can use a Retina backing surface. The game's internal render resolution and the selected scaling filter still determine how image details appear. Nearest-neighbor scaling preserves hard pixel edges at integer factors.

Apps that DAISY places in the macOS App Sandbox keep that sandbox. MacLauncher applies the game's network setting there and supplies access to the selected graphics libraries, model files and the game's graphics output folder. DAISY's native Direct3D shader tools inherit the game's sandbox when compiling shaders. The changes apply to the converted app only.

The game must supply suitable frames for the selected graphics features. Temporal methods that require depth and motion vectors still need those inputs.

## Audio plug-ins

Import accepts Windows x86 and x64 VST 2 DLLs, Windows VST 3 files and bundles, older i386 Mac VST and Audio Unit bundles, and x86_64 Linux VST 2 shared objects. A collection of plug-ins can be imported as a folder or ZIP. For loose libraries in ZIPs, detection reads at most 16 candidate entries within a 16 MiB budget. Larger libraries can be selected after extraction.

The **Audio plug-ins** group in the inspector offers **Convert** and **Reveal**. **Convert** builds the available formats, then opens `games/<game-id>/runtimes/daisy/output/Plug-Ins` in MacLauncher app data. **Reveal** reopens that folder. Output can include VST, VST3, Audio Unit and CLAP bundles. Installation and scanning in an audio host are separate. Conversion leaves the system and user audio plug-in folders unchanged. Plug-ins have no Play or game graphics controls.
