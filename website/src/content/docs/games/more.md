---
title: Mac apps, retro and more
description: "Native macOS apps and scripts, 32-bit Mac apps, DOS games on DOSBox Staging, Doom-engine games on UZDoom, Build-engine games on Raze, LucasArts games on DREAMM, ScummVM adventure games, Infinity Engine games on GemRB, Half-Life on Xash3D FWGS, MUGEN, HashLink and video playback."
head:
  - tag: title
    content: "32-bit Mac apps, DOS, Doom, Duke Nukem 3D, ScummVM and Infinity Engine games on Mac | MacLauncher"
sidebar:
  order: 5
---

This page covers the remaining game types that MacLauncher plays on a Mac, from Mac apps you already have to DOS games, classic shooters, classic adventure games and videos.

## Mac apps and scripts

<span id="runtime-native"></span>Mac apps, scripts and executables that no engine-specific game type claims are imported as the macOS Game type, and they run as they are. MacLauncher still adds a few things:

- The [graphics layer](/maclauncher/graphics/) adds shaders, upscaling and frame generation to any Mac app, whether or not it's a game.
- Indie Mac builds downloaded from the web are often blocked by [Gatekeeper](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web)'s quarantine and reported as "damaged". **Remove quarantine** in the inspector clears it.
- Scripts (`.sh`, `.command`, Python and others) and bare Mac executables can be launched from the library. **Make executable** fixes a missing permission bit.
- Your Mac games sit in the same library as everything else, with the same notes, tools and launchers.

### 32-bit Mac apps

