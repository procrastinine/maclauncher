---
title: CrossOver, Sikarugir and WineCX
description: "The WINE runtimes in MacLauncher for macOS: free Sikarugir and WineCX, downloaded and set up for you, and CrossOver, used from your own installation. How they differ, how to choose, and where each game's Windows files live."
head:
  - tag: title
    content: "CrossOver vs Sikarugir vs WineCX on Mac: MacLauncher's WINE runtimes | MacLauncher"
sidebar:
  order: 1
---

[WINE](https://www.winehq.org/) is the compatibility layer that lets Windows programs run on macOS, and on a Mac it usually comes as a *distribution*: a WINE build packaged with graphics translators and the libraries the Mac needs. MacLauncher can run games with several of them. [Sikarugir](https://github.com/Sikarugir-App/Sikarugir) is a free distribution published on GitHub, and MacLauncher downloads it for you. [CrossOver](https://www.codeweavers.com/crossover/) is the commercial one, a paid app from CodeWeavers that you buy and install yourself. [WineCX](https://github.com/dappermint/winecx-gptk) is free as well and downloaded for you, and its WINE comes from CrossOver's own changes. Every game that can use WINE offers Sikarugir and WineCX, and it also offers CrossOver whenever MacLauncher finds or has registered a CrossOver application.

MacLauncher runs all three on one shared WINE layer. Settings, translator choices, private Windows environments, graphics effects, DLSS support and the Steam client bridge work the same way for each, so what differs is mostly where the WINE comes from and what it includes.

## Sikarugir

Sikarugir's publisher releases WINE engines (builds of WINE itself) together with matching Template packages, which hold the support libraries and [graphics translators](/maclauncher/windows/graphics-translators/) for each engine. Used on its own, Sikarugir means installing its Creator app, building a "wrapper" app for each game and setting it up yourself. MacLauncher skips all of that. It downloads the engines directly and keeps as many versions as you like. The first time you press **Play**, it also sets up a private Windows environment for the game (a ["prefix"](https://gitlab.winehq.org/wine/wine/-/wikis/FAQ), or "bottle").

Sikarugir is the default runtime for Windows Game entries, and games of other types offer it as an alternative. You can install versions in advance from **Runtimes → Wine · Intel → Sikarugir**, or let Play download one when a game first needs it. Each installed version stays selectable, and a game's **Version** selector can choose a particular one for that game.

Current Sikarugir engines need macOS 14 or later, and MacLauncher reads each engine's requirement from its files during installation. The graphics translators in each Template have requirements of their own. DXMT, an open-source translator from Direct3D 10 and 11 to Metal, starts at macOS 14 on a compatible GPU, while D3DMetal, Apple's translator from its Game Porting Toolkit, needs Apple Silicon and the macOS version that its installed framework requires. If an installation is ever incomplete, **Install** in Runtimes replaces it, or Play offers to download it again before the game starts. Either way, each game's private Windows environment and saves are kept.

## CrossOver

If you own CrossOver, MacLauncher finds it in your Applications folder and offers it alongside Sikarugir. You can register more copies with **Add CrossOver…** in Runtimes, such as a preview build or an older version you want to keep, and choose a different one for each game. CrossOver's updates and licensing stay with CodeWeavers. MacLauncher only points games at the copy you pick, and it never changes the CrossOver application itself.

When you update CrossOver in place, games keep using it with their existing bottles. If a game's selected copy goes missing, though, MacLauncher won't swap in another one on its own; put it back, or add its new location in **Runtimes**.

## WineCX

WineCX is a free WINE runtime published by dappermint. It takes CodeWeavers' CrossOver changes to WINE and rebases them onto a current WINE release. Because its WINE follows CrossOver's internals, Apple's D3DMetal can load into it the same way it loads into CrossOver.

Like Sikarugir, WineCX is downloaded from GitHub after MacLauncher asks you, and each download is checked against both GitHub's checksum and the publisher's own checksum file. **Runtimes → Wine · Intel → WineCX** lists the releases, and an installed version is labeled with its WINE version, such as **WineCX 4.8.1 · Wine 11.19**, along with the translators it includes.

Each release comes with DXMT, DXVK, MoltenVK and GStreamer video codecs. The DXVK in the current release has no 64-bit DXGI library (the DirectX component that sets up the display and lists the GPUs), so MacLauncher offers it to 32-bit games only. D3DMetal isn't included. Instead, you can install a D3DMetal version in **Runtimes → Graphics → DirectX → Metal**, for example from Sikarugir's Template releases or your own copy of Apple's Game Porting Toolkit, and pick it for Direct3D 11 or 12. Every other translator in Runtimes works with WineCX as it does with Sikarugir, including the DXVK and vkd3d-proton releases that pair with MacLauncher KosmicKrisp. Left on its automatic choice, WineCX uses its DXMT for Direct3D 10 and 11, WineD3D for Direct3D 8 and 9, WINE's own vkd3d for Direct3D 12 and its MoltenVK for Vulkan.

Current WineCX releases need macOS 26 or later. MacLauncher reads that requirement from the first few megabytes of a release before downloading the rest, so a version your Mac can't run is listed with **Requires macOS 26 or later** and never downloaded. WineCX has no wrapper or bottle format of its own, so each game always gets a private Windows environment. Every WineCX launch is also checked against the list of files MacLauncher recorded when it installed that version. A WineCX folder you already have, such as an extracted release, can be added with **Register custom…** in **Runtimes → Wine · Intel → WineCX**: MacLauncher checks its `Libraries` folder in place for the same WINE files a download needs, reads its processor and macOS requirement from those files, and never writes into it.

## MetalSharp Wine and Highball Wine

MetalSharp Wine and Highball Wine run natively on Apple Silicon. Both include FEX for x86 and x64 Windows programs. On macOS 27 or later, [installing or registering Game Porting Toolkit 4.0 beta 4](/maclauncher/windows/translator-versions/#game-porting-toolkit) adds Apple CrossArch to **x64 CPU translator** in Runtime Settings. The game keeps its Direct3D and Vulkan choices when switching translators.

MacLauncher downloads each runtime from its publisher's GitHub releases after consent and checks the publisher's checksum.

[MetalSharp Wine](https://github.com/metalsharp/MetalSharp-Wine) is a signed WINE application for Apple Silicon that runs x86 Windows programs through FEX, with its own Direct3D translation to Metal, so a game runs as an arm64 process without Rosetta. MacLauncher loads its graphics layer for effects, live controls and screenshots through the Metal or Vulkan libraries used by the game. MetalSharp Wine also includes its own DXVK and vkd3d-proton beside its Mullion Direct3D translation, and a game's Direct3D choices can pick each of them. MetalSharp's loader runs the selected backend. DXVK and vkd3d-proton use Vulkan. MetalSharp supplies MoltenVK by default, and a game can select a different Vulkan driver. With Vulkan, effects, live controls and screenshots use MacLauncher's WineVulkan helper. Play downloads the helper with consent when needed. MacLauncher runs that MoltenVK with its emulated sampler LOD bias turned off: on Apple GPUs whose samplers can't apply a bias themselves, the emulation keeps DXVK's presenter shader from compiling, so no frame would reach the window.

[Highball Wine](https://github.com/gauthierpiarrette/highball-engine) comes from the Highball engine releases: Apple Silicon builds that run through the signed WINE loader inside the Highball app, which are offered only while Highball is installed; until then its Runtimes tab says once that Highball isn't installed, in place of a list of versions that can't be installed. Its Intel builds can't be installed, because their downloads leave out the GStreamer and FFmpeg libraries that Highball installs beside them, and the Intel tab says that once in the same way. MacLauncher leaves the signed applications intact. While installing Highball's engine, it links the engine to Highball's loader and omits a broken link to optional GStreamer development headers. **Register custom…** checks and uses an existing copy in place. An Apple Silicon Highball engine needs a working link to the installed Highball app.

On Apple Silicon, a WINE build that comes with WineMetalGL, which runs OpenGL on Metal, gets effects, live controls and screenshots in OpenGL games too. For the session, MacLauncher swaps in its own OpenGL library that hands every call on to WineMetalGL, and Play downloads the small helper this needs along with the game's other downloads. Setting WINE's own OpenGL in the game's environment variables, with `OPENGL_BACKEND=wine` or `WINEMETALGL=0`, leaves WINE's OpenGL in place and skips the helper.

## Which one to use

CodeWeavers keeps CrossOver current with fixes for newer games, so if you own it, it's usually the better choice. You can make it the **Default Wine** for Windows Game in **Settings**, or pick it for a single game in the **Wine** menu of its inspector. Sikarugir stays the default because it's free and always available. On macOS 26, WineCX is the free way to get a CrossOver-style WINE on a current WINE release, with D3DMetal added from Runtimes.

The three share more than you might expect. They offer the same [graphics translators](/maclauncher/windows/graphics-translators/) from MacLauncher, the same [runtime settings](/maclauncher/windows/settings/) and the same [effects and upscaling](/maclauncher/windows/effects-and-upscaling/). What differs is what each distribution includes: its own WINE build, its own set of included translators and, for CrossOver and WineCX, CodeWeavers' changes. A few settings belong to one of them only. Sikarugir has an optional DirectDraw compatibility wrapper for old 32-bit games, for example, and CrossOver can report a different Windows version for a single launch.

## Original game files and separate Windows environments

When you press **Play**, the game runs in its original folder and reads its files there directly, without a private copy of the whole game folder. Each game does get its own Windows environment, though, which holds its registry, Windows profile and DLL overrides.

That environment is tied to the game. Updating CrossOver, switching to another Sikarugir or WineCX version or changing the graphics translator keeps it, along with any saves the game wrote to its Windows profile. The Windows version setting is the exception. In CrossOver, each Windows environment type (Windows 10, 11, 7 or XP) is its own bottle, and in Sikarugir and WineCX those four versions each get their own prefix. CrossOver normally links a bottle's Windows Documents and Desktop folders to your Mac's own, but MacLauncher replaces those links with private folders so that games don't write into your Mac folders. Once the game has been played, **Open Windows files** in the inspector shows its environment.

MacLauncher normally starts the original Windows executable. The exception is a camera or XeSS adapter, a small replacement DLL that has to sit next to the executable; [Effects and upscaling](/maclauncher/windows/effects-and-upscaling/) explains what these adapters are for. Such an adapter needs a small, separate launch folder with the executable and DLLs, although the game still runs in its original folder. Files that a game writes next to the adapted executable stay in that launch folder. The [runtime reference](https://github.com/procrastinine/maclauncher/blob/master/docs/runtimes/CROSSOVER.md) describes how the adapters handle files.

Removing a game from your library removes the Windows environments MacLauncher created for it and leaves the game files alone. Bottles and wrappers you made yourself are never removed, and [Existing bottles and wrappers](/maclauncher/windows/existing-bottles/) explains how to run a game in one.

## Game Mode and local network access

macOS has a Game Mode for games played full screen. It gives the game top priority on the CPU and GPU and lowers Bluetooth latency for wireless controllers and AirPods. macOS switches it on only for apps it knows are games, however, and a WINE program doesn't count as one by itself. For Sikarugir and WineCX games, MacLauncher therefore starts the game from a small app bundle of its own, filed in the games category, and macOS turns Game Mode on once the game is full screen and in front. CrossOver games run from CrossOver's own WINE program, which doesn't declare itself a game. MacLauncher itself is filed under entertainment, so Game Mode stays off while the library is open.

Because macOS treats that bundle as an app, macOS 15 and later also ask you whether it may use the local network, the same question any Mac app gets before it can find devices nearby. Each WINE runtime has its own bundle, so the question comes at most once for Sikarugir and once for WineCX, the first time one of their games uses the local network, and its explanation names the runtime. Your answer covers every game and every version of that runtime, and you can change it later in **System Settings → Privacy & Security → Local Network**. Play never waits for the answer, because WINE's background programs start outside the bundle; only the game's own local network use waits until you answer. Most games use the local network only for LAN multiplayer or nearby devices, and Internet access doesn't depend on it.

The game's **Network access** checkbox still applies on top of this answer. With it off, the game stays cut off from your local network whatever you answered, as [Network and privacy](/maclauncher/tools/network-and-privacy/#network-access-for-each-game) explains.

## Rosetta

Sikarugir, WineCX and the usual CrossOver releases run WINE as an Intel program, so on Apple Silicon they need [Rosetta 2](https://support.apple.com/en-us/102527), Apple's translator for Intel code. A CrossOver build whose WINE is an ARM64 program runs WINE natively and leaves the game's Intel code to FEX, an emulator that runs x86 code on ARM processors. If Rosetta isn't installed yet, MacLauncher asks and installs it through the normal macOS prompt.

Further reading: the [Wine runtimes](https://github.com/procrastinine/maclauncher/blob/master/docs/runtimes/WINE.md), [CrossOver](https://github.com/procrastinine/maclauncher/blob/master/docs/runtimes/CROSSOVER.md), [Sikarugir](https://github.com/procrastinine/maclauncher/blob/master/docs/runtimes/SIKARUGIR.md) and [WineCX](https://github.com/procrastinine/maclauncher/blob/master/docs/runtimes/WINECX.md) reference pages, and CodeWeavers' [CrossOver Mac user guide](https://www.codeweavers.com/support/docs/crossover-mac/index).
