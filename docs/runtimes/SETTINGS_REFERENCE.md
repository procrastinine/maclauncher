# Runtime settings and inspector actions

This reference lists every game type's playback backends, runtime settings and inspector actions; the runtime guides describe the behavior behind them. Most runtime settings appear in two places: in **Settings** as defaults for the whole game type, and in a game's **Runtime Settings** as overrides for that game. Settings marked *per game* exist only in the inspector. When a backend also has common settings, those marked *(Advanced)* follow the others inside a collapsed **Advanced** group.

Backends with a translator choice (CrossOver, Sikarugir, WineCX, MacLauncher Android, Mac.apk, AnyPS5 and Prosper) also have an **Environment variables** section in a game's Runtime Settings. Global values for it are set in **Settings → Environment variables**, as [translator environment variables](TRANSLATOR_ENVIRONMENT.md) describes.

Some backends belong to another game type but are offered wherever they accept the game's input. These provider backends are marked *(provider)*, and their settings are listed under their own game type.

[DAISY](#daisy) also appears for compatible program files in other game types. The available choices depend on the Windows, Linux and Intel Mac builds found for each entry.

Under each game type, the line that starts with "Runtimes tabs" names the tabs in **Runtimes** where the versions that the game type uses are downloaded, updated or registered.

| Game type | Default backend | Backends |
| --- | --- | --- |
| [32-bit Mac](#32-bit-mac) | 32-bit Mac | 32-bit Mac, 32Silicon |
| [AI5WIN](#ai5win) | AI5-SDL2 | AI5-SDL2, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [AliceSoft](#alicesoft) | System 1–3 | System 1–3, System 3.5–3.9, System 4, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Android](#android) | MacLauncher Android | MacLauncher Android, Mac.apk, AIM |
| [BGI / Ethornell](#bgi--ethornell) | Program tools | Program tools, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Build engine (Raze)](#build-engine-raze) | Raze | Raze |
| [CatSystem2](#catsystem2) | Archive and script tools | Archive and script tools, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Construct](#construct) | Electron | Electron, NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [DAISY](#daisy) | DAISY | DAISY |
| [DOS](#dos) | DOSBox Staging | DOSBox Staging, UZDoom *(provider)*, Raze *(provider)*, DREAMM *(provider)*, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Doom engine (UZDoom)](#doom-engine-uzdoom) | UZDoom | UZDoom |
| [FAVORITE / FVP](#favorite--fvp) | RFVP | RFVP, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Flash](#flash) | Adobe Flash Player | Adobe Flash Player, Ruffle |
| [FNA / XNA 4](#fna--xna-4) | FNA | FNA, Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [GameMaker](#gamemaker) | Butterscotch | OpenGMK, Butterscotch, Official GameMaker, Game's macOS app, Inspect only, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [GameMaker HTML5](#gamemaker-html5) | Electron | Electron, NW.js, Game's macOS app |
| [Godot](#godot) | Godot | Godot, Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Half-Life (Xash3D FWGS)](#half-life-xash3d-fwgs) | Xash3D FWGS | Xash3D FWGS, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [HashLink (Haxe bytecode)](#hashlink-haxe-bytecode) | HashLink (Intel Mac; Rosetta on Apple Silicon) | HashLink (Intel Mac; Rosetta on Apple Silicon), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Haxe native build](#haxe-native-build) | Native build inspection | Native build inspection, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Infinity Engine (GemRB)](#infinity-engine-gemrb) | GemRB | GemRB, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [iOS / iPadOS](#ios--ipados) | PlayCover | PlayCover |
| [Java](#java) | Java | Java, DAISY *(provider)* |
| [KiriKiri](#kirikiri) | KiriKiri SDL2 | KiriKiri SDL2, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [LÖVE](#löve) | LÖVE | LÖVE, Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [macOS Game](#macos-game) | Native macOS | Native macOS, 32-bit Mac *(provider)*, 32Silicon *(provider)*, DAISY *(provider)* |
| [LucasArts (DREAMM)](#lucasarts-dreamm) | DREAMM | DREAMM |
| [MAGES.](#mages) | Impacto Windows HD | Impacto Windows HD, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Minori](#minori) | ReMinori | ReMinori, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [MUGEN / Ikemen GO](#mugen--ikemen-go) | Ikemen GO | Ikemen GO, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Nintendo Switch](#nintendo-switch) | nxnative | nxnative, Inspect only |
| [Nitroplus](#nitroplus) | Nitroplus | Nitroplus, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [NScripter](#nscripter) | ONScripter-Yuri | ONScripter-Yuri, ONScripter-EN, ONScripter-Yuri Web, External runtime, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [PlayStation 5](#playstation-5) | AnyPS5 | AnyPS5, Inspect only, Prosper *(provider)* |
| [Prosper](#prosper) | Prosper | Prosper |
| [Ren'Py](#renpy) | Ren'Py SDK | Ren'Py Patch, Ren'Py SDK, Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [RPG Maker 2000/2003](#rpg-maker-20002003) | EasyRPG Player | EasyRPG Player, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [RPG Maker MV](#rpg-maker-mv) | Electron | Electron, NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [RPG Maker MZ](#rpg-maker-mz) | Electron | Electron, NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [RPG Maker XP/VX/VX Ace](#rpg-maker-xpvxvx-ace) | MKXP-Z | MKXP-Z, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [ScummVM](#scummvm) | ScummVM | ScummVM, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Siglus / RealLive](#siglus--reallive) | Siglus | Siglus, RealLive (RLVM), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Tyrano](#tyrano) | Electron | Electron, NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Unity](#unity) | Unity Mono player | Unity Mono player, Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Video](#video) | mpv player | mpv player |
| [VNDS](#vnds) | VNDS-LOVE | VNDS-LOVE, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Web](#web) | Electron | Electron, NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |
| [Window capture](#window-capture) | Window capture | Window capture |
| [Windows Game](#windows-game) | Sikarugir | Sikarugir, CrossOver, WineCX, DAISY *(provider)* |
| [WOLF RPG Editor](#wolf-rpg-editor) | Browser Woditor | Browser Woditor, Electron *(provider)*, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)* |

## 32-bit Mac

Module `mac32`.

| Backend | Description and requirements |
| --- | --- |
| 32-bit Mac (default) | 32-bit Intel macOS applications · macOS version stated by each release · Rosetta on Apple Silicon |
| 32Silicon | 32-bit Intel Mac apps and executables · macOS 14 or later |

The Runtimes window has separate tabs for 32-bit Mac and 32Silicon.

### 32-bit Mac settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Application arguments | List |  | One argument per line. |
| Additional library directory | Text |  | An optional folder containing compatible 32-bit Mac libraries. |
| Game compatibility patches | On/Off | Off | Allows mac32 to apply its compatibility fixes in game memory. Fixes apply only to matching game-library versions; original files remain unchanged. |

### 32Silicon settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Application arguments | List |  | One argument per line. |
| Game compatibility fixes | On/Off | On | Allows 32Silicon to apply its built-in fixes for matching games during play. |

| Action group | Actions |
| --- | --- |
| Actions | Inspect binary |

## AI5WIN

Module `ai5`.

Backends: AI5-SDL2 (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: AI5WIN.

### AI5-SDL2 settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Game profile | Automatic; YU-NO (elf Classics); YU-NO English; Doukyuusei Windows; Doukyuusei 2 Windows CD; Kakyuusei 1998 CD; Isaku Renewal; Shuusaku; Ai Shimai | Automatic |  |
| Text capture | Off; Console; Clipboard | Off |  |
| Custom font | Text |  | Optional. Suitable runtime fonts are installed automatically. |

Inspector details: Game profile, Original file version, Version source, Script archive format.

| Action group | Actions |
| --- | --- |
| Advanced | Inspect data |

## AliceSoft

Module `alicesoft`.

Backends: System 1–3 (default), System 3.5–3.9, System 4, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: AliceSoft → Alice tools; AliceSoft → System 1–3; AliceSoft → System 3.5–3.9; AliceSoft → System 4; AliceSoft → System1–3 source; AliceSoft → System3.x source.

### System 1–3 settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Version | Default; installed or detected options | Default |  |
| Font override | Text |  | Optional local TTF/OTF. Bundled runtimes provide a default font automatically. |
| Game ID override | Text |  | Uses the upstream game ID for translated or modified games. |
| Text capture | Off; Console; Clipboard | Off |  |
| Start fullscreen | On/Off | Off |  |

### System 3.5–3.9 settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Version | Default; installed or detected options | Default |  |
| Font override | Text |  | Optional local TTF/OTF for both text styles. Bundled runtimes provide gothic and mincho fonts automatically. |
| Game ID override | Text |  | Uses the upstream game ID for translated or modified games. |
| Text capture | Off; Console; Clipboard | Off |  |
| Start fullscreen | On/Off | Off |  |

### System 4 settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Version | Default; installed or detected options | Default |  |
| Font override | Text |  | Optional local TTF/OTF for both text styles. Bundled runtimes provide gothic and mincho fonts automatically. |
| Text capture | Off; Console | Off |  |

Inspector details: Detected engine version, Engine family, Version confidence, Version evidence, Scenario format, AIN format version, Detected game ID, Compatibility.

| Action group | Actions |
| --- | --- |
| Live | Live variables |
| Source | Decompile; Reveal export |

## Android

Module `android`.

| Backend | Description and requirements |
| --- | --- |
| MacLauncher Android (default) | Android 16 · ARM64 / ARM32 · optional microG · Apple Silicon · macOS 13.0 or later |
| Mac.apk | ARM64 Android runtime with optional Google sign-in. · Apple Silicon · macOS version stated by each release |
| AIM | Original Android 16 with a Pixel Tablet display: 2560 × 1600 at 320 dpi. · Apple Silicon · macOS 26.0 or later · 1.95 GB system image |

Runtimes tabs: Tools → Apktool; Tools → JADX; MacLauncher Android → JVM; MacLauncher Android → ART; Mac.apk; AIM.

### MacLauncher Android settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Execution | JVM; ART | JVM | Android execution engine. Changes apply on the next launch. |
| Initial width | Number 64–8192 | `1280` |  |
| Initial height | Number 64–8192 | `800` |  |
| OpenGL ES backend | Metal; Vulkan; installed or detected options | Metal | Selects ANGLE's graphics backend for the next launch. Vulkan uses the selected Vulkan implementation. |
| Vulkan implementation | Text | `auto` | Selects an installed Vulkan implementation for Vulkan apps and ANGLE's Vulkan backend. Downloads are handled in Runtimes under Graphics → MoltenVK and KosmicKrisp. |
| Manual tilt *(per game)* | Off; Keyboard; Controller | Off | Provide virtual motion sensors. Keyboard uses Q/E to tilt left/right and R to recenter; Option + arrow keys and Option + 0 are also available. Controller uses the right stick. No physical motion or location is collected. |
| Keyboard touch joystick *(per game)* | Off; WASD; Arrow keys; WASD and arrow keys | WASD | WASD controls a virtual touch joystick by default while the mouse operates a second touch, such as a boost button. Joystick mapping pauses during text editing; Command shortcuts retain normal keyboard input. Applies on the next launch. |
| Joystick center X (%) *(per game)* | Number 0–100 | `18` | Horizontal center, measured from the left of the Android display. |
| Joystick center Y (%) *(per game)* | Number 0–100 | `75` | Vertical center, measured from the top of the Android display. |
| Joystick radius (%) *(per game)* | Number 0.01–50 | `12` | Drag distance as a percentage of the shorter Android display dimension. Diagonal movement keeps the same distance. |
| Allow ads | On/Off | Off | Allows connections to known advertising hosts, including rewarded ads. Off by default. Applies on the next launch; game settings can override the Android default. External web links always require confirmation. |
| Use microG *(per game)* | On/Off | Off | Enables installed Google services for this game without signing in. Changes apply on the next launch. |
| microG account *(per game)* | Text |  | Uses microG anonymously or with a shared account from Settings → Android. Changes apply on the next launch. |
| Audio input *(per game)* | Text |  |  |
| OBS camera *(per game)* | Text |  |  |

### Mac.apk settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Initial width | Number 64–8192 | `1280` |  |
| Initial height | Number 64–8192 | `800` |  |
| Graphics backend | Automatic; Metal; Vulkan (MoltenVK) | Automatic |  |
| Google integration *(per game)* | On/Off | Off | Enables Google account access for this application. Changes apply on the next launch. |
| Google account *(per game)* | Text |  | Uses Google services anonymously or with an account from Settings → Android. Changes apply on the next launch. |

| Action group | Actions |
| --- | --- |
| APK tools | Decompile APK…; Decode APK; Reveal decompiled APK; Inspect Android package |
| Files | Import files… |
| Google Play | Add to Google Play library |

## BGI / Ethornell

Module `bgi`.

Backends: Program tools (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Tools → msg-tool.

Inspector details: Archive format, Original executable version, Declared compatibility, Native support.

| Action group | Actions |
| --- | --- |
| Actions | Export text; Inspect programs; Export programs |

## Build engine (Raze)

Module `raze`.

Backends: Raze (default).

Runtimes tabs: Raze.

Raze has no runtime settings or inspector actions.

Inspector details: Game file.

## CatSystem2

Module `catsystem2`.

Backends: Archive and script tools (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Inspector details: Archive format, Native requirements, Support.

| Action group | Actions |
| --- | --- |
| Scripts | Export scripts |
| Advanced | Inspect archives; Inspect scripts; Export scene archive |

## Construct

Module `construct`.

Backends: Electron (default), NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: NW.js; Electron.

### Electron settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js (Patched) settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |
| Enable case-insensitive assets | On/Off | Off |  |
| Enable user scripts | On/Off | Off |  |

Inspector details: Construct runtime.

| Action group | Actions |
| --- | --- |
| Bundle | Refresh status; Extract bundle; Reveal extracted files; Remove extracted files |

## DAISY

Module `daisy` supplies the [DAISY runtime](../game-types/DAISY.md) and its version manager. It has no additional runtime settings. The inspector shows the input format and, for a folder with a selected executable, the program path.

| Action group | Actions |
| --- | --- |
| Audio plug-ins | Convert creates plug-ins in launcher data and opens the folder. Reveal reopens the folder. |

## DOS

Module `dosbox`.

Backends: DOSBox Staging (default), UZDoom *(provider)*, Raze *(provider)*, DREAMM *(provider)*, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: DOSBox.

### DOSBox Staging settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Fullscreen | On/Off | Off |  |
| Machine | SVGA; EGA; CGA; Tandy; PCjr; Hercules | SVGA |  |
| CPU cycles | Text | `auto` | auto, max or a positive number. |

Inspector details: Format, Bits.

| Action group | Actions |
| --- | --- |
| Actions | Inspect program; Decompile; Show export |

## Doom engine (UZDoom)

Module `uzdoom`.

Backends: UZDoom (default).

Runtimes tabs: UZDoom.

UZDoom has no runtime settings or inspector actions.

Inspector details: Game file.

## FAVORITE / FVP

Module `fvp`.

Backends: RFVP (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: RFVP; Tools → msg-tool.

### RFVP settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Text encoding | Japanese (Shift-JIS); Chinese (GBK); Unicode (UTF-8) | Japanese (Shift-JIS) | Japanese game data uses Shift-JIS; a translation patch can supply another encoding. |
| High-resolution text | On/Off | On | Renders text at the display scale. |

Inspector details: Script, Game resolution, Resource archives.

| Action group | Actions |
| --- | --- |
| Source | Export text |
| Assets | List assets; Extract assets; Show assets; Remove extracted assets |
| Advanced | Inspect game data |

## Flash

Module `flash`.

Backends: Adobe Flash Player (default), Ruffle.

Runtimes tabs: Flash → Flash Player; Flash → Ruffle; Flash → JPEXS FFDec.

| Action group | Actions |
| --- | --- |
| Flash tools | Export ActionScript; Export scripts and assets; Reveal export |

## FNA / XNA 4

Module `fna`.

Backends: FNA (default), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: FNA.

### FNA settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Use selected FNA framework | On/Off | On | Automatic framework compatibility. Off keeps the game's own framework when it is already compatible. |
| Convert portable x64 assemblies | On/Off | On | Converts compatible portable x64 assemblies automatically. |
| Allow software OpenGL | On/Off | Off | Software OpenGL for Macs without graphics acceleration; rendering can be slower. |
| Graphics driver | Automatic; OpenGL | Automatic |  |
| Game arguments | List |  |  |

Inspector details: Game assembly version, Game framework version, Framework, .NET target, CLR metadata, Compatibility, Managed entry point, Windows APIs, Native imports.

| Action group | Actions |
| --- | --- |
| Source | Decompile; Reveal source |
| Advanced | Inspect managed assemblies |

## GameMaker

Module `gamemaker`.

Backends: OpenGMK, Butterscotch (default), Official GameMaker, Game's macOS app, Inspect only, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: GameMaker → Official; GameMaker → Butterscotch; GameMaker → Classic (OpenGMK); GameMaker → GM8Decompiler; GameMaker → UMT; GameMaker → Graphics helper.

### Official GameMaker settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Graphics fallback | Automatic; Enabled; Disabled | Automatic | Uses software rendering when hardware OpenGL is unavailable. |
| Graphics helper | Use Runtimes selection; v5; v4; v3; v2; v1 |  | Uses the graphics helper version selected in Runtimes. Existing local profiles remain available. |

Inspector details: GameMaker family, Execution format, Header version (GMS2 may be stale), Detected engine format version, Version confidence, WAD version, Compatibility evidence, Extension declarations, Classic external definitions, Windows extensions requiring native support, Runtime compatibility, Last runtime build, Registered official Studio build, Official compatibility, Latest export.

| Action group | Actions |
| --- | --- |
| Tools | Decompile; Export textures and sprites; Reveal latest export |
| Advanced | Export inspection report; Export raw Studio chunks |

## GameMaker HTML5

Module `gamemaker-html5`.

Backends: Electron (default), NW.js, Game's macOS app.

Runtimes tabs: NW.js; Electron.

### Electron settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

Inspector details: Asset compiler version, Version evidence, Game app version, Detection reference.

## Godot

Module `godot`.

Backends: Godot (default), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Godot.

### Godot settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Prefer extracted project | On/Off | Off | Launch recovered project files when available. |

| Action group | Actions |
| --- | --- |
| Project | Recover project; Recover project again…; Reveal; Refresh status; Detect version; List packed files; Remove extracted files |
| Resources | Decompile GDScript…; Convert resources to text…; Convert resources to binary… |

## Half-Life (Xash3D FWGS)

Module `xash3d`.

Backends: Xash3D FWGS (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Xash3D FWGS.

Xash3D FWGS has no runtime settings or inspector actions.

Inspector details: Game folder, Game library.

## HashLink (Haxe bytecode)

Module `hashlink`.

Backends: HashLink (Intel Mac; Rosetta on Apple Silicon) (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: HashLink; HashLink → hlbc.

### HashLink (Intel Mac; Rosetta on Apple Silicon) settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Additional macOS native modules directory | Text |  | Modules must match the Intel HashLink runtime; Windows .hdll files are incompatible. |
| Application arguments | List |  |  |

Inspector details: Bytecode version, Bytecode, Version source, Confidence, SDL primitive ABI.

| Action group | Actions |
| --- | --- |
| Advanced | Export bytecode; Inspect bytecode |

## Haxe native build

Module `haxe`.

Backends: Native build inspection (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Inspector details: Target, CPU, Support.

| Action group | Actions |
| --- | --- |
| Actions | Inspect binary |

## Infinity Engine (GemRB)

Module `gemrb`.

Backends: GemRB (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: GemRB; GemRB → Near Infinity.

### GemRB settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Version | Default; installed or detected options | Default |  |
| Game type | Auto-detect; Baldur's Gate; Baldur's Gate II; Icewind Dale; Icewind Dale II; Planescape: Torment; GemRB demo | Auto-detect |  |
| Custom game profile (optional) | Text |  | For standalone games: the author's profile name and GUI script/data paths. |
| Width | Number | `800` |  |
| Height | Number | `600` |  |
| Fullscreen | On/Off | Off |  |
| Enable GemRB cheat keys | On/Off | Off |  |
| GemRB data directory (optional) | Text |  |  |
| Folder containing GUIScripts (optional) | Text |  |  |
| Plugins directory (optional) | Text |  |  |

Inspector details: Game type, GAME format version, Indexed resources.

| Action group | Actions |
| --- | --- |
| Game tools | Open Near Infinity |
| Advanced | Inspect game version; Prepare configuration |

## iOS / iPadOS

Module `ios`.

Backends: PlayCover (default).

Runtimes tabs: PlayCover.

### PlayCover settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Keyboard and mouse mapping | On/Off | On | Uses PlayTools touch controls. Cmd-K in the game opens or closes its keymap editor. Keymaps are saved automatically for this game. Changes to this setting apply on the next launch. |
| Mouse sensitivity | Number | `50` | 1–1000; default 50. |
| Pause keymapping during text input | On/Off | On |  |
| Scroll wheel gestures | On/Off | On |  |
| Window mode | Application default; Fixed size; Resizable | Resizable | Resizable lets PlayTools follow the Mac window size. Fixed uses the selected dimensions. Application default keeps the app's display configuration. |
| Window width | Number | `1920` | 320–7680; default 1920. Changes apply on the next launch. |
| Window height | Number | `1080` | 240–4320; default 1080. |
| iOS device model | iPad Pro 12.9-inch (M1); iPad Pro 12.9-inch (3rd generation); iPad Pro 12.9-inch (M2); iPhone 13 Pro Max | iPad Pro 12.9-inch (M1) | The device model that PlayTools reports to the app. Application support varies. |
| Game arguments | List |  |  |

Inspector details: Application identifier, Version, Architecture, Compatibility.

| Action group | Actions |
| --- | --- |
| Tools | Inspect IPA; Extract IPA contents; Reveal extracted contents |
| Other | Inspect binary |

## Java

Module `java`.

Backends: Java (default), DAISY *(provider)*.

Runtimes tabs: Java (Temurin).

### Java settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| JVM arguments | List |  | One argument per line. |
| Application arguments | List |  | One argument per line. |
| Working directory | Jar directory; Game directory | Jar directory |  |

| Action group | Actions |
| --- | --- |
| Source | Decompile Java; Reveal; Refresh status; Remove decompiled files |

## KiriKiri

Module `kirikiri`.

Backends: KiriKiri SDL2 (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Tools → msg-tool; KiriKiri.

### KiriKiri SDL2 settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Version | Default; installed or detected options | Default |  |
| Extra runtime options | List |  | One option per line. |

Inspector details: Detected engine/script version, Engine family, Version confidence, Version evidence, Compatibility, Source, KAG save routing.

| Action group | Actions |
| --- | --- |
| Script tools | Export scripts; Reveal scripts |

## LÖVE

Module `love`.

Backends: LÖVE (default), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: LÖVE → LJD; LÖVE → unluac; LÖVE.

Inspector details: LÖVE version, AppImage extracted, AppImage extracted at, AppImage cache.

| Action group | Actions |
| --- | --- |
| Source | Export source; Reveal source |

## macOS Game

Module `generic-app`.

The available backends are Native macOS (default) and the 32-bit Mac, 32Silicon and DAISY providers.

Inspector details: App version, Bundle ID, Executable.

| Action group | Actions |
| --- | --- |
| Script | Make executable |
| Other | Inspect binary |

## LucasArts (DREAMM)

Module `dreamm`.

Backends: DREAMM (default).

Runtimes tabs: DREAMM.

DREAMM has no runtime settings or inspector actions.

Inspector details: Game file.

## MAGES.

Module `mages`.

Backends: Impacto Windows HD (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: MAGES. → sc3tools; MAGES..

Inspector details: Data edition, Archive format, Script format, Original executable version, Original product version, Version source, Native support, Native runtime, Native runtime macOS minimum.

| Action group | Actions |
| --- | --- |
| Actions | Export text; Inspect archives; Inspect scripts; Export compiled scripts |

## Minori

Module `minori`.

Backends: ReMinori (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Minori.

Inspector details: Data format, Original executable version.

| Action group | Actions |
| --- | --- |
| Scripts | Extract scripts; Reveal scripts; Remove scripts |
| Advanced | Verify archives |

## MUGEN / Ikemen GO

Module `ikemen`.

Backends: Ikemen GO (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Ikemen GO; Ikemen GO → SFF Tools.

### Ikemen GO settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Game arguments | List |  |  |

Inspector details: Source format, Motif, Declared content requirement, Version source, Original runner revision, Runner build date, Modified runner build.

| Action group | Actions |
| --- | --- |
| Sprites | Export sprites |
| Advanced | Inspect game version |

## Nintendo Switch

Module `nxnative`.

Backends: nxnative (default), Inspect only.

Runtimes tabs: nxnative; nxnative → Native tools.

### nxnative settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| prod.keys | Path (with picker) |  | Keys for encrypted Switch game data. The file stays in its current location. Not shown in the settings of NUP and decrypted dump games. |
| Game update | Latest available, Base game or a local Update N | Latest available | *Per game*, for NUP and decrypted dump games with readable package versions. The package that Play prepares; a version that is no longer present prepares the newest local package. |
| Fixed keyboard mapping | Information |  | nxnative uses fixed physical key positions; keyboard remapping is not supported. Key names below follow the US keyboard layout. Rows: L + R prompt: Hold Q + E; Left stick: W A S D; D-pad: Arrow keys; A / B / X / Y: J / K / U / I; L / R: Q / E; ZL / ZR: Z / C; Right stick: No keyboard binding; L3 / R3: F / G; + / −: Return / Tab; Shake: Space; Touch: Left click / drag; Fullscreen: Control + Command + F. |
| Fixed controller mapping | Information |  | Connected controllers with a macOS extended gamepad profile are detected automatically; controller remapping is not supported. Face buttons map by position, regardless of their printed labels. Rows: A / B / X / Y: Right / Bottom / Top / Left; Left / Right stick: Left / Right stick; D-pad: D-pad; L / R: Left / Right shoulder; ZL / ZR: Left / Right trigger; L3 / R3: Left / Right stick click; + / −: Menu / Options. |

Inspector details: Title ID, Build ID, Selected update.

| Action group | Actions |
| --- | --- |
| Actions | Inspect program; Decompile; Choose prod.keys…; Show export |

## Nitroplus

Module `nitroplus`.

Backends: Nitroplus (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Nitroplus.

Inspector details: Script format, Authored script version, Script version source, Game product version, Original file version, Original version source, Native compatibility.

| Action group | Actions |
| --- | --- |
| Archives and scripts | Inspect archives; Extract scripts; Check script compiler; Log |

## NScripter

Module `nscripter`.

Backends: ONScripter-Yuri (default), ONScripter-EN, ONScripter-Yuri Web, External runtime, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: NScripter → ONScripter-Yuri; NScripter → ONScripter-EN.

### ONScripter-Yuri settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Script encoding | Shift-JIS (Japanese); GBK (Chinese); UTF-8; Runtime default | Shift-JIS (Japanese) | Original Japanese scripts usually use Shift-JIS, Chinese releases GBK and converted scripts UTF-8. A .utf script alias always uses UTF-8. |

### ONScripter-EN settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Text mode | Automatic; Japanese; English | Automatic |  |
| Fullscreen | On/Off | Off |  |
| Variable editor (Z) | On/Off | Off |  |

### ONScripter-Yuri Web settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Script encoding | Shift-JIS (Japanese); GBK (Chinese); UTF-8; Runtime default | Shift-JIS (Japanese) | Original Japanese scripts usually use Shift-JIS, Chinese releases GBK and converted scripts UTF-8. A .utf script alias always uses UTF-8. Web runs through NW.js; Play prepares missing runtime downloads after consent. |

| Action group | Actions |
| --- | --- |
| Source | Export script; Reveal source |

## PlayStation 5

Module `anyps5`.

| Backend | Description and requirements |
| --- | --- |
| AnyPS5 (default) | macOS 26 · Vulkan matching the selected runtime version · Apple Silicon FEX or converted Intel games |
| Inspect only |  |
| Prosper *(provider)* |  |

Runtimes tabs: AnyPS5.

### AnyPS5 settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Vulkan | Automatic; installed or detected options | Automatic |  |
| Mouse input | Automatic; Controller bindings; Native mouse | Automatic | Controller bindings use the mouse buttons and wheel as mapped below. Native mouse sends them directly to the game. F7 toggles capture. Applies on the next launch. |
| Cross (X) | Text | `K, Space, Return` | Comma-separated key names or Mouse Left, Mouse Right, Mouse Middle, Mouse X1/X2 and Wheel Up/Down. Blank restores the default. Applies on the next launch. |
| Circle (○) | Text | `L, C` |  |
| Triangle (△) | Text | `I` |  |
| Square (□) | Text | `J, Mouse Right` |  |
| R2 | Text | `U, Mouse Left` |  |
| L2 | Text | `R, Mouse X1` |  |
| L1 | Text | `Q` |  |
| R1 | Text | `E, Left Alt, Right Alt` |  |
| L3 | Text | `Left Shift, Right Shift` |  |
| R3 | Text | `Left Ctrl, Right Ctrl` |  |
| Options | Text | `Escape` |  |
| D-pad ↑ | Text | `Up, Wheel Up` |  |
| D-pad ↓ | Text | `Down, Wheel Down` |  |
| D-pad ← | Text | `Left` |  |
| D-pad → | Text | `Right` |  |
| Left stick ↑ | Text | `W` |  |
| Left stick ↓ | Text | `S` |  |
| Left stick ← | Text | `A` |  |
| Left stick → | Text | `D` |  |
| Right stick ↑ | Text | `T` |  |
| Right stick ↓ | Text | `G` |  |
| Right stick ← | Text | `F` |  |
| Right stick → | Text | `H` |  |
| Touchpad click | Text | `V` | Requires touchpad key support in the selected runtime. |
| Touch left | Text | `Backspace` |  |
| Touch right | Text | `Tab` |  |
| Mouse capture | Text | `F7, Mouse Middle` |  |
| Shake | Text | `X` |  |
| Stick modifier | Text |  |  |
| Fullscreen | Text | `F11` |  |
| Performance overlay | Text | `F10` |  |
| Screenshot | Text | `F12` |  |

Inspector details: Title ID, Version, Format, Status.

| Action group | Actions |
| --- | --- |
| Actions | Inspect package; Inspect program; Decompile; Show export |

## Prosper

Module `prosper`.

| Backend | Description and requirements |
| --- | --- |
| Prosper (default) | macOS 26 · Rosetta on Apple Silicon · Vulkan 1.4 |

Runtimes tabs: Prosper.

### Prosper settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Vulkan | Automatic; installed or detected options | Automatic |  |
| Frame rate | On/Off | Off |  |

## Ren'Py

Module `renpy`.

Backends: Ren'Py Patch, Ren'Py SDK (default), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Ren'Py.

Inspector details: Runtime version.

| Action group | Actions |
| --- | --- |
| Save metadata | Inspect save metadata; Reveal metadata report |
| Ren'Py patch | Refresh Ren'Py patch status; Patch; Remove Ren'Py patch |
| Builds | Reload; Reveal; Build app bundle; Remove app bundle |
| Extract | Reload; Reveal; Extract; Remove extracted files |
| Live2D | Refresh Live2D status; Install Live2D library; Remove Live2D library |
| Universal Ren'Py Mod | Choose another file… |
| Other | Enable Ren'Py console (Shift+O); Remove Ren'Py console patch; Refresh Ren'Py cheats; Patch Universal Ren'Py Walkthrough System; Remove Universal Ren'Py Walkthrough System; Add Universal Ren'Py Mod; Remove Universal Ren'Py Mod |

## RPG Maker 2000/2003

Module `easyrpg`.

Backends: EasyRPG Player (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: EasyRPG Player.

### EasyRPG Player settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Fullscreen | On/Off | Off |  |
| Scaling | Integer; Nearest; Bilinear | Integer |  |
| Engine mode | Automatic; RPG Maker 2000 (1.00–1.10); RPG Maker 2000 (1.50–1.51); RPG Maker 2000 English (1.61); RPG Maker 2003 (1.00–1.04); RPG Maker 2003 (1.05–1.09a); RPG Maker 2003 English (1.12) | Automatic | Automatic detection is recommended. An original RPG Maker edition can be chosen for games whose version is detected incorrectly. |
| Text encoding | Text |  | Empty uses automatic detection. Examples: 932 for Japanese, 1252 for Western European text. |
| Translation language | Text |  | Optional language folder supplied with the game. |
| RTP folders | List |  | Optional absolute paths to RPG Maker 2000/2003 Runtime Package assets. |
| MIDI soundfont | Text |  | Optional absolute path to an SF2 soundfont. Without a soundfont, the built-in FM MIDI driver remains available. |
| Disable audio | On/Off | Off |  |
| Show frame rate | On/Off | Off |  |
| Game arguments | List |  | Additional EasyRPG options, one argument per line. |

Inspector details: Game format, Maps, Declared text encoding, DynRPG plug-ins.

| Action group | Actions |
| --- | --- |
| Project data | Export project JSON; Export game text; Reveal export |
| Advanced | Inspect project |

## RPG Maker MV

Module `mv`.

Backends: Electron (default), NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: NW.js; Electron.

### Electron settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js (Patched) settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |
| Enable case-insensitive assets | On/Off | Off |  |
| Enable user scripts | On/Off | Off |  |
| Enable decrypted assets | On/Off | Off |  |
| Enable remap + fixes | On/Off | Off |  |
| Enable vars inspector (ES13) | On/Off | Off |  |

| Action group | Actions |
| --- | --- |
| Plugins | Reload; Install text hooker; Uninstall text hooker; Install 500 save slots; Uninstall 500 save slots |
| Extract | Reload; Reveal; Extract; Remove extracted files |

## RPG Maker MZ

Module `mz`.

Backends: Electron (default), NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: NW.js; Electron.

### Electron settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js (Patched) settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |
| Enable case-insensitive assets | On/Off | Off |  |
| Enable user scripts | On/Off | Off |  |
| Enable decrypted assets | On/Off | Off |  |
| Enable remap + fixes | On/Off | Off |  |
| Enable vars inspector (ES13) | On/Off | Off |  |

| Action group | Actions |
| --- | --- |
| Plugins | Reload; Install text hooker; Uninstall text hooker; Install 500 save slots; Uninstall 500 save slots |
| Extract | Reload; Reveal; Extract; Remove extracted files |

## RPG Maker XP/VX/VX Ace

Module `rgss`.

Backends: MKXP-Z (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: MKXP-Z.

### MKXP-Z settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| RTP source | Auto (detected RTP); Manual path | Auto (detected RTP) |  |
| RTP path | Text |  |  |
| RGSS version | Detected (launcher); Auto (MKXP-Z); RGSS1; RGSS2; RGSS3 | Detected (launcher) | Detected uses launcher metadata; Auto lets MKXP-Z guess. |
| Start fullscreen | On/Off | Off |  |
| Preserve aspect ratio | On/Off | On |  |
| Resizable window | On/Off | On |  |
| Display FPS | On/Off | Off |  |
| Enable VSync | On/Off | Off |  |
| Default window width | Number | `0` |  |
| Default window height | Number | `0` |  |
| Enable F12 reset | On/Off | On |  |
| Enable F1 settings | On/Off | On |  |
| Extra RTP paths *(Advanced)* | List |  | One path per line (commas also work). Appended after the primary RTP. |
| MIDI soundfont path *(Advanced)* | Text |  |  |
| Kawariki preload path *(Advanced)* | Text |  |  |
| Extra preload scripts *(Advanced)* | List |  | One script path per line (commas also work). |
| Postload scripts *(Advanced)* | List |  | One script path per line (commas also work). |
| Executable name override *(Advanced)* | Text |  |  |
| Custom script path *(Advanced)* | Text |  |  |
| Print FPS to console *(Advanced)* | On/Off | Off |  |
| Window title override *(Advanced)* | Text |  |  |
| Fixed framerate (0 = auto) *(Advanced)* | Number | `0` |  |
| Enable frame skip *(Advanced)* | On/Off | Off |  |
| Sync to refresh rate *(Advanced)* | On/Off | Off |  |
| Smooth scaling (upscale) *(Advanced)* | Nearest neighbor; Bilinear; Bicubic; Lanczos3; xBRZ | Nearest neighbor |  |
| Smooth scaling (downscale) *(Advanced)* | Nearest neighbor; Bilinear; Bicubic; Lanczos3; xBRZ | Nearest neighbor |  |
| Bitmap smoothing (upscale) *(Advanced)* | Nearest neighbor; Bilinear; Bicubic; Lanczos3; xBRZ | Nearest neighbor |  |
| Bitmap smoothing (downscale) *(Advanced)* | Nearest neighbor; Bilinear; Bicubic; Lanczos3; xBRZ | Nearest neighbor |  |
| Enable scaling mipmaps *(Advanced)* | On/Off | Off |  |
| Bicubic sharpness *(Advanced)* | Number | `100` |  |
| xBRZ scaling factor *(Advanced)* | Number | `1` |  |
| Enable integer scaling *(Advanced)* | On/Off | Off |  |
| Integer scaling last mile *(Advanced)* | On/Off | On |  |
| Enable high-res assets *(Advanced)* | On/Off | Off |  |
| Texture scaling factor *(Advanced)* | Number | `1` |  |
| Framebuffer scaling factor *(Advanced)* | Number | `1` |  |
| Atlas scaling factor *(Advanced)* | Number | `1` |  |
| Renderer preference *(Advanced)* | Auto (MKXP-Z default); Prefer Metal; Prefer OpenGL | Auto (MKXP-Z default) | Auto uses MKXP-Z hardware defaults. |
| Blitting *(Advanced)* | Auto (MKXP-Z default); On; Off | Auto (MKXP-Z default) | Auto uses MKXP-Z platform defaults. |
| Enable sub-image fix *(Advanced)* | On/Off | Off |  |
| Max texture size *(Advanced)* | Number | `0` |  |
| Any Alt toggles fullscreen *(Advanced)* | On/Off | Off |  |
| Allow symlinks *(Advanced)* | On/Off | On |  |
| Enable path cache *(Advanced)* | On/Off | On |  |
| Use script names in errors *(Advanced)* | On/Off | On |  |
| Data path org *(Advanced)* | Text |  |  |
| Data path app *(Advanced)* | Text |  |  |
| Window icon path *(Advanced)* | Text |  | Linux only. |
| Solid fonts *(Advanced)* | List |  | One font family per line (commas also work). |
| Font substitutions *(Advanced)* | List |  | One `From>To` mapping per line (commas also work). |
| Font scale *(Advanced)* | Number | `1` |  |
| Enable font kerning *(Advanced)* | On/Off | On |  |
| Font hinting *(Advanced)* | Normal; Light; Mono; None | None |  |
| Font height reporting *(Advanced)* | Nominal (RGSS); Rendered | Nominal (RGSS) |  |
| Crop outlined text edges *(Advanced)* | On/Off | On |  |
| Ruby load paths *(Advanced)* | List |  | One path per line (commas also work). |
| Enable MIDI chorus *(Advanced)* | On/Off | Off |  |
| Enable MIDI reverb *(Advanced)* | On/Off | Off |  |
| SE source count *(Advanced)* | Number | `6` |  |
| BGM track count *(Advanced)* | Number | `1` |  |
| Enable MJIT *(Advanced)* | On/Off | Off |  |
| MJIT verbose level *(Advanced)* | Number | `0` |  |
| MJIT max cache *(Advanced)* | Number | `100` |  |
| MJIT min calls *(Advanced)* | Number | `10000` |  |
| Enable YJIT *(Advanced)* | On/Off | Off |  |
| Patch archives *(Advanced)* | List |  | One path per line (commas also work). Loaded before game assets. |
| Dump atlas textures *(Advanced)* | On/Off | Off |  |

| Action group | Actions |
| --- | --- |
| Ruby scripts | Reload tools; Export Ruby scripts; Reveal scripts; Repack edited scripts |
| Saves and databases | Find portable saves; Inspect save or database |
| Assets | Reload; Reveal; Extract runtime assets; Remove runtime assets |
| Extract | Reload; Reveal; Extract; Remove extracted files |

## ScummVM

Module `scummvm`.

Backends: ScummVM (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: ScummVM → ScummVM player; ScummVM → ScummVM Tools.

### ScummVM settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Fullscreen | On/Off | Off |  |
| Aspect ratio correction | On/Off | On |  |
| Image filtering | On/Off | Off |  |
| Graphics mode | Automatic; OpenGL; Software; Software (2×); Software (3×) | Automatic |  |
| 3D renderer | Automatic; OpenGL; OpenGL shaders; Software | Automatic | Applies to games with 3D graphics. |
| Game language | Text | `auto` | Automatic, or a ScummVM language code such as en, de or fr. |
| Music volume | Number 0–255 | `192` |  |
| Speech volume | Number 0–255 | `192` |  |
| Effects volume | Number 0–255 | `192` |  |
| Game ID override | Text |  | Optional engine:game ID when a folder contains multiple editions. Empty uses automatic detection. |

Inspector details: Data format, Game ID, Game edition, Inspected with ScummVM.

| Action group | Actions |
| --- | --- |
| Game tools | Extract game archives; Reveal extracted files |
| Advanced | Identify game edition |

## Siglus / RealLive

Module `siglus`.

Backends: Siglus (default), RealLive (RLVM), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Siglus → Siglus SceneScript Utility; RealLive (RLVM) → RLdev; Siglus; RealLive (RLVM); RealLive (RLVM) → MacLauncher adapter.

### Siglus settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Text encoding | Automatic; Japanese; UTF-8; Windows-1252; Simplified Chinese; Traditional Chinese; Korean | Automatic | siglus_rs runs supported Siglus, RealLive and AVG32 formats. Automatic uses RealLive's encoding metadata; unsupported script revisions stop before launch. |
| Siglus strings | Automatic; XOR; Plain; Detect historical encoding | Automatic |  |

Inspector details: Format, Script compiler.

| Action group | Actions |
| --- | --- |
| Source | Decompile; Reveal source |
| Advanced | Inspect scripts |

## Tyrano

Module `tyrano`.

Backends: Electron (default), NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: NW.js; Electron.

### Electron settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js (Patched) settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |
| Enable case-insensitive assets | On/Off | Off |  |
| Enable user scripts | On/Off | Off |  |

Inspector details: Tyrano version.

| Action group | Actions |
| --- | --- |
| Extract | Reload; Reveal; Extract; Remove extracted files |

## Unity

Module `unity`.

Backends: Unity Mono player (default), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: Unity; Unity → AssetRipper; Unity → Cpp2IL.

### Unity Mono player settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Renderer | Automatic; Metal; OpenGL | Automatic |  |
| Start in a window | On/Off | On |  |

Inspector details: Scripting, Compatibility, Graphics.

| Action group | Actions |
| --- | --- |
| Assets | Inspect assets; Close inspector; Export assets; Reveal assets |
| Source | Decompile; Reveal source |
| Advanced | Inspect |

## Video

Module `video`.

Backends: mpv player (default).

Runtimes tabs: mpv player → Player; mpv player → Plugins.

### mpv player settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| uosc controls | On/Off | On | Uses uosc for the playback controls and timeline. When the plugin is missing, Play offers it as an optional download, and Skip continues playback with the standard controls. |
| Timeline previews | On/Off | On | Generates thumbnail previews while hovering over the timeline with thumbfast. When the plugin is missing, Play offers it as an optional download, and Skip continues playback without previews. Requires uosc or another thumbfast-compatible interface. |
| Configuration folder | Path (with picker) |  | Optional mpv configuration folder containing mpv.conf, input.conf, scripts, script-opts, fonts and other mpv resources. The selected folder is read directly. |
| Additional configuration files | List |  | Absolute paths, one per line. Files load in order after the configuration folder. mpv include entries can reference further configuration and resources. |
| Additional scripts | List |  | Absolute paths to Lua or JavaScript scripts, or mpv script folders, one per line. The original files stay in place and load as they are, and each video can list its own. Plugins from Runtimes → mpv player → Plugins, by contrast, are copies that MacLauncher downloads and updates. |
| Input configuration | Path (with picker) |  | Optional input.conf file for custom keyboard and mouse bindings. Playback configuration changes apply on the next Play. |

Inspector details: Container.

| Action group | Actions |
| --- | --- |
| Video processing | Inspect media; Preview settings; Export video… |
| Other | Process with neural model… |

## VNDS

Module `vnds`.

Backends: VNDS-LOVE (default), CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: VNDS → VNDS-LOVE.

### VNDS-LOVE settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Fullscreen | On/Off | Off |  |

| Action group | Actions |
| --- | --- |
| Actions | Show scripts |

## Web

Module `web`.

Backends: Electron (default), NW.js, NW.js (Patched), Game's macOS app, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: NW.js; Electron.

### Electron settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

### NW.js (Patched) settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |
| Enable case-insensitive assets | On/Off | Off |  |
| Enable user scripts | On/Off | Off |  |

## Window capture

Module `window`. Its library entries exist only while a [window graphics session](../game-types/WINDOW.md) runs.

Backends: Window capture (default).

### Window capture settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Output | In place; Fit screen; 1.5×; 2×; 2.5×; 3×; 4×; 5×; 6×; 8×; 10× | In place | In place draws the processed image over the window. Fit screen fills the window's screen with the processed image at the window's aspect ratio, and a scale factor enlarges the window's image about its center, within the screen's visible frame. A scaled output passes clicks through, keeps the pointer inside the window while its app is active and needs the Accessibility permission. A display is always shown in place. |
| Show pointer in picture | On/Off | On | Draws the pointer on a scaled output's image. The Toggle pointer in window graphics shortcut turns it off or on in a running session without changing the setting. |
| Include pointer in capture | On/Off | Off | Captures the pointer with the window, so effects also apply to it. A change takes effect in a running session. |

## Windows Game

Module `crossover`.

Backends: Sikarugir (default), CrossOver, WineCX, DAISY *(provider)*.

Runtimes tabs: CrossOver; Sikarugir; WineCX; Graphics → DirectX → Vulkan, DirectX → Metal, Vulkan drivers and Video codecs.

### Sikarugir settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| x64 CPU translator | Automatic, included FEX, Apple CrossArch from an installed or registered toolkit | Runtime automatic | [x64 programs in ARM64 Wine](WINE.md#x64-cpu-translator). CrossArch requires macOS 27 or later. The 32-bit translator is independent. |
| Default Direct3D engine | Runtime automatic, the runtime's named engines and versions installed in Runtimes | Runtime automatic | Applies to every Direct3D API without a choice of its own. [Translator selection](TRANSLATORS.md). |
| Direct3D 8 / 9 / 10 / 11 | Installed implementations of that API, Automatic, or the wrapper's own setting | Default Direct3D engine | Without a choice of its own, the API uses the default Direct3D engine. The list marks this on its automatic entry, or as **Default Direct3D engine** when that default names a specific engine. Choices that share DXGI or native modules change together. A missing or incompatible choice falls back to a consistent set of components, and the inspector shows the selected and used components with the reason. |
| Direct3D 12 | Automatic, Wine vkd3d, D3DMetal and versions installed in Runtimes | Runtime automatic | KosmicKrisp is recommended for vkd3d-proton. |
| Vulkan driver | Automatic, installed MoltenVK and KosmicKrisp versions | Runtime automatic | [Translator selection](TRANSLATORS.md). |
| Video codecs | Runtime default or installed codec component | Runtime default | Only the selected plugin folders join the plugin search path, with their dependencies taken from a shared prepared folder, and the runtime keeps its own GStreamer core. Optional plugins that cannot be used are reported separately. |
| Game temporal integration | On/Off | Off | Exposes the game's DLSS option. With DXMT or D3DMetal, MetalFX Temporal performs it; this requires Apple Silicon and DXMT on macOS 14 or later, or D3DMetal on macOS 26.4 or later, with matching NVAPI/NGX libraries. With DXVK or vkd3d-proton and a selected Vulkan driver that accepts forwarded DLSS frames (MacLauncher KosmicKrisp or MoltenVK scene support), a 64-bit Windows game's DLSS inputs always go through DXVK-NVAPI and the NGX core to that driver, whatever this setting says; Play offers both libraries after consent. A shared temporal upscaler, or a DXMT or D3DMetal version from Runtimes selected for Direct3D 11 or 12, also enables this integration automatically. DLSS must be enabled in the game settings. Changes apply on the next launch. |
| DirectDraw compatibility | On/Off | Off | Uses CNC-DDraw for 32-bit games with a software DirectDraw renderer. Direct3D settings remain separate. |
| Synchronization | Automatic; MSync; Off | Automatic | Selects how Wine implements Windows synchronization objects. MSync (Mach semaphores) and ESync (file descriptors) wait without a wineserver round trip, which helps games with many threads; Off always uses the wineserver. Automatic keeps CrossOver's own choice and uses MSync with a downloaded Wine that supports it. The menu lists the modes the selected Wine version offers. |
| Language locale | Text |  | Optional locale identifier, such as ja_JP.UTF-8 or en_US.UTF-8. Empty uses the language of macOS. |
| Windows version | Windows 10; Windows 11; Windows 7; Windows XP | Windows 10 |  |
| Windows executable (optional) | Text |  | Relative path inside the game folder. Automatic selects the game's executable. |
| Enable BepInEx winhttp override | On/Off | Off | Loads an existing winhttp.dll before Wine's built-in library. No mods or DLLs are installed. |
| Wine DLL overrides | List |  | One library=order entry per line, such as winhttp=n,b. |
| Game arguments | List |  | One argument per line. |
| Wine debug channels (optional) | Text |  | Wine channel filters, such as -all or +seh. |

### CrossOver settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Default Direct3D engine | Runtime automatic, the runtime's named engines and versions installed in Runtimes | Runtime automatic | Applies to every Direct3D API without a choice of its own. [Translator selection](TRANSLATORS.md). |
| Direct3D 8 / 9 / 10 / 11 | Installed implementations of that API, Automatic, or the bottle's own setting | Default Direct3D engine | Without a choice of its own, the API uses the default Direct3D engine. The list marks this on its automatic entry, or as **Default Direct3D engine** when that default names a specific engine. Choices that share DLLs change together. While CrossOver's automatic choice is unresolved, it applies to every API. |
| Direct3D 12 | Automatic, Wine vkd3d, D3DMetal and versions installed in Runtimes | Runtime automatic | KosmicKrisp is recommended for vkd3d-proton. |
| Vulkan driver | Automatic, installed MoltenVK and KosmicKrisp versions | Runtime automatic | [Translator selection](TRANSLATORS.md). |
| Video codecs | Runtime default or installed codec component | Runtime default | Only the selected plugin folders join the plugin search path, with their dependencies taken from a shared prepared folder, and the runtime keeps its own GStreamer core. Optional plugins that cannot be used are reported separately. |
| Game temporal integration | On/Off | Off | Exposes the game's DLSS option. With DXMT or D3DMetal, MetalFX Temporal performs it; this requires Apple Silicon and DXMT on macOS 14 or later, or D3DMetal on macOS 26 or later, with matching NVAPI/NGX libraries. With DXVK or vkd3d-proton and a selected Vulkan driver that accepts forwarded DLSS frames (MacLauncher KosmicKrisp or MoltenVK scene support), a 64-bit Windows game's DLSS inputs always go through DXVK-NVAPI and the NGX core to that driver, whatever this setting says; Play offers both libraries after consent. A shared temporal upscaler, or a DXMT or D3DMetal version from Runtimes selected for Direct3D 11 or 12, also enables this integration automatically. DLSS must be enabled in the game settings. Changes apply on the next launch. |
| Synchronization | Automatic; MSync; ESync (older CrossOver versions); Off | Automatic |  |
| Language locale | Text |  | Optional locale identifier, such as ja_JP.UTF-8 or en_US.UTF-8. Empty uses the language of macOS. |
| Windows environment | Windows 10 (64-bit); Windows 11 (64-bit); Windows 7 (64-bit); Windows XP (64-bit) | Windows 10 (64-bit) | Changing this option uses a separate Windows environment. Existing saves remain in the previous environment. |
| Windows executable (optional) | Text |  | Relative path inside the game folder. Automatic selects the game's executable. |
| Enable BepInEx winhttp override | On/Off | Off | Loads an existing winhttp.dll before Wine's built-in library. No mods or DLLs are installed. |
| Wine DLL overrides | List |  | One library=order entry per line, such as winhttp=n,b. |
| Game arguments | List |  | One argument per line. |
| Wine debug channels (optional) | Text |  | Wine channel filters, such as -all or +seh. |

### WineCX settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Default Direct3D engine | Runtime automatic, the runtime's named engines and versions installed in Runtimes | Runtime automatic | Applies to every Direct3D API without a choice of its own. [Translator selection](TRANSLATORS.md). |
| Direct3D 8 / 9 / 10 / 11 | Installed implementations of that API or Automatic | Default Direct3D engine | Without a choice of its own, the API uses the default Direct3D engine. The list marks this on its automatic entry, or as **Default Direct3D engine** when that default names a specific engine. Choices that share DXGI or native modules change together. A missing or incompatible choice falls back to a consistent set of components, and the inspector shows the selected and used components with the reason. |
| Direct3D 12 | Automatic, Wine vkd3d, D3DMetal and versions installed in Runtimes | Runtime automatic | KosmicKrisp is recommended for vkd3d-proton. |
| Vulkan driver | Automatic, installed MoltenVK and KosmicKrisp versions | Runtime automatic | [Translator selection](TRANSLATORS.md). |
| Video codecs | Runtime default or installed codec component | Runtime default | Only the selected plugin folders join the plugin search path, with their dependencies taken from a shared prepared folder, and the runtime keeps its own GStreamer core. Optional plugins that cannot be used are reported separately. |
| Game temporal integration | On/Off | Off | Exposes the game's DLSS option. With DXMT or D3DMetal, MetalFX Temporal performs it; this requires Apple Silicon and DXMT on macOS 14 or later, or D3DMetal on macOS 26 or later with a Wine version that supports its game integration, with matching NVAPI/NGX libraries. With DXVK or vkd3d-proton and a selected Vulkan driver that accepts forwarded DLSS frames (MacLauncher KosmicKrisp or MoltenVK scene support), a 64-bit Windows game's DLSS inputs always go through DXVK-NVAPI and the NGX core to that driver, whatever this setting says; Play offers both libraries after consent. A shared temporal upscaler, or a DXMT or D3DMetal version from Runtimes selected for Direct3D 11 or 12, also enables this integration automatically. DLSS must be enabled in the game settings. Changes apply on the next launch. |
| Synchronization | Automatic; MSync; Off | Automatic | Selects how Wine implements Windows synchronization objects. MSync (Mach semaphores) and ESync (file descriptors) wait without a wineserver round trip, which helps games with many threads; Off always uses the wineserver. Automatic keeps CrossOver's own choice and uses MSync with a downloaded Wine that supports it. The menu lists the modes the selected Wine version offers. |
| Language locale | Text |  | Optional locale identifier, such as ja_JP.UTF-8 or en_US.UTF-8. Empty uses the language of macOS. |
| Windows version | Windows 10; Windows 11; Windows 7; Windows XP | Windows 10 |  |
| Windows executable (optional) | Text |  | Relative path inside the game folder. Automatic selects the game's executable. |
| Enable BepInEx winhttp override | On/Off | Off | Loads an existing winhttp.dll before Wine's built-in library. No mods or DLLs are installed. |
| Wine DLL overrides | List |  | One library=order entry per line, such as winhttp=n,b. |
| Game arguments | List |  | One argument per line. |
| Wine debug channels (optional) | Text |  | Wine channel filters, such as -all or +seh. |

Inspector details: Windows CPU, Executable, CrossOver application.

| Action group | Actions |
| --- | --- |
| Windows | Open Windows files |
| Other | Inspect binary |

## WOLF RPG Editor

Module `wolfrpg`.

Backends: Browser Woditor (default), Electron *(provider)*, CrossOver *(provider)*, Sikarugir *(provider)*, WineCX *(provider)*.

Runtimes tabs: WOLF RPG → WolfTL; WOLF RPG → UberWolf; WOLF RPG → Browser Woditor; Electron.

### Browser Woditor settings

| Setting | Values | Default | Description |
| --- | --- | --- | --- |
| Hide touch controls | On/Off | On |  |
| Frame rate | 60 FPS; 30 FPS | 60 FPS |  |
| Block child processes | On/Off | On | Prevent game scripts from starting other programs. Applies on the next launch. |

Inspector details: Game data.

| Action group | Actions |
| --- | --- |
| Project data | Export project JSON; Reveal project JSON |
| Assets | List assets; Extract assets; Extract WOLF Pro assets; Reveal assets; Remove asset export |
