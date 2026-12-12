---
title: How games run on a Mac
description: "Virtual machines, emulators, compatibility layers like WINE, and native runtimes on a Mac: what each one does, and why MacLauncher prefers the last two."
head:
  - tag: title
    content: "How games run on a Mac: emulators, WINE, Rosetta and native runtimes | MacLauncher"
sidebar:
  order: 1
---

If you have tried to play a Windows game on a Mac, you have probably met a pile of terms: *[virtual machine](https://en.wikipedia.org/wiki/Virtual_machine)*, *[emulator](https://en.wikipedia.org/wiki/Emulator)*, *[WINE](https://www.winehq.org/)*, *[CrossOver](https://www.codeweavers.com/crossover/)*, *[Rosetta](https://support.apple.com/en-us/102527)*, *port*. Each of them gets a game running somewhere it wasn't built for, but they work in very different ways, and those differences decide how fast the game runs, how well it behaves and what can go wrong.

There are four main approaches, from the heaviest to the lightest, plus a fifth that rebuilds the program itself, either by hand for one game or automatically with a converter such as DAISY. MacLauncher uses the lightest approach that works for each game, and that choice explains most of its design.

## What a game actually needs

A game is a program, and a program expects three things from the machine it runs on.

First, it needs a CPU that understands its instructions. Compiled code is a list of instructions for one processor family: [x86-64](https://en.wikipedia.org/wiki/X86-64) for most Windows PCs and the PlayStation 5, and [ARM64](https://en.wikipedia.org/wiki/AArch64) for [Apple Silicon](https://en.wikipedia.org/wiki/Apple_silicon), phones and the Nintendo Switch.

Macs come with either kind: older ones have Intel x86-64 processors and newer ones have Apple Silicon. Both can run game engines built for macOS, and Apple's Rosetta translator lets Apple Silicon run many Intel programs as well. Running the ARM64 code of Android, iOS or Switch games directly, however, needs Apple Silicon. A Universal Mac download contains code for both processors, though some graphics features still work on only one of them. The [requirements reference](https://github.com/procrastinine/maclauncher/blob/master/docs/runtimes/SYSTEM_REQUIREMENTS.md) gives these details for each component.

Second, it needs an operating system. Games ask the OS to open windows, read files, play sounds and read the controller. Windows, macOS, Linux, Android and the consoles all offer these services, but each one offers them through its own interfaces ([APIs](https://en.wikipedia.org/wiki/API)).

Third, it needs a graphics API to draw with. On Windows that is usually [DirectX](https://en.wikipedia.org/wiki/DirectX), on macOS it is [Metal](https://developer.apple.com/metal/), and elsewhere it is [Vulkan](https://www.vulkan.org/) or [OpenGL](https://www.khronos.org/opengl/).

When a game runs on a machine that differs in one or more of these, something has to bridge the gap, and each approach below bridges it in its own way.

## Virtual machines: bring the whole computer

A *virtual machine* (VM), such as [Parallels Desktop](https://www.parallels.com/products/desktop/), VMware Fusion or [UTM](https://getutm.app/), runs a complete second operating system inside a window. If you install Windows in a VM, the game sees real Windows, with real Windows drivers, and doesn't know it's on a Mac.

That makes VMs very compatible, but the cost is high. A whole second OS uses memory and disk, and graphics have to cross the boundary between the VM and the Mac, which is usually the slowest part. On Apple Silicon a VM can only run an ARM operating system, so Windows on ARM then has to translate x86 games a second time. For games, a VM usually works, just not well.

MacLauncher doesn't use virtual machines.

## Emulators: pretend to be the hardware

An *emulator* recreates a different machine's hardware in software, including its CPU, graphics chip, sound chip and memory map. The original program runs unchanged, as if it were on the original hardware.

This is the classic way to play old consoles and old computers, and a good emulator is very faithful. It is also expensive, because every instruction of the original machine has to be imitated, often with many real instructions for each one. A modern Mac has power to spare for a 1990s DOS game, so there the cost doesn't matter. For a modern 3D game, though, full hardware emulation is usually far too slow.

MacLauncher uses emulators on purpose in two places, where the games are tiny and the machine they expect no longer exists: [DOSBox Staging](https://www.dosbox-staging.org/) for DOS games, and [DREAMM](https://dreamm.aarongiles.com/) for a handful of LucasArts games. The best-known DOS shooters, Doom and Duke Nukem 3D among them, don't even need that, because source ports of their engines (Mac programs built from the engines' released source code) read the original data natively.

## Compatibility layers: translate the conversation

A *[compatibility layer](https://en.wikipedia.org/wiki/Compatibility_layer)* doesn't imitate a whole computer. Instead, it lets the game's code run on the real CPU and *translates the game's requests to the operating system*. When a Windows game asks Windows to open a file or create a window, the compatibility layer does the equivalent thing on macOS.

The best-known compatibility layer is WINE, whose name stands for "Wine Is Not an Emulator". It reimplements the Windows APIs on top of macOS and Linux, and on a Mac it usually comes packaged with the extra libraries and graphics pieces that games need. CrossOver, a paid app from CodeWeavers, is the commercial, polished package of this kind. [Sikarugir](https://github.com/Sikarugir-App/Sikarugir), a free WINE distribution published on GitHub, and [WineCX](https://github.com/dappermint/winecx-gptk), dappermint's free WINE built from CrossOver's changes, are two more that MacLauncher can download and set up for you. [CrossOver, Sikarugir and WineCX](/maclauncher/windows/crossover-and-sikarugir/) compares the three.

Graphics have to be translated too, because Windows games draw with DirectX while macOS draws with Metal. A *graphics translator* turns DirectX calls into Metal calls. Some go there directly, as Apple's D3DMetal (part of its [Game Porting Toolkit](https://developer.apple.com/games/game-porting-toolkit/)) and the open-source [DXMT](https://github.com/3Shain/dxmt) do. Others go by way of Vulkan: [DXVK](https://github.com/doitsujin/dxvk) turns DirectX into Vulkan, and a Vulkan driver such as [MoltenVK](https://github.com/KhronosGroup/MoltenVK) then carries out that Vulkan work with Metal. [Graphics translators](/maclauncher/windows/graphics-translators/) explains each of them.

Apple Silicon adds one more step. Windows games are x86-64 code, while an M-series chip runs ARM64, so Apple's Rosetta 2 translates the x86-64 instructions into ARM64, both ahead of time and while the program runs. On a modern Mac, a Windows game in CrossOver therefore goes through two translations: Rosetta for the CPU and WINE for the operating system.

An Apple Silicon build of WINE takes Rosetta out of that picture. WINE then runs as native ARM64 code, and only the game's own x86-64 instructions still need translating. [FEX](https://github.com/FEX-Emu/FEX), an open-source translator that comes with these WINE builds, does that inside the WINE process, and Apple's CrossArch, part of the Game Porting Toolkit, can do the same job for 64-bit games. [Windows games on Apple Silicon](/maclauncher/rosetta/windows-on-apple-silicon/#fex-and-apple-crossarch) compares the two.

Compatibility layers are much lighter than VMs and much faster than emulators, which is why they are the usual way to play Windows games on a Mac. The translation is never perfect, though. Some Windows behavior has no exact macOS equivalent, and you can notice it in window handling, mouse input, audio or fullscreen switching.

### Not just Windows: consoles and phones

The same idea works for other platforms, and several of MacLauncher's runtimes for consoles and phones are compatibility layers in exactly this sense.

PlayStation 5 games are x86-64 programs, like PC games. [AnyPS5](https://github.com/boykopovar/AnyPS5) supplies its own versions of the PS5's system libraries, much as WINE supplies Windows DLLs. On Apple Silicon, [FEX](https://github.com/FEX-Emu/FEX) translates the game's x86-64 code inside an Apple Silicon AnyPS5 host whose system libraries are Apple Silicon code, so nothing runs under Rosetta. The other route converts the game's executable and modules into macOS programs, which an Intel Mac runs directly and Apple Silicon runs through Rosetta. Graphics go through Vulkan running on Metal. No part of this imitates PlayStation hardware.

The Nintendo Switch has an ARM64 CPU, the same instruction family as Apple Silicon, so once a Switch game has been prepared, its code runs directly on your Mac's processor. [nxnative](https://github.com/seedds/nxnative) provides the system services the game expects and turns its graphics into Metal, compiling the shaders ahead of time. That compilation is the preparation step you see the first time you launch a Switch game.

An Android app is mostly Java or Kotlin bytecode, often with native ARM64 libraries. MacLauncher's Android runtimes (MacLauncher Android, [AIM](https://github.com/hahnlee/aim) and [Mac.apk](https://github.com/kksimp/Mac.apk)) don't boot an Android phone in a VM. They run the Android *platform* on macOS. MacLauncher Android, for example, runs the real [Android 16](https://developer.android.com/about/versions/16) framework on Java, executes native ARM64 libraries directly on Apple Silicon, and maps windows, input, audio and graphics to their macOS equivalents. AIM stays closer to a real device by running Android's own [ART runtime](https://source.android.com/docs/core/runtime) with Android services, although it still has no Linux kernel or virtual machine.

iPhone and iPad apps are already ARM64 programs for an Apple operating system, so Apple Silicon Macs can run them almost as they are. [PlayCover](https://github.com/PlayCover/PlayCover)'s [PlayTools](https://github.com/PlayCover/PlayTools) framework adds the missing pieces, such as keyboard and mouse mapping.

When this site calls these runtimes "like WINE", it means that the game's own code runs on your real CPU (directly, or through Rosetta) while a layer translates what the game asks of its home platform into macOS.

## Native runtimes: use the engine that already runs on macOS

The lightest approach skips translation entirely. Most games aren't written from scratch but built on an *[engine](https://en.wikipedia.org/wiki/Game_engine)* such as [Ren'Py](https://www.renpy.org/), [RPG Maker](https://www.rpgmakerweb.com/), [Godot](https://github.com/godotengine/godot), [GameMaker](https://gamemaker.io/), [Unity](https://unity.com/), [LÖVE](https://love2d.org/) or KiriKiri. The engine is the program, and the game is largely *data* that the engine reads: scripts, maps, images and sounds. A Windows release of a game usually bundles the Windows build of its engine next to that data.

Many engines also exist for macOS, either from their authors or as open-source reimplementations. If you point the macOS engine at the game's data, the game runs natively, with no WINE, no Rosetta and no emulation. Some examples:

- A Ren'Py visual novel runs on the Ren'Py SDK for macOS.
- An RPG Maker MV or MZ game is a web app, so it runs on [Electron](https://www.electronjs.org/) or [NW.js](https://nwjs.io/).
- An RPG Maker XP, VX or VX Ace game runs on [MKXP-Z](https://github.com/mkxp-z/mkxp-z), an open-source reimplementation of the RPG Maker player.
- A GameMaker game such as [UNDERTALE](https://undertale.com/) can run on [Butterscotch](https://github.com/ButterscotchRunner/Butterscotch) or on the official GameMaker macOS runner.
- A KiriKiri visual novel runs on [krkrsdl2](https://github.com/krkrsdl2/krkrsdl2), and a Siglus one runs on [siglus_rs](https://github.com/xmoezzz/siglus_rs).

MacLauncher calls this a *native runtime*, and most of the project is built around it. Native runtimes usually run faster, use less power and behave like proper Mac apps, so windows, fullscreen, mouse and audio work the way macOS expects. The hard part is matching the game to its engine. It has to be the right engine, often in the *exact* version the game was made with (Godot 4.5 data usually won't load in Godot 4.6), and it has to be configured correctly. That's tedious by hand, and doing it automatically is most of what MacLauncher does when you import a game.

## Decompilation and recompilation: rebuild the game itself

Fans can also rebuild a game as a native program instead of translating it while it runs. This is almost always done for older games, mostly console games from the N64 to the Xbox 360 era, rather than for modern releases, and there are two ways to get there.

A *decompilation* project reverse-engineers a game's machine code back into readable source code, function by function, until that source compiles into a byte-for-byte copy of the original. [Super Mario 64](https://github.com/n64decomp/sm64) and [The Legend of Zelda: Ocarina of Time](https://github.com/zeldaret/oot) are the landmark examples. Once the source exists, the game can be ported like any other program: [Ship of Harkinian](https://github.com/HarbourMasters/Shipwright) is a PC port of Ocarina of Time built on its decompilation.

A *static recompilation* is faster to make. A tool translates the console's machine code into C or C++ automatically, ahead of time, and the result is compiled for the new platform. [N64Recomp](https://github.com/N64Recomp/N64Recomp) produced [Zelda 64: Recompiled](https://github.com/Zelda64Recomp/Zelda64Recomp) for Majora's Mask, and [XenonRecomp](https://github.com/hedge-dev/XenonRecomp) did the same for the Xbox 360 version of Sonic Unleashed with [Unleashed Recompiled](https://github.com/hedge-dev/UnleashedRecomp).

Either way, the result is a true native program, as fast and well behaved as anything built for the Mac, and these projects often add widescreen, high frame rates and mods along the way. None of them ship the game itself; you supply the data from your own copy. Early projects took dedicated people years. AI models now do much of the decompiling and porting, so a new game no longer takes months or years, which is why there are so many of these projects.

A decomp or recomp project is a native runtime for exactly one game, whereas a native runtime is usually an engine shared by many. MacLauncher focuses on shared runtimes and doesn't package individual decomp and recomp games, because there are too many of them. The [awesome-decomp-games](https://github.com/SubmitGame/awesome-decomp-games) list tracks them, and some publish their own macOS builds, Ship of Harkinian and Zelda 64: Recompiled among them.

### DAISY: converting any program ahead of time

[DAISY](https://github.com/nullmoth/daisy) applies the recompilation idea to programs in general. It isn't a project built by hand for one game but a converter that runs on your own Mac. It takes a Windows, Linux or Java program, or an old Mac app that current macOS won't open, rewrites the program's code once for your Mac's processor, and links the result with DAISY's own Mac versions of what the program expects from its home platform: windows, Direct3D, OpenGL and Vulkan graphics, sound, controllers, files and threads. What comes out is an ordinary Mac app.

That puts DAISY between the other approaches. Like a native runtime, the result is native code, with no WINE, emulator or Rosetta, on Apple Silicon and Intel Macs alike. Unlike a native runtime, it doesn't replace the game's engine with a Mac build of that engine; it keeps the game's own program and translates that. Like WINE, it supplies the services of the game's original platform, but they're compiled into the app instead of answering the game's requests through a separate layer. And the processor translation happens once, during the conversion, instead of while the game runs, as it does with Rosetta and FEX.

The conversion has costs of its own. The first launch can take several minutes. Programs that write new machine code while they run, games with kernel anti-cheat and programs whose code is encrypted by DRM can't be converted, and DAISY says so instead of producing a broken app. Its [compatibility notes](https://github.com/nullmoth/daisy#what-works) list what works.

In MacLauncher, DAISY is one more runtime. It's offered beside WINE for compatible Windows executables, beside Java for executable JAR files and beside the 32-bit Mac runtime for old Intel Mac apps, and it's the runtime for Linux programs and packages, which have no other. The first **Play** converts the program, and later launches reuse the app. [Converting programs with DAISY](/maclauncher/games/more/#converting-programs-with-daisy) covers the details.

## Putting it together

| Approach | What runs the game's code | What it costs | In MacLauncher |
| --- | --- | --- | --- |
| Virtual machine | A whole second operating system | Memory, disk, slow graphics; ARM-only guests on Apple Silicon | Not used |
| Emulator | Software imitating the original hardware | A lot of CPU time | DOSBox Staging for DOS games, DREAMM for LucasArts games |
| Compatibility layer | Your real CPU (directly or through Rosetta), with OS calls translated | Translation gaps, some odd behavior | Sikarugir, CrossOver and WineCX for Windows; AnyPS5, nxnative, the Android runtimes and PlayCover for consoles and phones |
| Native runtime | The engine's own macOS build | Needs the right engine and version | Ren'Py, RPG Maker, Godot, GameMaker, Unity, LÖVE, visual-novel engines and many more |
| Decompilation / recompilation | The game itself, rebuilt as a native program | A separate project for each game, almost always an older one | Not packaged: one project per game |
| Ahead-of-time conversion | The game's own program, rewritten once for your Mac's processor and linked with the converter's Mac libraries | A conversion on first launch; programs that make machine code while running can't be converted | DAISY, for Windows, Linux, Java and old Mac programs |

MacLauncher tries native runtimes first and falls back to compatibility layers when there is no native option, keeping both available so you can switch. DAISY is offered beside them for the programs it can convert. In MacLauncher's terms, every game belongs to a *game type*, and each runtime is one way to play a game type. [Choosing a runtime](/maclauncher/background/choosing-a-runtime/) explains those terms and how to pick between runtimes, and [Games and runtimes](/maclauncher/games/) lists what's supported.

## Further reading

- [Wine](https://en.wikipedia.org/wiki/Wine_(software)) on Wikipedia: where WINE came from and how it reimplements Windows.
- [Rosetta](https://en.wikipedia.org/wiki/Rosetta_(software)) on Wikipedia: Apple's translators for the PowerPC-to-Intel and Intel-to-Apple-Silicon transitions.
- [Game Porting Toolkit](https://developer.apple.com/games/game-porting-toolkit/): Apple's tools for bringing Windows games to the Mac, including D3DMetal.
- [Game engine](https://en.wikipedia.org/wiki/Game_engine) and [runtime system](https://en.wikipedia.org/wiki/Runtime_system) on Wikipedia: the general ideas behind "engine" and "runtime".
- [Android runtime (ART) and Dalvik](https://source.android.com/docs/core/runtime): how Android runs app bytecode.

:::tip[Full reference]
The [game type pages](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/README.md) in the repository document the formats, settings, tools and runtimes of every game type.
:::
