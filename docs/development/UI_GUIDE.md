# Launcher UI guide

This guide describes every window and control in the launcher and the module metadata that each one follows. All game-specific UI comes from module metadata and state, so the UI itself has no per-engine branches. The [module system](MODULES.md#manifest-reference) defines the manifest fields named here, and [UI styles](UI_STYLES.md) maps the styles and components to their source files.

## Layout overview

The main window, called the library window, lists the games and shows the details of the selected one. It contains:

- a header with the MacLauncher logo, a large search field, the selection-mode control and the header actions;
- a global toolbar with the game-type filter, scope, result count and sort;
- the game library on the left;
- the selected game's inspector on the right.

Settings, Runtimes, External and Credits open in separate nonmodal native windows, one per view. Save editing, runtime settings and live-variable editing also have dedicated windows, while cheat controls open in a modal. The launcher quits when its last visible window closes.

To open Settings, Runtimes and Credits quickly, the launcher prepares one hidden spare window after startup, before any of them is requested. The spare holds all three views, which uses less memory than a separate hidden window for each, and it becomes whichever view is requested. Once the loaded spare is taken, a replacement starts. Replacement pages load in separate renderer processes, independently of each other, and a requested replacement first mounts its own view, then prepares the other two if it is kept hidden. The next spare is created only after the requested native window is visible and its controls have drawn. A window that has already been requested keeps its view, even when views are opened several times in a row.

A new window shows its lightweight shell as soon as it paints, and its controls and data fill in asynchronously; the Credits placeholders already use the table's content inset and column layout. A request for a particular section or runtime is held while the controls load and is then applied to that window. Closing a window hides it at once. One hidden window is kept for later opens, and any further closed windows are removed while the launcher is idle. Hidden utility windows keep painting, because background throttling is disabled for them.

During a launch, a Wine runtime (CrossOver, Sikarugir or WineCX) can request activation of its window. MacLauncher then yields activation, through macOS cooperative activation, to a window that belongs to that launch's Wine process tree. This first handoff happens only while the launcher is the active app and ends if another application comes to the foreground. MacLauncher waits at most two minutes for the window, and it stops once activation is confirmed or the launch ends.

By default the window opens at up to 1440 × 900, fitted to the usable desktop, and it has a minimum size of 900 × 560. The library uses the full width until a game is selected, which opens a wide inspector on the right; switching games keeps row heights stable. When the inspector is closed, or Details is turned off in the toolbar, the library takes its space back, and closing the inspector also returns keyboard focus to the selected row. Each pane scrolls on its own.

In a window 1080 CSS pixels wide or narrower, the library stacks above the inspector, and a short window can scroll the whole layout so that every control stays reachable. In this stacked layout the list is only as tall as its rows, up to about half the height, and the inspector, which has no border of its own, starts right below it and fills the rest.

Dividers separate the rows and the inspector fields, without nested rounded cards. The game list and the inspector meet at one divider, both run to the bottom edge of the window, and the inspector also runs to its right edge. Within the inspector, a separator line sets the header apart from the scrolling content, and the header's close button ends at the same right edge as the content's controls. While the inspector is open beside the list, the toolbar ends at the inspector's content column, so its last button sits above the inspector's close button.

The list's and the inspector's scrollbars share one column in the window's right margin. The search field, the toolbar, the list rows and the inspector's background all end at one edge before that column, and the buttons and controls inside the list and the inspector end 8 pixels inside it. Because the list reserves no space for a scrollbar, its scrollbar sits directly against the inspector in place of the divider when the list scrolls; otherwise the list runs up to the divider.

Every progress bar is drawn the same way, as an accent fill on a rounded track. When the amount of work is unknown, an accent segment sweeps back and forth in a continuous animation, which a reduced-motion setting slows.

Common actions use icon-only buttons whose tooltip and accessible name carry the action's text: a gear opens a separate window or popup, a folder shows a file or folder in Finder, an X removes an item from a list or clears a value, a trash can deletes and a circular arrow reloads. Actions that expand controls in place, such as **Options…**, keep text labels.

Closing the library window leaves the other windows usable, and the Dock icon, **View → Library** or adding a game through **File → Open…** reopens it. The remaining launcher-wide actions are in the menus. In the app menu, **Check for Updates…** comes right after **About MacLauncher**; it runs the [update check](../UPDATES.md) and reports the result in native dialogs. **Credits** opens the [Credits window](#credits-window), and **Help → Show Log in Finder** reveals the main process log.

## Library

### Header actions

The header's actions add games and open the launcher's other windows:

- **Add game** imports games; see [adding games](#adding-games).
- **Settings** opens the [Settings window](#settings-window).
- **External** opens the [External window](#external-window).
- **Runtimes** opens the [Runtimes window](#runtimes-window).

### Adding games

Games are added to the library by importing their folders or files. **Add game** opens a file dialog that accepts folders and common launchable files, including `.app`, `.exe`, `.x86_64`, `.x86`, `.jar`, `.swf`, `.love`, `.AppImage`, `.sh` and `.py`. Module detection runs on each selection before the game is added to the library.

Folders and files dragged onto the window are imported too. An empty library shows **Drop a game to get started**. During a drag, an opaque layer inside a dashed frame covers the whole window and shows **Drop games, shaders or neural models**, and an open popover, such as **Game types**, closes when the drag enters. Both hints list what can be dropped, in two groups. **Games** covers Game folder and the standalone formats that the available game types declare, including Android APK packages and iOS IPA archives. **Shaders and models** covers `.fx` / `.glsl` / `.hook`, `.slang` / `.slangp` and `.dlssmodel`. Select and the sort and filter toolbar appear once the library contains a game.

Several selected or dropped items are imported as one batch. Up to three items are added at a time. While the batch runs, the library toolbar shows **Adding N of M** and the current item's name with a progress bar, and a failed item does not stop the rest. A batch of one item shows **Adding** and the item's name instead of a count. The bar counts finished items plus the reported progress of each unfinished one, so it moves while a large item is unpacked or checked; before any item reports its size, the bar is indeterminate. The notice is one line as tall as the toolbar's controls, one toolbar gap above the search field, and keeps its height when **Dismiss** replaces the bar.

Each item being added has a row at the top of the library from the moment it is selected or dropped, including items added through **File → Open…**, Finder or a store download. The row shows the item's file or folder name and an empty icon tile, then the detected title and game type once detection reports them, with the item's phase (**Queued**, **Unpacking…**, **Checking…** or **Adding…**), a progress bar and **Cancel**. It is replaced by the game's own row when the game is added, and it leaves the list when the import fails or is cancelled. In the library window these rows take the place of the per-item progress list, which other windows still show. If every item is added, the batch ends with a summary that reads **Added N of M**, or **Added** and the item's name for a single item, and closes on its own.

Failed items, on the other hand, are collected from all finished batches into one banner, which reads **Added N of M** over those batches (**Not added** for a single failed item, **None of M added** when no item was added) and has a single **Dismiss**. Next to its reason, each failed item offers **Choose game file…**, **Retry** and an X button, **Remove from this list**. When the game format was recognized but the files are damaged or incomplete, the item has a folder button, **Show in Finder**, and the X button instead. The X button only takes the item off the list and leaves its files unchanged. Resolving one item updates the counts while the other failures stay listed.

A summary that lists failed items stays until **Dismiss** closes it or until the items are resolved. Once no failed items remain, it closes on its own 30 seconds after the batch finishes or its last failure is resolved, although the countdown waits while the pointer is over the summary and starts again when the pointer leaves.

When an import fails, its error names the selected item and the next step:

- For a folder with no game at its top level, or with more than one possible game, the error lists the games that MacLauncher finds inside it. Each row names the game, its path inside the folder and its game type, with **Add**. **Add all** adds every listed game when they are separate games, whereas choices that select one game, such as two executables in one folder, are added one at a time. The row keeps **Choose game file…** and the X button but leaves out **Retry**, because the folder would give the same result. **Open…** in the File menu offers the same games in its alert, with an **Add** button for each of the first three and **Add All** for separate games.
- When a folder contains more than one possible game and there is nothing to offer, the error asks for the game file or a more specific folder.
- For an unrecognized file, MacLauncher asks for the game's application, main game file or complete folder.
- A missing or unreadable item is reported with a request to locate it or check its permissions in Finder.
- If the search was incomplete, the error asks for the main game file.
- An unreadable installer points to an unencrypted offline installer, its companion data files, or **Runtimes → Tools → Installer reader**.

A successful import clears the error.

### Game list

The game list holds every saved game. Each row shows:

- the game icon, from the module or extracted from the app or executable;
- the game name and the game-type label on the first line (the module's short label, or its full label when there is no short label);
- a metadata line with the last-played time and the game path;
- a runtime label on the metadata line when the game's runtime differs from the game type's default, and a Modified label when that non-default runtime's settings differ from the game type's defaults;
- a save label that tells a custom save location from the default one;
- an **Unavailable** label on the metadata line, with a dimmed icon, when the game's files are not on disk, for example on a disconnected drive; hovering over the label shows the reason;
- a star button beside the name, filled gold for favorites.

Every row also carries **Play**/**Stop**, **Shortcut** and **Forget**, which work without opening or changing the inspector, while save tools and Cheats are only in the inspector. Rows for [window graphics](#window-graphics) have only Play/Stop.

A game's inspector opens when its title, icon or row background is clicked, and a second click on the same game closes it. From the keyboard, Tab focuses the title and icon button, and Enter or Space does the same as a click. The selected row has an accent marker and sets `aria-pressed`. The favorite, reorder, checkbox and quick-action controls keep their own behavior.

Cmd-click starts or extends a multiple selection, and Shift-click selects a range while selection mode is active. Because the selection follows the game path, reordering and state updates keep it.

In the Default sort, games can be reordered by hand. The reorder handle, or Option-Up and Option-Down, moves a game within the Favorites or Games group, and a game moved across the separator keeps its favorite status. Reordering also works while a search or filter is active, and hidden games keep their relative order.

### Search, filters and sorting

The global toolbar sits above both panes and narrows and orders the game list.

- **Search**: Cmd-F focuses the search field, which matches titles and paths as the user types. Clear search resets only the query.
- **Game types**, in the same text size as the scope menu beside it, opens checkboxes for the game types of the games in the library, with short labels such as RPG Maker MV, Ren'Py and Nintendo Switch. A game is listed under its game type whatever its selected backend, so 32-bit Mac games appear under Mac and Prosper games under PlayStation 5. All game types start enabled, and Select all and Deselect all change only these checkboxes. The menu closes on an outside click or Escape.
- **Show games** offers All games, Favorites and Running.
- **Sort** offers Default, Last played, Date added, Alphabetical and Game type. Every sort except Default has a reverse-direction control. Alphabetical sorting is natural and case-insensitive. Games with unknown dates or no play history stay last in either direction.

The Default sort keeps the dragged order and separates Favorites at the top. New games enter at the top of Games, and playing or re-importing a game does not move it. The other sorts, by contrast, place favorites among the other games, mark them with a star and hide the reorder controls. Favorites and sort preferences are stored in the launcher settings and survive restarts.

Search and filters apply after sorting. They never change the selected sort or overwrite the manual order, and clearing them keeps the sort. If the selected game is filtered out or removed, the inspector closes and the selection clears, and clearing the filter afterwards does not restore it.

### Selection and bulk removal

Selection mode applies one action to several games at once, such as finding missing files or removing entries. **Select**, beside the search field, turns it on, and **Done** or Escape turns it off. In this mode, checkboxes replace the reorder handles, the inspector gives its space to the list, and clicking a game's name or icon toggles its selection instead of opening the inspector.

- Shift-click or Shift-Space extends the selection across the visible range in its current order. Cmd-A selects the visible games when focus is outside a text field; search keeps the usual text shortcuts.
- Select all, missing-file selection and bulk actions respect the search, the game-type filter and the scope. Changing filters clears selections that become hidden, and clearing the filters does not bring them back.
- **Detect all missing** checks the current results on disk and marks missing paths, including games on a disconnected drive. **Select all missing** runs the same check and selects the visible missing games. Neither starts a background file system scan or a network request. Games whose files cannot be read or whose location does not respond show **Unavailable** with the reason and are not marked missing.
- **Forget selected** asks once in a native macOS dialog, then removes the library entries and their per-game launcher data while leaving the original game files in place. **Move to Trash** asks once, moves the selected paths to the Trash and removes their library data. Paths that are already missing are forgotten.
- When some Trash moves fail, the failed games stay in the library for another attempt and each error is reported.

### Window graphics

Besides games, MacLauncher can apply a graphics chain to another app's window, to one display or to all displays. [Window capture entries](../game-types/WINDOW.md) describes these window graphics in full. Their controls appear only on macOS 15.2 or later, with a graphics runtime that includes window graphics.

Window graphics start from **File → Apply Graphics…** or the Dock menu's **Apply Graphics…**. Either item opens the Apply Graphics window, a separate nonmodal window with a single instance, and choosing the item again brings that window forward.

While sessions run, the File and Dock menus also have a **Stop Window Graphics** submenu for ending them. Each window graphics entry appears there as an item named after it, which ends that entry, and separators divide the entries. For an All Displays entry with several displays, the submenu has a **Remove** item per display instead, followed by a separator and **Stop**. Each window or app entry is also followed by a **Toggle pointer in window graphics** item that carries the entry's name as its secondary label. After a separator, the submenu ends with **Toggle graphics for front app** and **Toggle pointer in window graphics**. When either of these two has a shortcut assigned, it is disabled and shows the shortcut as a native accelerator; without one, its secondary label is **Assign in Settings…**, and choosing it opens the Launcher section of Settings.

The Apply Graphics window offers the displays, apps and windows that a new session can process. Its header holds its title and a search field, which filters displays, apps and windows by name, title or detail. The list below it is grouped into sections:

- **Displays** shows a tile per display, named as macOS names it, plus **All Displays** when there are several.
- **Windows** shows window tiles grouped under each app's icon and name. Without a search, it shows at most 96 windows. A search also finds the windows left out and shows them under their app, with the app's icon in place of a preview.

Each tile has a preview that refreshes every few seconds, a one-line title and, where useful, a short detail such as a display's size or **Other Space or minimized**. When a window, display or All Displays already has an entry, its detail shows **Has window graphics**, joined to any other detail with " · ". Choosing such a tile starts nothing; the library instead reports that the session could not start because that target's library entry already controls it.

Clicking a tile, or pressing Return or Space on the selected tile, closes the window and starts a session, each time with a new library row. For keyboard use, the arrow keys move between tiles by position, Down Arrow in the search field moves to the tiles, Command-F or / returns to the search field, and Escape clears the search or closes the window.

The previews need the Screen & System Audio Recording permission. Without it, a notice with **Open Privacy Settings** takes their place and the window lists running apps by icon and name, so that choosing an app opens the macOS window picker for it. The **Displays** section then states that it needs the permission.

Once a window or display is chosen, a library row named after the app or display shows **Stop**. The row lasts as long as its session, which ends when its window closes or is removed, sharing stops, **Stop** is chosen or MacLauncher quits. Cancelling the macOS window picker for a new session leaves no row.

In the row's inspector, the Graphics tab edits that row's own chain live. The **Applied to** section names the row's window, app or display, with a remove button, and for All Displays it lists each display. Above that section, two **Keyboard shortcut** rows name **Toggle graphics for front app** and **Toggle pointer in window graphics**. Each is followed by its assigned shortcut in menu symbols or by an **Assign in Settings…** button that opens the Launcher section of Settings.

Unlike game rows, window rows have no **Shortcut** or **Forget** button, save tools or cheats. Their **Window capture** runtime settings hold **Output** (**In place**, **Fit screen**, **1.5×**, **2×**, **2.5×**, **3×**, **4×**, **5×**, **6×**, **8×** or **10×**), **Include pointer in capture** and **Show pointer in picture**. Choosing **Fit screen** or a scale factor without the Accessibility permission shows the macOS request, and the control returns to **In place**.

Two graphics shortcuts in Settings also act on window graphics. **Toggle graphics for front app** starts a session for the frontmost app, or ends that app's rows when it already has window graphics, and **Toggle pointer in window graphics** turns the drawn pointer of a scaled output off or on in the frontmost app's rows.

## Inspector

The inspector acts on the selected game. Game inspection, decompilation, extraction, patches and exports live here, whereas installing runtimes and tools, imports, builds, catalog checks and removal belong in the Runtimes window.

Selecting a game opens its inspector, whose header shows the game's name, its game type's short label (the one the library and Settings use, such as **Windows**) and the detected version on one line. Switching games scrolls the inspector back to the top but leaves the library's scroll position alone. Only the selected game's controls are mounted, and only its detail status actions run.

The inspector has these sections, in order: **Files**, **Launch**, **Patches**, **Tools**, **Graphics** and **Notes**. Optional sections appear only when the game type supports them.

All sections share one row layout. Each section has at most one help button, beside its heading: **Files** explains the module's entry selectors and App quarantine, and **Launch** explains Launch arguments, the runtime's description, requirements and data, Network access and Steam client on Play. Each of those rows' labels shows its own explanation as a tooltip. Field labels share one column and stay on one line; a long label supplied by a game type is truncated, with its full text shown on hover. Every row starts its controls at the value column, so a lone checkbox, such as Network access, sits at the start of that column. Graphics menus without an Options or Edit button extend to the same right edge as the other controls. For confirmations, the inspector uses native macOS dialogs with Cancel and a button naming the action, such as Forget, Patch or Remove.

### Game actions

The game actions at the top of the inspector start and stop the game and handle its saves, cheats, shortcut and library entry. They are **Play**/**Stop**, **Saves** (**Edit saves** when the game type supports save editing), Cheats, **Create shortcut…** and **Forget**. The module's capabilities decide which save and cheat controls appear, and Play is the only button with the primary style.

- **Create shortcut…** sits beside Play at the top of every inspector, with the tooltip "Save a .command file that starts this game when opened". It saves a macOS `.command` launcher under a chosen name and location, and that launcher starts the game with its saved runtime and settings without opening the library window. **Shortcut** on a library row does the same.
- **Play** becomes **Cancel** as soon as it is clicked, with **Starting game…** beside it, while the launcher checks that the game's files are on disk. This check can take a few seconds on a slow or sleeping drive, and **Cancel** during it ends Play before preparation starts. Later, during preparation, **Cancel** stops the pending launch while installation progress and **Starting** stay visible beside it. Once a download completes, the progress names the installation step that follows, such as **Checking download…** or **Extracting files…**, instead of showing a finished percentage, and a game type that reports counted work, such as PS5 modules converted, shows it as done of total. **Stop** is available as soon as the game process starts, before its first window appears.
- When Play uses another runtime because an optional download was unavailable, one line below the progress names the offered runtime, the reason and the runtime in use, for example "No KosmicKrisp (Intel) version is available to download. Using MoltenVK." The line stays for the rest of preparation.
- A notice from the latest Play, such as a Steam client that did not finish signing in or the runtime used instead of an unavailable download, appears below the actions until the next Play. A save-location read that fails after a runtime change appears there as well, naming the runtime and the reason.
- When the game's files are not on disk, a notice below the actions gives the reason, with **Locate…** beside it for choosing the files' new location; if a location is refused, its reason appears below the notice. **Play** stays enabled: it checks again, then starts normally if the files have returned or otherwise reports the reason. Patch controls and tools that read the game's files are disabled until the files return, with the same reason in their hover text. [Unavailable game files](../library/GAME_PREPARATION.md#unavailable-game-files) lists what keeps working.
- **Forget**, whose icon is shaped like a trash can, removes the library entry and clears the per-game launcher data under `userData/games/<gameId>/`. The original game files stay on disk. Forget is refused while the game runs or is being prepared to run. Reads and other actions already running for the game, such as the inspector's reads of a game just added, finish first, and the row reads **Removing** meanwhile. The inspector's reads asked for meanwhile, the graphics editor's input discovery and template reads included, wait for the removal and show no error: once the game is gone they get no answer, and if the removal fails they run as usual. Play and other actions asked for meanwhile are refused until the removal finishes.

When the selected runtime can only inspect the game, a format or compatibility explanation replaces Play. In that case launch arguments, network access, Create shortcut…, save and cheat controls and Graphics are hidden, and the library row has no Shortcut, although runtime selection, inspection tools and Notes remain. A game that can launch but whose runtime is not installed keeps every control.

### Files

The Files section shows where the game and its saves are and how the game was detected.

- **Game path** shows the detected path. In a long path the leading folders are shortened so that the final name stays visible, and the complete path is in the tooltip. The folder icon reveals the path in Finder.
- Module launch choices (`ui.entrySelectors`) follow the game path.
- **Saves** shows the active save folder, default or override, when the module declares `supports.saveLocation`. A folder inside MacLauncher's own data reads **Managed by MacLauncher**, with the full path in its tooltip. **Change…** picks a custom folder, **Reset** removes the override, and the folder button, last on the row like the Game row's, reveals the save folder.
- Imported native apps offer **Remove quarantine**, which runs `xattr -dr com.apple.quarantine` on the app.
- The collapsed **Detection** disclosure holds the format, version source, confidence and an optional detection trace with its own refresh button. For MV and MZ games, the version and confidence rows do not apply and are omitted. Module info fields (`ui.infoFields`) also appear here as read-only rows for values such as build metadata, module flags and runtime status; LÖVE, for example, uses them for the detected engine version and AppImage extraction state. A field is hidden when its `hiddenWhen` conditions match.

### Launch

The Launch section sets how Play starts the game: its arguments, runtime, network access and runtime version.

- **Launch arguments** is available for every game and runtime. The field saves on Return, on Save or when focus leaves it, keeps quoted values, and stays the same when the runtime changes. The **Launch** heading's help explains the argument syntax, as does the label's tooltip, and saved shortcuts use the same value.
- **Runtime** lists the module's `runtime.supported` entries, labeled with `runtime.entries[<id>].label`, so the names match those in Settings and Runtimes. Runtimes that name the same `runtime.entries[<id>].hostGroup` share one entry named after it: the Wine sources, CrossOver, Sikarugir, WineCX, Highball Wine and MetalSharp Wine, are listed once as **Wine**. Game types and runtimes keep distinct names, such as RPG Maker 2000/2003 and EasyRPG Player, or Java and Java (Temurin). From module support and availability, the launcher works out the runtime that actually runs. A new choice is saved and shown at once, and the game's save locations for that runtime are then read from its files, with the **Saves** row updating when they arrive. If the read fails, the earlier locations stay and a notice below the game actions gives the reason. When another runtime is chosen while a read is still running, only the newer choice's locations are kept. The gear button to the right of the menu, on the same line, opens the [runtime settings window](#runtime-settings-window) for this game.
- **Wine** follows the Runtime row when the game runs on a Wine source and lists the sources that can run it, in the order of `runtime.supported`. Choosing **Wine** in the Runtime menu selects the game type's default runtime from Settings or its manifest when that is a Wine source, and otherwise the first source listed. A saved source that no longer applies, such as CrossOver after the application is removed, stays selected in the Wine menu and is marked **(saved; incompatible input)**; the Runtime menu marks **Wine** the same way only when no source applies. The Wine label's tooltip describes the selected source, and so does the Launch help, under the source's name.
- Flash games offer the universal Flash Player, which needs no Rosetta, and Ruffle. LÖVE games offer **LÖVE**, with downloadable releases and nightlies, and **Game's macOS app** for imported `.app` bundles.
- **Network access** is a per-game checkbox.
- **Steam client on Play** appears after Network access for Steam games that can start the Mac client. Its choices are Default, which follows Settings and names its current value, Ask, Start automatically and Don't start. With Ask, when Steam is not running, Play shows **Play with Steam?** with **Play with Steam** and **Play Without Steam**; the second button starts the game without starting or waiting for the client. The Steam client bridge asks its question with the same title and buttons, and in another download's dialog the bridge appears as an **Also connect to Steam** checkbox.

When the selected runtime has a runtime manager, version controls follow:

- **Version** holds the per-game override or the default version from Settings.
  - Its first entry reads **Automatic**, then **Automatic (vX)** once the launcher has looked up vX, the version Play uses when the game has no per-game choice. That version is a compatible installed version when one exists, and otherwise the version Play installs, which is the game's recommended version or the default version. When no version is known, the entry stays **Automatic**. The Runtime row above already names the runtime, so versions in this menu leave its name out, such as **Automatic (1.0.24 · Wine 11.0 rev 1)** for Sikarugir.
  - A per-game choice is shown as the selected version itself, including a version that is not installed or no longer listed. Play can also match a choice to an installed build that is spelled differently, such as Godot's 3.5.2 for 3.5.2-stable; once the launcher has looked that build up, the menu shows it, and the saved choice is unchanged. Until the lookup returns, a choice that is not installed under its own spelling reads as itself without a marker. Afterwards, a choice for which Play has no installed build is marked **(not installed)**.
  - The remaining entries are the installed versions and the game's saved choice, whereas versions that are only available to download are listed in Runtimes. A damaged or incomplete installation stays in the menu, marked **Needs repair**. An installed build that this Mac cannot run is left out unless it is the game's saved choice, which is then marked **Unavailable**; examples are a build for an unsupported processor, one that requires a newer macOS and a registration whose files are missing.
  - Buttons beside the menu deal with versions that are missing or damaged. When the recommended version is not installed, **Install** installs it. When the game's choice, or without one the recommended or default version, needs repair, **Repair** removes the damaged copy and installs the same version and build again, as **Reinstall** does in Runtimes. These buttons stay on the menu's line when they fit beside a menu wide enough to show an entry such as **Automatic (v3.5.2-stable)**; otherwise they wrap under it, and the label stays on the menu's line.
- **Variant** holds the per-game override when the manager offers several variants. Its first entry, **Default (X)**, names the variant Play uses without an override. This is the variant the module recommends, such as the Godot build that the game's files and installed builds select, or otherwise the manager default. When the game requires a variant, the menu shows it as the selection, the other variants are disabled, and the reason appears under the menu, while a saved choice that does not apply stays saved. **Install** installs the variant that Play uses.
- Libraries that the runtime's installed versions carry, such as the Live2D library of a Ren'Py SDK, follow as read-only rows for the version Play uses: the version's own choice, otherwise the Automatic version once it is known, with **Checking…** until then. A row reads the library's summary, such as **Cubism 5-r.5**, otherwise **Installed** or **Not installed**, and the help beside its label says where it is managed. A runtime whose installed versions carry no libraries has no such rows.
- Manager-specific selectors appear where needed, such as the Java line or major version, or the LÖVE release or nightly channel.
- **Runtimes** opens version management when the runtime has a download or an automated build. Fixed built-in runtimes have no such link but keep their name, version choices and runtime settings.
- Wine runtimes then list the translator each Direct3D version, the Vulkan driver and video codecs use. A choice that is also what runs reads once, and a choice that falls back reads as the choice, an arrow and what runs. Neighbouring rows that read the same share one row naming each of them, such as **Direct3D 9, 10 / 10.1 and 11**, and when every row reads the same, such as **Sikarugir's automatic choice**, a single **Translators** row shows it, with the rows it stands for in its label's tooltip. Until the runtime's status arrives, a **Translators** row reads **Checking…** in their place for every Wine runtime, including a game that has never been played, so the rows do not push the sections below them down when they arrive; a status that cannot be read leaves **Unavailable** there.

### Patches

The Patches section applies and removes the patches that a module offers for the game. **Libraries** appears when a module patches the game's library versions, as MV does for the PixiJS 5 patch set. It shows the patch status (Not patched, Patched or Partial) with any warnings, a Patch or Unpatch toggle, Refresh, and per-library version overrides stored in `moduleData.libVersions`.

When the module declares `supports.cheatsPatcher`, **Tools** shows the status of the in-game Tools injection, again with a Patch or Unpatch toggle and Refresh. A patch from any MacLauncher version is recognized by its hook markers, file names and folder. Tools files that differ in content from the running version's files read as Partial with a warning, and the row then offers Patch, which replaces them, beside Unpatch, which removes the patch and restores the game's original files.

### Tools

The Tools section runs a module's actions on the game, such as extraction, decompilation and builds, arranged in the ordered groups of the module's `ui.actionGroups`. Each action is primary, secondary or danger, and entry data can hide or disable it. A group shows all of its actions on its row, with worded actions first. Reload, reveal and remove-output actions follow as icon-only buttons (circular arrow, folder and trash can) whose tooltip and accessible name carry the action's text. [UI field and action schema](MODULES.md#ui-field-and-action-schema) describes the full rules.

While an action runs, it shows a busy state, and when it finishes its result appears below the buttons without another click. A module can limit a result to one concise field, and passive result fields stay in the group's collapsed **Details** disclosure. **Reveal** buttons in results use the interface font, and printed paths stay monospaced.

Examples of module actions:

- RGSS: reload, reveal, extract or remove runtime assets; extract; reveal or remove extracted files.
- Java: extract with Vineflower, then reveal or remove the extracted output.
- Ren'Py: check patch status, patch and unpatch; build app bundles and reveal or remove them; extract, then reveal or remove the output.
- MV and MZ: install or remove the clipboard and save slot plugins; extract, then reveal or remove the extracted files.
- Tyrano and Construct: extract packaged bundles, reveal the extracted roots and remove the extracted data.
- Video: preview the saved graphics settings, or export compatible effects to a separate video file.

### Graphics

The collapsible Graphics section edits the game's effect chain, the ordered effects that process its picture. The [graphics guide](../graphics/README.md) explains the chain, providers and the extra inputs that temporal and video-plane effects need.

#### Heading and presets

The section's heading summarizes the chain and holds the controls that act on it as a whole. Clicking the heading opens or closes the section, and that state applies to every game until the launcher quits. While the section is closed, the heading shows a one-line summary of the enabled effects, any game resolution set on its own, the live state and warnings. The heading row also holds a checkbox that turns the whole chain on or off without changing its settings, a help button, which also explains the Simple and Advanced views and lists, by label, the explanation of each shown output row, such as Game resolution, Frame pacing and Display sync, the application status and a **⋯** menu with the saved presets, **Save as preset…**, **Manage presets…** and **Clear effects**.

**Save as preset…** stores the current chain. Applying a preset copies its settings, so later edits to the preset do not change games that already use a copy. **Clear effects** removes every effect, together with any game resolution an effect requested, although a game resolution set on its own stays. After a preset is applied or the effects are cleared, **Effects replaced** with **Undo** appears beside the heading until the next edit.

#### Simple and Advanced views

The open section starts with a choice between the Simple and Advanced views. Because both edit the same saved chain, switching keeps the order, the effects and their settings, and the chosen view stays selected for other games until the launcher quits. Games start without scaling, and imported videos start with native Lanczos Sharp filtering.

Simple groups implementations by what they take in and produce: Image filter, Downsample, Upscale, Temporal upscaling and Frame generation. Advanced uses the same categories but adds ordering and repeated rows, each with its own enable, move, remove and settings controls.

Some Simple choices also set up sizing. Simple Upscale requests a half-resolution input and a presentation fit when the sizing has not been customized, and Simple neural reconstruction chooses a compatible local model, an automatic working size and an output fit. Each of these turns on only its own operation, so manual sizing and unrelated effects keep their saved choices.

The sizing rows that such an effect adds belong to that effect. Simple lists only the effect, whereas Advanced shows each row in order, and editing a sizing row there turns it into an ordinary row. Removing an effect's input row also removes the game resolution requested for it.

#### Effect menus

Effects are picked from menus, and each menu leads with **Recommended** choices. Specialized variants, including libplacebo copies of the native kernels and unnamed files from an installed collection, follow under **More** and also appear directly in search results; once shown, each is listed under its group's heading.

- Downsample and Upscale menus list shaders with a fixed direction first, then shaders that take the row's size under Any size. Image filter entries and built-in resize methods carry no size tag, and frame-generation entries carry no output tag.
- Shaders from an installed collection are listed under the collection's name, each named after its shader file. Other shaders appear under purpose headings such as Sharpen, Colour and tone, CRT and retro, and Depth.
- An effect's name omits its pack name where the menu already shows it, and searching for the pack name still finds it. Availability notes such as Needs depth appear as muted text beside the name.
- Rows that need scene inputs the game's frame source does not supply are listed last, under **Needs scene inputs**.
- libplacebo filters have readable names, including filters that the provider lists only by identifier.

A closed menu shows only the selected name. Large menus have a local search by name and descriptive tags, in which arrow keys move through the matches, Enter selects and Escape closes. Off and **Manage filters…** are always available; **Manage filters…** opens the shader library in Runtimes, and filters imported there appear at once in open menus.

The built-in effects include CRT, Grayscale, Colour, Sharpen and CAS Sharpen. Imported effects can be ReShade `.fx`, RetroArch `.slangp` or `.slang`, MPV/libplacebo `.glsl` or `.hook`, LUT `.cube` and ISF `.fs` or `.isf` files. Color, CRT and restoration work as searchable descriptions and add no top-level controls. The selected file name is shown compactly, with the full path on hover.

Options appear only for enabled operations, and help buttons inside them hold longer explanations. A row's status keeps its own help button for why a selected implementation is unavailable, inactive or waiting. The output rows below the chain, from Game resolution to Drawables, have no help buttons of their own; the section heading's help lists their explanations. While the game runs, an effect's Options also show its observed input and output resolution.

#### Sizes

A shader's declared output geometry decides which resize category it joins, although a shader selected or dropped on a row stays in that row. Its size options reuse the resize controls. When a shader renders at a requested size, it gets Output size, which offers only sizes in the row's direction if the shader accepts both; a fixed-scale shader instead shows its declared scale with its own window fit. When a shader replaces another in a row, it keeps the row's explicit factor or pixel size, even if that size moves the row to another resize category, while window fits and automatic sizing follow the new row.

#### Output and live changes

An **Output** disclosure, with the same summary text size as **Advanced** tool groups and **Detection**, holds motion clarity, tone mapping, frame pacing, adaptive quality and comparison, and it opens automatically when any of them is set. Automatic motion clarity follows a selected subframe shader and reads **Automatic (Off)** while no shader is enabled. **Status details** lists the processing that the running game reports.

Through the shared graphics layer, a running game accepts live changes to providers, filters, parameters, order and sizes while keeping its original window and native fullscreen behavior. Whether a change to the game's render size or to the native player applies live depends on what that renderer or player supports. When scene inputs are missing, the affected row waits, and compatible rows that do not depend on it keep running.

#### Saving and errors

Number fields save on Enter or when focus leaves the field, and Escape restores the saved value; empty or invalid text is never saved. Sliders save after a short pause.

Saved graphics settings that cannot be read as a whole, or that come from a newer launcher version, are not applied. The section shows the reason instead, and **Clear effects** takes the place of the effect controls until the settings are cleared.

A problem in one part has a narrower effect. An unreadable row, source resolution or output setting is left out and listed with its reason, while the remaining settings stay in use and editable and are stored on the next save. A saved effect that cannot run as saved, such as one with a missing shader file or a retired method, stays off, and its row shows **Needs attention** with the reason. In each case the inspector explains why the effect is unavailable and keeps its setting editable.

Turning Graphics off keeps the chain. While Graphics is off and an effect is enabled, a line above the effects reads **Graphics are off. Saved effects are kept and inactive.** with **Turn On**, and each enabled row in Advanced reads **Inactive**.

A row can also be inactive because of its frame source. A source that can never supply a method's inputs does not list that method; video playback, for example, lists no method that needs renderer depth, motion or camera. A saved row that already holds such a method reads **Inactive** with the reason and offers the working method of its kind, such as **Use MetalFX image interpolation**.

If a save leaves out part of an edit, each part is listed under **Some changes were not saved** until the next save. If a running game skips an effect while preparing the chain, for example one placed after an effect that removes its scene inputs, the row shows **Needs attention**, and the status reads **Partly applied** while the other effects run.

#### Runtime support

The effects are available across these runtimes and on both processor types:

- NW.js and patched NW.js use the same per-game effects setting. Effects are applied through the runtime's graphics API, and the selected NW.js version and game profile stay in use.
- With effects on, Ren'Py and native app bundles keep their own shell launcher scripts and interpreters. Custom NScripter app runtimes start through their bundle executable when effects are on, so the game process receives the effects configuration.
- The effect layer and shader compiler come in Apple Silicon and Intel versions, and Intel games get the same graphics controls through Rosetta.

### Notes

The Notes section keeps free-form notes for the game. **Notes** stores them as plain text in the game's library record, with line breaks and Unicode kept across launches and detection. **Save notes** or Cmd-S saves explicitly, leaving the text field also saves, and pending changes finish saving when another game is selected. Because notes stay in launcher data, they are removed when the game is forgotten.

## Windows

### Settings window

Settings holds the launcher's preferences and the default settings of each game type. It opens in a separate, nonmodal macOS window: Cmd-, opens or focuses it from any launcher view, and the native close controls or Cmd-W close it. Meanwhile, the library stays usable and keeps its selection, inspector, filters and scroll position, and changes appear at once in every launcher window.

The sidebar starts with **Search settings**, followed by the sections. The first, Launcher, holds:

- **Appearance**: System (the default), Light or Dark. The choice applies immediately to every open launcher window and its native controls and is restored at startup, while game windows keep their black background.
- global toggles for game icons and non-default tags;
- **Steam client on Play**, which defaults to Ask;
- the [graphics shortcut](#graphics-shortcuts) recorders and **Screenshot folder**;
- **Updates**: the **Check for updates…** button, with the result of the latest check beside it on one line while the window is wide enough. While an update downloads, the button becomes **Cancel download** and the result shows the progress; once the update is ready, it becomes **Restart to update**. The button opens the same native dialogs as the menu command;
- **Check for updates at launch**, which is off by default.

**Environment variables** follows Launcher and holds the global [translator environment variables](../runtimes/TRANSLATOR_ENVIRONMENT.md#global-values). Each runtime or translator has one collapsed block, whose title counts its stored values and which contains one table of `NAME = value` rows grouped by translator, an add row and one **Reset**. The blocks form one list with a separator between them, as wide as the settings rows. **Graphics** comes next, with the [shader library and the saved presets](#graphics-settings). The module sections follow, each headed by the name of its sidebar entry, such as **Windows**, and sorted by that name, ignoring case and with numbers in numeric order; the macOS Game section, which holds the native macOS app runtime, is listed as **Mac** in that order. The Settings sidebar therefore reads Launcher, Environment variables when present, Graphics, then the game types by name.

Every setting that changes how a runtime behaves is in Settings, because Runtimes only downloads, removes and refreshes runtimes and chooses their default versions. The video player's runtime settings therefore also hold the plugin switches: **uosc controls**, **Timeline previews** and, under **Added plugins**, one **Use <name>** switch for each plugin added in Runtimes. Its **Additional scripts** list names scripts that load from their own location, whereas adding a plugin in Runtimes stores a copy that MacLauncher maintains.

#### Graphics settings

**Settings → Graphics** has two tabs, **Shaders** and **Presets**, with arrow-key, Home and End navigation. Both read the graphics catalog while shown, and changes from any window appear at once.

- **Shaders** holds the shader library, which **Manage filters…** in the inspector opens with its type filter set to the row's type. It is a table of every included, collection and imported shader with Name, Input → output, Origin / status and Actions columns, a search field and a type filter. In this table, **Source** expands a row to show its file path with a **Replace file…** chooser, and **Remove** leaves the files in place. Names read as text, in line with the Name heading; an editable name shows its field while the pointer is over it or while it is edited, and saves on Enter or when focus leaves the field, while Escape discards an edit. Every cell's first line shares the name's baseline, a shader's help button follows its format line so every name field keeps the column's width, the Actions heading sits over its right-aligned buttons, and the header row stays at the top of the pane while the table scrolls.

  **Import filter…** adds ReShade `.fx` effects, RetroArch `.slangp` presets or `.slang` shaders, and MPV/libplacebo `.glsl` or `.hook` shaders, which then appear in every game's graphics menus. Supported shader files that are dragged onto the table or the launcher, or opened with Finder's **Open With**, are imported the same way, while local `.dlssmodel` packages go to the neural model library. **Download shaders…** opens the shader collections in Runtimes → Effects → **Shaders**.
- **Presets** selects, renames, edits, copies and deletes saved presets; **Manage presets…** in the inspector's graphics menu opens it. The trash button, **Delete…**, asks for confirmation in a native dialog, and games that applied the preset keep their own copies. With no saved presets, the editor opens empty.

A Runtimes link from an earlier version to the presets, or to the shader library filtered by type, opens the matching Graphics settings tab.

**Search settings** matches section labels, runtime names and runtime IDs and keeps the selected section open; when nothing matches, the sidebar shows **No matching sections**. Cmd-F focuses search. From the keyboard, Up, Down, Home and End move through the sidebar, Up or Down from the search field moves to the results, Enter opens the first result and Escape clears the search. Only the selected section's settings are rendered.

Each module's section is built from its `settingsDefaults`, which can declare boolean, number and string inputs and the default runtime menu; a module without configurable fields shows an empty section. Text and number fields save on Enter or when focus leaves the field, Escape discards an edit, and an empty number is not saved. Every boolean field uses the same checkbox, in the launcher accent color.

Settings rows are laid out the same way in the Settings window, the runtime settings windows and plugin cards, with a label column wide enough for the longest label, such as **Toggle pointer in window graphics**, and a control column of limited width. Controls start at the edge of the control column. Text fields, number fields and text areas fill that column and end on the same line, a menu is as wide as its choices, as a native pop-up button is, and checkboxes sit at the column's start. A button after a field, such as **Browse…** or **Add…**, has one shared minimum width, so the fields before such buttons end together. Beside a text area, the label and such a button line up with the field's first line.

Within a game type's section, runtime tabs show each runtime's settings for that game type inline, marked "Modified" when they differ from the global defaults. The Wine sources share one **Wine** tab, marked "Modified" when any source's settings differ; a **Wine** menu at the top of the tab picks the source whose settings are shown and adds **(Modified)** to each source whose settings differ. Opening the tab shows the default runtime when it is a Wine source, and otherwise the first source. The Default runtime menu likewise lists **Wine** once, and when the default is one of several Wine sources, a **Default Wine** row below it picks the source. The Windows game type, whose runtimes are all Wine sources, therefore has no Default runtime menu but has **Default Wine**, and its settings follow a **Wine** heading. A game type with a single runtime shows a heading naming it, such as Java (Temurin), instead of one tab, and has no Default runtime menu. When that runtime has the game type's own name, as Window capture's does, the section title already names it, so its settings follow the title with no second heading unless they are marked Modified. The menu does stay, however, when the saved default is not one of the game type's runtimes; it then lists the saved value with a prompt to choose a compatible runtime.

The inline form is titled with the selected tab's label and does not repeat the window heading and scope subtitle. Each section with explanations has one help button, beside its heading: the **Launcher** and **Environment variables** headings, and a game type's heading for the shown runtime's form. **Graphics** has none. Its popover lists, by label, the explanation of every row in the section that has one, including protection details, and each row's label shows its own explanation as a tooltip. Neighbouring rows with the same explanation share one entry that names each of them, such as **Direct3D 8, 9, 10 / 10.1, 11 and 12**. Even without configurable fields, a runtime with descriptive metadata keeps an information tab that shows its details and automatic preparation.

#### Graphics shortcuts

Graphics actions can have keyboard shortcuts that work from any app. The Launcher section has a shortcut recorder for **Bypass graphics effects** and **Save processed screenshot** and, where [window graphics](../game-types/WINDOW.md) are available, for **Toggle pointer in window graphics** and **Toggle graphics for front app**. [Shortcuts and screenshots](../graphics/README.md#shortcuts-and-screenshots) describes what each action does.

- Clicking **Record shortcut** changes the button to **Press shortcut…**, and the next key combination becomes the shortcut; Escape on its own cancels the recording. An assigned shortcut appears in menu symbols, such as ⌃⌥⌘B, with an X button, **Clear**, beside it.
- A shortcut combines Control and at least two of Option, Shift and Command with a letter, a digit, F1 to F20, Space, Tab, Backspace, Delete, Return, Escape, an arrow key or a punctuation key. These modifier combinations are chosen because macOS and app menu commands leave them free.
- The recorder refuses three kinds of combination, each with a message: any other set of modifiers ("Use Control with two of Option, Shift and Command. macOS and most apps leave these combinations free."), a macOS shortcut of that form ("Control-Shift-Command-3 is a macOS shortcut: Copies a screenshot of the screen.") and a combination that another action already uses ("This shortcut is already assigned to Bypass graphics effects."). The refused macOS shortcuts are Control-Shift-Command-3, -4 and -5, Control-Option-Command-8, -comma and -period, and Control-Option-Command-Escape and -Space. Only valid, distinct assignments are saved.
- The bypass, screenshot and pointer shortcuts are registered only while a game or window graphics session runs, and the window graphics shortcut whenever window graphics are available, so that each works from any app. When another app already uses a shortcut, its row shows "Another app is using this shortcut."
- When one game is running, the bypass and screenshot shortcuts act on it. With several running, they act on the game whose process or captured app is frontmost, then on the game whose process started the frontmost app (such as the wine process of a Wine game), and otherwise on the most recently started one. The window graphics and pointer shortcuts, by contrast, act on the frontmost app.
- **Screenshot folder** follows the screenshot recorder. Screenshots go to ~/Pictures/MacLauncher until **Choose…** selects another folder, after which a **Default** button appears that returns to ~/Pictures/MacLauncher. Each file is named after the game and the local time, in the form macOS uses for screenshots, such as `Example Game 2026-10-31 at 14.05.09.png`; another screenshot in the same second adds ` 2`, ` 3` and so on before the extension. Characters that a file name cannot hold become spaces, and the title is limited to 96 characters.

### Runtime settings window

The runtime settings window holds one game's own settings for its runtime. The gear beside a game's runtime opens it as a dedicated window for the game's saved runtime, where every field starts at the game type's default unless the game overrides it. One such window exists for each game and runtime, and one for each game type's runtime defaults, so opening it again focuses the open window. Because the window changes only preferences and works from local state, downloads, catalog queries and installing tools are left to the Runtimes window.

- Choices save automatically, text and number fields save on Enter or when focus leaves the field, and Escape discards an edit. **Reset** clears the game's overrides.
- Fields that a game type marks as advanced come after the common fields, inside one collapsed **Advanced** group that shows how many fields it holds. The group appears only when a runtime has both kinds of field; otherwise all fields are listed together. For RPG Maker XP/VX/VX Ace (MKXP-Z), the common fields are RTP source and path, RGSS version, Start fullscreen, Preserve aspect ratio, Resizable window, Display FPS, VSync, the default window size, F12 reset and F1 settings.
- Labels stay on one line in the label column. Menus use the available width and move adjacent actions to the next line when space runs out, and a long selected label ends in an ellipsis, with the full label and its exact saved ID in the menu's tooltip.
- A dependent setting appears only when its controlling option applies, and hiding it keeps its saved value. The window has one help button, in its header: its popover holds the runtime's preparation and data details and lists the description of every shown field by label, and each field's label shows its description as a tooltip, while platform requirements stay visible.
- Local account, device and runtime choices load independently. Refresh keeps the saved selection and the existing choices while each provider updates, and a game launch uses the saved selection without the window being open. These lists come from the backend worker that holds the inspector's reads of installed runtimes, so opening a window, per game or in Settings, starts no worker and reuses what the inspector already read. For unchanged settings, a menu shows its last list at once; otherwise it names the saved selection and becomes selectable when its list arrives.
- A runtime with a translator choice adds an **Environment variables** section with one table, grouped by translator, for the translators that the current settings choose. That list follows unsaved and saved choices alike, and the table shows the global values from Settings together with the game's own changes, additions and removals. [Translator environment variables](../runtimes/TRANSLATOR_ENVIRONMENT.md#editor) describes the rows, badges and keys.

### Runtimes window

Runtimes and tools are installed, updated and removed in the Runtimes window. It shows downloadable game runtimes, tools and registered local applications, and it keeps the core graphics components and internal helpers that ship with the app apart from the game-runtime choices.

Like Settings, Runtimes opens in a separate, nonmodal macOS window. Reopening it focuses the same window and keeps its selection and version choices, and a game's **Runtimes** action selects the relevant runtime manager. The native close controls or Cmd-W close the window, and the library stays usable during runtime operations.

#### Sidebar and search

The window's sidebar lists its entries and starts with **Search runtimes**, which matches group labels, subtab labels, runtime names and runtime IDs and keeps the current panel open; choosing an entry found through one of its subtabs opens that subtab, so searching for Sikarugir opens **Wine · Intel** at Sikarugir. With no matches, the sidebar shows **No matching sections**. Cmd-F focuses the search, Up, Down, Home and End move through the sidebar, and Escape clears the search.

Sidebar entries are grouped under headings, in this order:

- **Game engines**, sorted by their shown labels in the same way as the Settings sidebar: ignoring case, with numbers in numeric order.
- **Consoles and mobile**: AnyPS5, Prosper, nxnative, MacLauncher Android, Mac.apk, AIM and PlayCover.
- **Compatibility**: Wine · Apple Silicon, Wine · Intel, Steam client bridge, Steamworks4j, DOSBox and 32-bit Mac.
- **Graphics**: the Effects, DirectX → Vulkan, DirectX → Metal, Vulkan drivers and Video codecs entries.
- **Tools**, a single entry set apart by a divider line, without a heading that would repeat its name.

Each module assigns its runtime groups to these headings in its manifest, and an unassigned group appears under Game engines. Search filters the entries under every heading and shows only the headings with matches. The Settings sidebar, by contrast, is a single list without headings.

When a specific runtime is opened from elsewhere, the window reveals its sidebar group and selects the matching subtab, clearing any search that would hide it. A Wine source that is a subtab of both Wine entries opens under **Wine · Apple Silicon**. The selected entry is scrolled into view again once the panel beside it has laid out and when the window is shown; an entry outside the visible part of the list is scrolled to its middle, never left against an edge. A panel that fails to render shows its error inside the panel, and the sidebar and subtabs stay usable.

#### Entries and subtabs

Wine has one entry for each processor its versions run on, **Wine · Apple Silicon** and **Wine · Intel**, with a subtab for each Wine source: CrossOver, Sikarugir, WineCX, Highball Wine and MetalSharp Wine. Each subtab holds that source's versions for the entry's processor, judged by the processor slices measured in an installed copy, then by the processor its catalog states. A source with versions for both processors, such as Highball Wine, is a subtab of both entries, and a source whose processor is not known yet, such as one whose versions are not loaded, is a subtab of both. A member of a source's group without processor facts of its own follows that source, so **CrossOver graphics integration** is a subtab of **Wine · Intel** only, beside CrossOver. Choosing a subtab keeps the entry that is shown, including a source whose automatic processor is the other one. While no source has a known processor, a single **Wine** entry holds them all. An entry with one source shows that source's panel without a subtab strip, and the window remembers each entry's subtab while it is open.

An engine's entry keeps its backends and its engine-specific tools together as subtabs, with the common runtimes first. For example, Unity holds Unity Mono, Cpp2IL and AssetRipper; GameMaker holds Official, Butterscotch, Classic (OpenGMK), GM8Decompiler, UMT and Graphics helper; and WOLF RPG holds Browser Woditor, WolfTL and UberWolf. **Tools** holds the tools and helper packages that several engines share: Installer reader, FreeArc decoders, SREP, WineVulkan helper, GOGdl, Legendary, ILSpy, SteamCMD, RPGMakerDecrypter, JADX, Apktool, msg-tool, Vulkan loader, Android image reader, Android system images and Rizin / Ghidra, followed by **Downloaded files** as its last subtab. [Where tools appear in Runtimes](../tools/README.md#where-tools-appear-in-runtimes) lists the entry for every tool. MKXP-Z, Flash Player and the native and web NScripter players have their own sections.

Under the Graphics heading, the translator components that MacLauncher installs and updates are grouped by what they produce. **DirectX → Vulkan** holds DXVK, Wine vkd3d and vkd3d-proton, **DirectX → Metal** holds D3DMetal and DXMT, **Vulkan drivers** holds MoltenVK and KosmicKrisp, and **Video codecs** holds GStreamer codecs. Each component has its own version controls and its own separate installations. A component that MacLauncher both builds and takes from its publisher is one subtab: **DXVK** holds MacLauncher DXVK and upstream DXVK, **DXMT** holds MacLauncher DXMT and upstream DXMT, and **KosmicKrisp** holds MacLauncher KosmicKrisp and upstream KosmicKrisp. Its Versions card names each source, **MacLauncher Builds** and **Upstream**, and its Installed card lists each source's copies under that source's name, with that group's own **Default** menu, because Play keeps a separate default for each. Every installed row in the three translator and driver entries (DirectX → Vulkan, DirectX → Metal and Vulkan drivers) carries its CPU build as a badge, **Apple Silicon**, **Intel** or **Universal**, and two installed builds of one version are two rows with different badges. An installation made only of Windows code, such as DXVK, has no CPU badge, and the Windows tools and Windows Steam client files carry no processor label. Their **Build** menu, **Automatic (Apple Silicon)** and **Intel (Rosetta)**, sits under **Additional sources**, and a version in their download menus names its build only when it differs from the chosen one and is not Universal. Other entries keep the processor mark described in [Processor builds](../runtimes/README.md#processor-builds). In the Windows runtime settings, named engines and versions are selected separately for each Direct3D version from 8 to 12, for the Vulkan driver and for video codecs, and the inspector reports the choices actually in use and any fallback. [Graphics translators](../runtimes/TRANSLATORS.md) specifies how these components are loaded and how they behave for compatibility.

Groups, labels, order, section labels and whether MacLauncher can install and remove a runtime all come from runtime-manager metadata. Each subtab keeps its own version settings, installation actions and downloads. Some groups also have section selectors, such as the LÖVE release lines and nightly builds or the Java runtime lines with Vineflower, and the window remembers the chosen section of each group while it is open.

Subtabs stay inside the right panel and scroll horizontally, never vertically. Arrow keys, Home and End select them, an overflowing strip has left and right scroll controls, and the subtabs fade out before a control on a side where more subtabs follow. The active subtab keeps its top and side borders and shares the panel's background.

The selected subtab names its panel, whereas an entry without subtabs shows the backend name as its panel title. When the backend's full name differs from the label, hovering the subtab shows it, such as UndertaleModTool CLI for UMT. A subtab for a section of a group member is not prefixed with the member's name again when the section name already begins with it.

#### Versions and downloads

Each subtab lists the versions its sources offer for download and the versions already on this Mac. While the launcher is still reading a runtime's state, its subtab shows **Loading…** in place of the lists, so an empty list is never shown for versions that are installed. The list of available downloads stays empty until **Refresh**, **Install** or Play loads a catalog, although results found earlier load from the local cache. [Release catalogs](../runtimes/RUNTIME_CATALOGS.md) describes when catalogs load.

- Each source is one row: its version menu, Install, then its links and refresh button at the end of the row. The menu is labeled **Version**, or with the source's name when a subtab has several sources, and those names share one column width so the rows' controls line up; a subtab's only source is not named again, because the subtab already names it. A description appears only when the catalog supplies one, and a link into the same repository as another link on the row is not repeated. MacLauncher Builds and upstream downloads never share a menu, and incompatible runtime families use separate subtabs.
- Each version is labeled with the upstream version it packages, and its tooltip holds the exact version. For an upstream without releases, a MacLauncher Builds package is labeled with the date of its upstream code instead, such as **Development build (Oct 28)**, while a version with neither an upstream version nor a date, such as a package named **MCLv8**, shows its exact version. When versions would read the same, each label adds its MacLauncher Builds package revision, such as **v2.4.2 · MCLv8** and **v2.4.2 · MCLv7**. A package listed beside the publisher's own file of that version also names **MacLauncher Builds**.
- A source without listed versions shows **Load versions**, an ordinary button, which reads **Loading versions…** during the request. After a failed request, the button stays available for another attempt, and a source with nothing to download reports **No downloadable versions found at this source.**
- A failed refresh is one line under its source, in the type of the source's other notes: **Last refresh failed on <date and time>: <reason>**, or **Refresh failed: <reason>** when the time of the failure is not known, such as **Refresh failed: steamdb.info answered 403.** Versions read before the failure stay listed.
- Once versions are listed, an icon-only refresh button fetches them again; it spins and is disabled during the request and confirms the update afterwards. Source links stay visible, while counts, the time of the last check, setup guidance and an explanation of each button that adds a version are behind the **?** beside Versions, the panel's only help button. An installed row's platform, details and location appear in its name's tooltip, and each button that adds a version, such as **Register custom…**, has its explanation as its tooltip. A library installed with a version, such as a Ren'Py SDK's Live2D, has a line of its own under the row, such as **Live2D: Cubism 5-r.5**, or the reason a library that is present cannot be used, with the full explanation as the line's tooltip. A row's actions that do not apply to its current state are not shown: a Ren'Py SDK offers **Install Live2D** and **Import Live2D ZIP…** only while it has no working Live2D library, and **Remove Live2D** only for a library MacLauncher installed. A list of registered applications, such as CrossOver's, has its own registration button, **Add CrossOver…**, and no **Register custom…**. Its **Applications** header is as tall as a **Versions** header, with a small refresh button at its end that looks for installed applications again.
- Ordinary release catalogs load a limited history. GitHub Actions histories can span many pages, so a refresh scans a limited number of them for the newest successful build and adds an **All versions** button for the full history. Its tooltip reads **All versions** (**Refreshing all versions** while running), or **Reload all <source> versions** for a named download source.
- A version that cannot be installed shows the reason supplied for it.
- A version menu installs from its source's catalog, so it lists only the versions that catalog lists. A listed version that is already on this Mac reads **Installed**. An installed version that the catalog does not list, because the catalog stopped listing it, was never loaded or belongs to another source, is listed only under Installed, so MacLauncher Builds never offers or preselects an Upstream build, and a source whose catalog is not loaded has no version menu. A registered folder is never listed in a version menu.
- An installed version reads **Installed** in the version menu, and no Install button is shown while it is selected.
- A version whose installation is damaged or incomplete reads **Needs repair** in the version menu, and its Install button reads **Reinstall**, which installs the version again. As in any installation of a damaged version, the first step of its download task removes the damaged copy.
- An installed version that this MacLauncher cannot use reads **Incompatible**. When the catalog lists a different package for that version, Install reads **Reinstall** and replaces the installed copy; when it lists the same package, the version is not offered and the menu selects a usable version, or **Choose version** when none is listed.
- The menu never preselects a version whose installed copy needs repair or is incompatible.
- A listed version that is not installed and whose own requirement keeps it from installing on this Mac, such as a newer macOS or a package this launcher cannot use, reads **Unavailable** and is never preselected. Choosing it shows the reason beside the disabled Install button.
- When one reason keeps every listed version of a source from installing and none is installed, such as Highball Wine's builds running through the Highball application while it is not installed, the source shows that reason once, without the version, as in "Highball Wine runs through Highball, which is not installed.", beside its links and reload button, with no version menu and no Install button. Once the reason no longer applies, the menu returns.

Every version on this Mac is listed under **Installed**, whether it was downloaded, imported, registered or included: the list has that title in every runtime. An Included version carries an **Included** badge. Included versions ship with the app or come with another runtime and cannot be changed, so they have no Install, Repair or Remove, although their versions and variants stay selectable and some can be made the default, as described below. Download and copy paths show no source-build setup links. Each installed version, on the other hand, has install and uninstall actions.

The version rows, the Installed rows and the component rows sit 12 px in from their header's left edge, and their actions end at the header's right edge, under its **Default** menu and refresh button. An Installed row centres its name, details and actions vertically, so a one-line row's text lines up with its buttons. The **Default** menu in the Installed header, beside the sort menu, chooses the default version. The closed menu is as wide as its chosen entry, up to the header's width, and the open menu lists every entry in full. Its first choice, **Automatic**, is named with the version it currently resolves to while no default is saved, such as **Automatic (WineCX 4.8.1)**; the other choices are the usable installed versions, newest first, with each variant and processor build a choice of its own, including the version Automatic currently resolves to. Choosing a version saves it as the default, and choosing Automatic clears the saved default. An automatic default is MacLauncher's own choice and can change whenever versions are installed or removed or MacLauncher's rules for choosing change; a saved default changes only when another default is chosen. The rows show the difference: a saved default's row has a **Default** badge, and the automatic default's row has an **Automatic default** badge, whose tooltip explains that MacLauncher can choose another version. Every usable installed row without a **Default** badge, the automatic default's row included, has a **Make default** button before its other row actions, which saves that row's version, variant and processor build like the menu; on the automatic default's row it keeps that version as the default from then on. Rows that are not ready have none. An Included copy that a Wine brings under one of its declared components, such as the DXVK, DXMT, MoltenVK or GStreamer copies of Sikarugir, WineCX and MetalSharp Wine, is also a choice in the menu and offers **Make default**: choosing it saves it as the section's default, in place of a downloaded version, and Play then prefers it among the copies of that component. CrossOver's own copies, Wine vkd3d and copies of no declared component have none. A saved default that is not installed stays selected, marked **not installed**. When a default is not installed, a note under the header states that MacLauncher asks before downloading it when a game needs it; in an empty list the note takes the place of the empty-list line. A list of registered applications, which MacLauncher never downloads, has no such note. Detail lines under an installed row, such as **Requires macOS 26.0 or later**, end without a period, and a macOS requirement leaves out a patch number of 0, so 26.0.0 reads 26.0. An **Includes** line wraps only between its translators, so each translator and its version stay together on one line. A runtime without defaults has no Default menu, and the neural model table keeps a default for each operation instead, as described under [Effects](#effects); a list row of such a runtime offers **Make default for <operation>** for each operation it serves that it is not yet the default for. The video player's plugin cards use the same Default menu in the header of each plugin's installed versions, and the same **Make default** button on each installed version that is not the default. A plugin card's **Source** link is not repeated in its Versions rows, and while a plugin has one installed copy, the card's **Remove** is that copy's only remove control. A version installed inside the MacLauncher data folder shows its size on disk under its name, measured while its panel is shown. Default and latest-version summaries leave out values that the selector or a Default badge already shows.

A sort menu in the Installed header orders the local list. **Newest first** and **Oldest first** compare the version that each row's label leads with, leaving out build qualifiers such as async: the component version for graphics translators, and the release version for other runtimes. Rows with equal versions are ordered by the version of the CrossOver application or Sikarugir Template that supplies them, and then by label. Graphics translator rows whose component version is not known, such as a registered folder without version metadata, come after all versioned rows in either order, sorted by label and then by location. **Path** orders rows by location, and **Default first**, offered where a runtime has a default version, places that version first.

Official GameMaker offers **Import runtime directory** and an optional, independent Igor installation; installing the runtime also installs the Igor tool it needs.

Info callouts describe the selected runtime's dependencies, such as Rosetta for compatible Intel Java builds, or the two MKXP-Z download sources. For ordinary Play, the MKXP-Z and native NScripter packages need no Homebrew or `gh` setup.

The download manager menu, the down arrow at the end of the runtime search field, shows active downloads with progress bars and cancel actions and closes on an outside click or Escape.

#### Ways to add a version

Besides a source's version menu, every way to add a version is a button in one row at the end of the Versions card, after the sources: finding copies already on the Mac, such as **Find in Steam or CrossOver**, downloads through another tool, such as **Download with Steam…**, imports and registrations. An import, such as **Import DLL…** or **Import runtime…**, copies the chosen files into MacLauncher's data folder, so the copy keeps working when the original is updated, moved or deleted. A registration, such as **Register custom…** or **Use DLL in place…**, lists the chosen files where they are without copying them, so it follows the original and has to be chosen again when the original moves. Each button shows its explanation as a tooltip, and the Versions help lists them all.

#### Local applications and custom runtimes

Besides downloads, a runtime can come from an application already on the Mac or from custom files. Local applications, such as CrossOver, are listed under **Installed** with their versions and paths. **Add application** opens the native application picker, and **Find installed applications** looks for them on the Mac again without downloading anything. Each copy is a separate choice, even when two copies have the same version, and **Remove** unregisters a copy but keeps its files. Defaults and per-game version choices use the same controls as for downloaded runtimes.

For custom files, **Register custom…** opens a native file and folder picker for the current list of compatible runtimes. The custom executables, applications and complete runtime folders chosen there join its installed choices, and download sources use the same registration control. A runtime that runs only from installations that MacLauncher downloads itself, such as WineCX, has no **Register custom…** control. **Remove registration** leaves the selected files in place. [Custom runtime layouts](../runtimes/CUSTOM_RUNTIME_LAYOUTS.md) describes the files each runtime needs.

#### Downloaded files

**Downloaded files**, the last subtab of **Tools**, lists every installed downloaded file that has no runtime manager of its own, largest first. Examples are shared assets, microG, shared libraries and caches. Every runtime manager, by contrast, has its own entry in Runtimes, including small packages that other runtimes load. Nothing in the library, the inspector or Play links to this tab.

The tab's header holds the title with a **?** that explains the tab, **Add from file…**, **Delete unused** and an icon-only reload button. **Add from file…** opens the native file chooser, reads **Adding…** while it runs and adds the file to the download it matches. **Delete unused** is disabled while every file is in use.

When the tab opens, it shows the list it last read, which is kept in the launcher's page storage, while a backend worker reads the files again. The reload button spins during that read and the rows follow its result. Until it returns, **Delete** and **Delete unused** stay disabled, because a file's users can change in the meantime. If no list was kept, the tab reads **Reading downloaded files…** until the first read returns. Each file is a row with:

- its name and version, whose tooltip holds the content digest, a **?** with its description and a CPU badge using the labels described in [Processor builds](../runtimes/README.md#processor-builds)
- the size on disk and the source (**Downloaded from <host>**, **Added manually** or **Created by MacLauncher**)
- **Used by …** with runtime names as **Runtimes** shows them, or **Not used by an installed runtime**
- for a file that installed runtimes still require, the reason it stays
- on the first row of a download whose versions come from a catalog, an icon-only **Refresh** button that reads the catalog and reports the newest release in the status line
- an icon-only **Show in Finder** button and an icon-only **Delete** button; Delete is disabled, with the reason as its tooltip, for a file that is still required

With nothing installed, the tab reads **No downloaded files.** Delete asks for confirmation in a native dialog that names the file's users, notes a running game and states that MacLauncher asks before downloading the file again; for a cache, the dialog states instead that MacLauncher fills it again. **Delete unused** asks once and lists every file it deletes. After either action, the list is read again and a status line confirms the result, with **Deleted** followed by the selected item’s name. A rejected file or failed removal appears as an inline error with its reason. All controls are native buttons in reading order, reachable with Tab.

#### Effects

The Effects entry is where the components behind the inspector's graphics menus are downloaded: upscaling and frame-generation components, neural models, shader collections and the adapters that pass a game's scene data to them. Its subtabs are **Upscaling and frame generation**, **Neural models**, **Shaders** and **FidelityFX API adapter**. The shader library and the saved presets, being settings, are in [Settings → Graphics](#graphics-settings) instead.

- **Upscaling and frame generation** lists its components, each with its availability in plain text. The list's heading has its one help button, which explains each component by name, and each component's name shows its explanation as a tooltip. Lossless Scaling shows two lines with separate availability, LS1 spatial upscaling and LSFG frame generation, which are derived from the imported model files. AMD FSR 4.1 likewise shows FSR 4.1.2 Lite and FSR 4.1.2 Lite Lossy lines with the installation state of their model data. A component whose files MacLauncher stores is a row that opens in place: the whole row is a button with a chevron, and clicking it shows the component's Versions and Installed cards beneath it, indented under its name; clicking it again closes them. Opening Runtimes at a component, such as from a game's graphics menu, opens its row. A row that is closed keeps its download progress and cancel button visible. Lossless Scaling's Versions card lists every way to get its models as one row of buttons, **Find in Steam or CrossOver**, **Download with Steam…**, **Download with SteamCMD…** where SteamCMD can run, **Import DLL…** and **Use DLL in place…**, and each imported Lossless Scaling file under Installed names the families it provides. AMD FSR 4.1's row opens the FSR 4.1.2 model data used by the 4.1.2 Lite and Lite Lossy profiles, and Apex Neural Rendering's row opens its prepared models; both download after consent or import a local copy. **Install** for FSR 4.1.2 prepares the data for both profiles. Apex Neural Rendering's status reads **Models required** until its models are prepared, then **Models installed**. The **Get / manage models…** buttons in an FSR 4 or ANR row open the same rows.
- **Neural models** lists the installed and downloadable models in a table with Model, Input → output, Status, Default for and Actions columns. A model's purpose is its name's tooltip, the **Operation** row is laid out like the **Version** row below it, with a muted label and a small menu as wide as its choices, cells are 8 px apart and centred vertically in their row, the **Default for** column names each operation the model serves, followed by a **Default** badge when the model is that operation's default and otherwise by a **Make default** button, which a model that is not ready does not offer, the trash buttons use the muted icon colour of other installed rows, and the header row stays at the top edge of the pane while the table scrolls, with no gap above it for rows to show through.
- **Shaders** selects a downloadable shader collection under **Collection**, with its own download, version and removal controls. Installed collections add their shaders to the shader library in Settings → Graphics.
- **FidelityFX API adapter** holds the versions of the [adapter](../runtimes/CROSSOVER.md#fidelityfx-api-adapter) that passes a Windows game's FidelityFX upscaling inputs to the selected temporal upscaler.

### External window

The External window covers games that stores have installed and downloads from stores. It opens as a separate window with separate **Installed** and **Downloaded** tables, plus Steam, Epic, GOG, itch.io and Android tabs for accounts, versions and downloads. Until an account is connected, the Steam, Epic, GOG and itch.io tabs open with a sign-in introduction headed by the store's logo. Downloaded versions are kept independent of store installations. [External libraries](../library/EXTERNAL.md) describes selection, refresh, Finder shortcuts and importing.

### Credits window

The Credits window acknowledges the projects that MacLauncher uses. It opens in a separate, nonmodal macOS window; reopening it focuses the same window, and the native close controls or Cmd-W close it.

The window combines the acknowledgments of every module manifest with the shared launcher, tool and library metadata, removes duplicate URLs and sorts the entries by project name. The acknowledgment table comes first, followed by **Game port resources** with a link to the Awesome Decomp Games list. Each project has its own link, described by its role as a runtime, tool or format reference. Entries with different sources stay separate, such as **MoltenVK, Sikarugir build** and **MoltenVK**, and OpenBGI and FelineSystem2 are labeled **format reference**. Project names are in regular weight on compact rows, and a licence or role in parentheses after a name, such as **(MIT)** or **(format reference)**, is shown in a smaller muted style. The Project and Link columns share the width equally. The **Link** column shows each address without its scheme in the body font, such as **github.com/KhronosGroup/MoltenVK**, with the full URL in its tooltip. Long titles wrap, and links open through `openExternal`. [Attributions](../ATTRIBUTIONS.md) describes the roles and license notices.

### Save editor window

The save editor works with a game's save files and recovery snapshots. When the module supports a save location, it opens from the inspector and from the library row as a dedicated macOS window with native window controls, and opening it again focuses the existing editor for that game. Game types with save editing call it **Save editor**, and the others still get the metadata-only and recovery tools.

- The folder icon reveals the active save folder. Game types with several detected locations show a folder selector; Ren'Py lists the configured primary folder, `~/Library/RenPy/<name>`, and its `saves` mirror inside the game, even before either exists.
- Save files are listed with their size and timestamp. Importing a save folder replaces the current saves, folder export copies the selected saves to a destination, and file import accepts individual files.
- MV and MZ saves get structured editing with labels defined by the game, while JSON stays available for advanced edits. The JSON editor has Format, Open in external editor, Reload from external editor, and Save, which writes backup files.
- Save files and recovery snapshots are tabs in the same window, identified by their tab names. Snapshot instructions open from the round help button beside **Create snapshot**.

### Live-variable editor

The live-variable editor changes the variables of a running game, in a dedicated macOS window that modules with live-variable editing open. Editing is possible while the game is paused, and closing the window resumes the game. The scope tabs respond to the arrow keys, Home and End, scroll horizontally and keep keyboard focus while an edit is applied.

### Cheats

The Cheats modal adjusts the cheat values that a module defines for its games, and it is available only when the module declares `supports.cheats`. Its fields, numbers and toggles, come from the module's cheat schema, alongside an enable toggle and a reset to defaults. Changes save automatically and apply at once if the game is running. When the module exposes the setting, a per-game option hides the in-game Tools gear, and modules that define cheat patches add cheat add-on actions. The gear sits in the top-right corner of the game window, appears on mouse movement and fades when the mouse is idle. It opens the Tools panel along the window's right edge at full height, with the panel's close button in the gear's place; Escape, that button or a click outside closes it, and a click outside does not reach the game. Cmd-Shift-T or Ctrl-Shift-T and the **Tools** menu items open and close the panel with or without the gear. [Cheats](../tools/CHEATS.md#in-game-tools-overlay) describes the panel.

The Tools gear choice is saved and shown at once. If the Tools overlay is patched into the game's files, the patch is then updated for the new choice. Should that update fail, the modal shows the error, and the game's setting and the modal's checkbox return to the last choice whose patch succeeded.

## Error handling

Each part of the launcher reports its own errors:

- Modals and the inspector show errors inline, and a failed module action shows a badge in the inspector.
- Runtime manager errors appear in an inline banner.
- A native game failure received after Play returns appears in the launcher's error banner with the game and its exit reason. When a game stopped because its files became unavailable, such as on a removed drive, the banner gives that reason instead of an exit code and offers no runtime recovery. Normal exits and Stop show nothing.
- Save and cheat operations show error text in their modals.
- Displayed errors drop repeated `Error:` and Electron IPC prefixes and keep the reason, paths and diagnostic details. Stored errors and backend logs keep the original message.
