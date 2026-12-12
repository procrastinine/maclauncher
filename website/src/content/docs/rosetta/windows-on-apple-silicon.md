---
title: Windows games on Apple Silicon
description: How Apple Silicon builds of Wine run Windows games with FEX and Apple CrossArch.
---

A Windows game asks for Windows services, even when it runs on a Mac. Wine answers those requests. When Wine itself is built for Apple Silicon, it can talk to macOS directly. FEX runs the game's Intel instructions inside that native Wine process. This is how an x86 Windows game can run without asking Rosetta to translate Wine.

For a 64-bit Intel game, **x64 CPU translator** in **Runtime Settings** also offers Apple CrossArch after [installing or registering Game Porting Toolkit 4.0 beta 4](/maclauncher/windows/translator-versions/#game-porting-toolkit) on macOS 27 or later. This choice belongs to the game's ARM64 Wine environment. A 32-bit helper still runs through FEX, and an Intel Wine build uses Rosetta on Apple Silicon.

MacLauncher offers **MetalSharp Wine** as a download from its publisher. It can also use a **CrossOver** installation with ARM64 Wine, including the builds from CodeWeavers' ARM64 preview. **Highball Wine** uses the signed loader in your installed Highball app. All three appear under **Wine · Apple Silicon** when their native Wine builds are available to MacLauncher. [MetalSharp Wine releases](https://github.com/metalsharp/MetalSharp-Wine/releases), [CrossOver ARM64 preview](https://www.codeweavers.com/blog/mjohnson/2026/7/31/crossover-preview-the-right-to-bear-arm64-on-mac), [Highball Wine releases](https://github.com/gauthierpiarrette/highball-engine/releases)

## FEX and Apple CrossArch

Both translators work the same way. Windows on ARM defines ARM64EC, a way for x64 code and ARM64 code to share one process, and an ARM64 Wine follows it: Wine itself and any ARM64EC or ARM64X Windows libraries run as native code, and a translator module turns only the remaining x64 code into ARM64. FEX and CrossArch are two such modules. Rosetta works differently: it translates a whole Intel process, Wine included.

| | FEX | Apple CrossArch |
| --- | --- | --- |
| Made by | The open-source [FEX](https://github.com/FEX-Emu/FEX) project | Apple, as part of the [Game Porting Toolkit](/maclauncher/windows/translator-versions/#game-porting-toolkit) |
| Comes with | MetalSharp Wine, Highball Wine and CrossOver's ARM64 builds | A Game Porting Toolkit 4.0 beta 4 or later, installed from MacLauncher Builds or registered from Apple's download |
| Translates | 64-bit (x64) and 32-bit (x86) Windows code | 64-bit (x64) Windows code |
| Needs | The Wine build's own requirements | macOS 27 or later |
| Chosen by | **Automatic** | **x64 CPU translator** in a MetalSharp Wine or Highball Wine game's **Runtime Settings** |

Switching between them changes only the x64 translator. The game keeps its Direct3D and Vulkan choices, and a 32-bit helper program still runs through FEX.

Graphics have their own part in this. The game still speaks Direct3D, while the graphics translator and driver get its pictures onto the screen. A Mac graphics library loaded by native Wine needs an Apple Silicon build of its own. [MacLauncher's Apple Silicon builds](/maclauncher/rosetta/apple-silicon-builds/)