macOS [dropped support for 32-bit apps](https://support.apple.com/en-us/103076) in Catalina, which stranded a lot of older Mac games. MacLauncher can run them again with the 32-bit Mac runtime, [mac32](https://github.com/Shagulka/mac32), which loads a 32-bit Intel app inside a 64-bit process and bridges its system calls to current macOS. MacLauncher picks it automatically for apps that are only 32-bit, such as the old Mac build of [Portal 2](https://store.steampowered.com/app/620/Portal_2/). Each mac32 release states the macOS version it needs, which MacLauncher reads from the download, and on Apple Silicon it also needs [Rosetta](https://support.apple.com/en-us/102527).

On macOS 14 or later, you can also pick [32Silicon](https://github.com/JacksonDam/32Silicon) in the game's **Runtime** menu. On Apple silicon it translates the game as you play, without Rosetta. MacLauncher opens the original app directly, so there's no need to patch a Steam installation or export a new copy. If you import a standalone 32-bit Intel Mac executable, MacLauncher picks 32Silicon automatically.

More about [macOS Game](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/MACOS.md), [32-bit Mac](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/MACOS.md#32-bit-mac) and [32Silicon](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/MACOS.md#32silicon).

## Converting programs with DAISY

[DAISY](https://github.com/nullmoth/daisy) builds a Mac app for the processor in the current Mac. It appears as a runtime choice for 32-bit Intel Mac apps, compatible Windows programs and executable Java archives. On Apple silicon it can also convert Intel-only 64-bit Mac apps.

Linux programs, AppImages, Debian and RPM packages, Flatpaks and other supported archives can go straight into the library. The first **Play** can take several minutes while DAISY converts the program. MacLauncher keeps the app in its own data folder for later launches. Game files stay in DAISY's usual location.

Audio plug-ins have a **Convert** button. It opens the folder containing the Mac plug-ins so they can be installed for an audio host.

The [DAISY guide](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/DAISY.md) lists the input formats, requirements and storage locations.

## DOS games

DOS games run on [DOSBox Staging](https://www.dosbox-staging.org/). This one really is an emulator, which is fine: these games are tiny, and the PCs they expect no longer exist. Import the game's folder, or its `.exe`, `.com` or `.bat` file when the folder has several programs, and play.

Some DOS games have a better option than emulation. When a DOS game's folder holds the main data file of a Doom-engine, Build-engine or DREAMM game, that engine shows up as another runtime in the game's inspector, so the same entry can run natively through one of the source ports described below. MacLauncher checks the folder each time the library loads, so DOS games you imported earlier get the choice too.

Example games: DOOM, Prince of Persia.

Guide: [DOS](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/DOS.md)

## Doom-engine and Build-engine games

The famous 1990s shooters from id Software and 3D Realms no longer need DOS at all. Their engines were released as source code long ago, and community **source ports** have turned them into modern programs that read the original game data. MacLauncher uses two of them, in each case the project's own native macOS app:

- [UZDoom](https://github.com/UZDoom/UZDoom) plays Doom-engine games: Doom, Doom II, Final Doom, Heretic, Hexen, Strife, Chex Quest, Freedoom and other games that ship a main game file, which the engine calls an IWAD. Import the `.wad`, `.ipk3` or `.pk3` file, or the folder that holds it.
- [Raze](https://github.com/ZDoom/Raze) plays Build-engine games: Duke Nukem 3D and its add-ons, Blood, Shadow Warrior, Redneck Rampage, PowerSlave (Exhumed), NAM and World War II GI. Import the game's `.grp` file (or Blood's `BLOOD.RFF`, PowerSlave's `STUFF.DAT`), or the folder that holds it.

When a folder holds several main game files, such as Freedoom's two phases or Duke Nukem 3D with an add-on, import asks which one you mean, and each becomes its own entry. Both engines are downloaded from their GitHub releases the first time you press **Play**. Your game files stay as they are: each engine's configuration, saves, screenshots and logs live with the game in MacLauncher's data, and **Stop** asks the engine to quit normally. Video, audio and controls are set in the engine's own menus, and UZDoom loads add-ons from **Launch arguments**, for example `-file <path>`.

Example games: DOOM, Heretic, Duke Nukem 3D, Blood.

Guides: [Doom engine (UZDoom)](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/DOOM_ENGINE.md), [Build engine (Raze)](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/BUILD_ENGINE.md)

## LucasArts games on DREAMM

[DREAMM](https://dreamm.aarongiles.com/) is Aaron Giles' emulator for LucasArts, Lucasfilm and Lucas Learning games. It runs as a native Mac app, emulates the original DOS or Windows release, and reads the game's files in place. MacLauncher uses it for the LucasArts titles that no other game type covers: Star Wars: Dark Forces, Outlaws, Star Wars: Yoda Stories and Indiana Jones and His Desktop Adventures. Import the game's main data file, such as `DARK.GOB`, or its folder; DREAMM works out the exact release, language or demo by itself. The SCUMM adventures stay with ScummVM, below.

DREAMM is freeware, downloaded from its own site the first time you press **Play**. Saves and DREAMM's settings stay with the game in MacLauncher's data, and the game folder isn't changed.

Example games: Star Wars: Dark Forces, Outlaws.

Guide: [LucasArts (DREAMM)](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/DREAMM.md)

## Classic adventure games

[ScummVM](https://www.scummvm.org/) runs hundreds of point-and-click adventures from their original data files: LucasArts [SCUMM](https://en.wikipedia.org/wiki/SCUMM) games, Sierra's SCI and AGI games, Adventure Game Studio games and many more. MacLauncher recognizes the common folder layouts of these games on import as the ScummVM game type, and it downloads ScummVM itself when you first press **Play**.

Example games: The Secret of Monkey Island, Day of the Tentacle.

Guide: [ScummVM](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/SCUMMVM.md)

## Infinity Engine

[Infinity Engine](https://en.wikipedia.org/wiki/Infinity_Engine) games and mods, the Baldur's Gate family, run on [GemRB](https://gemrb.org/), which plays the original game data as a native macOS program. [Near Infinity](https://github.com/Argent77/NearInfinity) is available in the inspector for browsing and editing their resources.

Example games: Baldur's Gate, Planescape: Torment and Icewind Dale.

Guide: [Infinity Engine](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/INFINITY_ENGINE.md)

## Half-Life

[Half-Life](https://store.steampowered.com/app/70/HalfLife/) runs on [Xash3D FWGS](https://github.com/FWGS/xash3d-fwgs), an open-source engine compatible with GoldSrc, the engine Valve built for the original game. Xash3D FWGS plays the data from your own copy as a native Mac program, on Apple Silicon or Intel, without [WINE](https://www.winehq.org/), the compatibility layer for Windows programs. Import your Half-Life folder, such as the Steam installation, and press **Play**: the engine and Half-Life's game code are downloaded the first time.

Mods that run on Half-Life's own game code, such as map packs, work the same way when you import the mod's folder from inside the Half-Life folder. Mods that bring their own Windows game code, Opposing Force and Blue Shift among them, can't load into a Mac engine, so they run through WINE in [Sikarugir, WineCX or CrossOver](/maclauncher/games/windows/) from the Half-Life entry instead.

Saves and settings stay in MacLauncher's data, and the game folder itself is never changed.

Guide: [Half-Life (Xash3D FWGS)](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/HALF_LIFE.md)

## MUGEN and Ikemen GO

[MUGEN](https://en.wikipedia.org/wiki/Mugen_(game_engine)) fighting-game content runs on [Ikemen GO](https://github.com/ikemen-engine/Ikemen-GO), an engine compatible with MUGEN characters, stages and screenpacks. Ikemen GO 1.0 runs on Apple Silicon with macOS 14 or later, and version 0.99 is an Intel build that runs directly on Intel Macs and through Rosetta on Apple Silicon.

Guide: [MUGEN / Ikemen GO](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/MUGEN.md)

## HashLink and Haxe

[Haxe](https://haxe.org/) games compiled for the [HashLink](https://hashlink.haxe.org/) virtual machine run on HashLink, using its Intel VM through Rosetta on Apple Silicon.

Haxe games compiled to native Windows code instead are a separate game type, Haxe native build. They have no Mac runtime, so MacLauncher recognizes them and offers its inspection tools, but plays them through WINE in Sikarugir, WineCX or CrossOver.

Example games: Dead Cells and Northgard (HashLink).

Guides: [HashLink](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/HASHLINK.md), [Haxe native build](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/HAXE.md)

## Videos

MacLauncher also plays videos, through [mpv](https://mpv.io/), so that the same upscalers, anime-oriented shaders, neural restoration and effect chains you use for games work on video too. mpv comes in Apple Silicon and Intel builds, and the Intel build of mpv 0.41 needs macOS 15. The effects have their own [hardware requirements](https://github.com/procrastinine/maclauncher/blob/master/docs/runtimes/SYSTEM_REQUIREMENTS.md#graphics).

Drop in a video file, or a folder of videos to get a playlist. Playback resumes where you stopped, and subtitles are supported. The [uosc](https://github.com/tomasklaen/uosc) interface and [thumbfast](https://github.com/po5/thumbfast) timeline previews are on by default, and Play offers to download them the first time. Plugins are installed, updated and removed in **Runtimes → mpv player → Plugins**, where each plugin's **Versions** lists its upstream releases for installing an earlier one, removing a copy or choosing the default, and **Add plugin** brings in other mpv plugins from GitHub or a local file; the switches that turn each one on or off are in **Settings → Video**. To use scripts of your own without installing them through MacLauncher, **Additional scripts** in a video's settings loads them from where they are. You can also preview a video with your effects applied and export the result.

Guide: [Video](https://github.com/procrastinine/maclauncher/blob/master/docs/game-types/VIDEO.md)
