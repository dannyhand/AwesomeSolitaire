<p align="center">
  <img src="android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" width="128" height="128" alt="Awesome Solitaire App Icon">
</p>

<h1 align="center">Awesome Solitaire</h1>
<p align="center">(Web and Android Rebuild)</p>

A personal rebuild of **Awesome Solitaire** by Wolter Group (iPhone/iPod touch, 2010), made from the art inside my own backed-up IPA (`net.woltergroup.tgd.DiscoSolitaire` v1.1). The original game code was compiled for iOS and can't run on Android, so the Klondike game is rewritten in HTML/JS around the original art and wrapped in a small native Android WebView app.

> Original art © Wolter Group New York, Inc.
>
> Card sound: ["card-slide" by bapttx](https://freesound.org/s/843344/) (Freesound), CC0 1.0. It's used for every card and menu sound (`www/sound-data.js`).

<p align="center">
  <img src="docs/screenshot-menu.jpg" alt="Main menu" width="30%">
  <img src="docs/screenshot-game.jpg" alt="A game of Draw 3 in progress" width="30%">
  <img src="docs/screenshot-settings.jpg" alt="Settings" width="30%">
</p>

## Download
- Android: Get the latest .apk from [Releases](https://github.com/dannyhand/AwesomeSolitaire/releases)
- Optional for Android: [Add Awesome Solitaire to Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22us.dannyhand.awesomesolitaire%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fdannyhand%2FAwesomeSolitaire%22%2C%22author%22%3A%22dannyhand%22%2C%22name%22%3A%22Awesome%20Solitaire%22%7D)
- Browser version: Get the latest -web.zip from [Releases](https://github.com/dannyhand/AwesomeSolitaire/releases)

## Layout

| Path | What |
|---|---|
| `www/` | The game: `index.html`, `style.css`, `game.js`, `help.js` (original help text), `hdlist.js` (list of high-res files) |
| `www/img/` | Original assets decoded from the IPA (iOS "crushed" PNGs and PVRTC textures converted to normal PNG/JPG) |
| `www/img/hd/` | AI-upscaled versions (Real-ESRGAN) for 1440p screens. Toggle: Settings → High-resolution art |
| `android/` | Android Studio / Gradle project. `www/` is copied into the APK's assets at build time |
| `apple/` | Xcode project for the iPhone and Mac apps, using the same bundled `www/` game |
| `tools/convert.py` | Decodes an IPA's `.app` folder (CgBI PNGs, PVRTC `.pvr`, binary plists) |
| `tools/add_flavor.py` | Makes a new flavor (card sheet, Settings button, background) from a card-back picture and a background picture |
| `tools/upscale.py` | Alpha-aware, colour-preserving Real-ESRGAN upscaler used to make `img/hd/` |

## Features

- Klondike with Draw 1 / Draw 3, tap-to-move and drag-and-drop, unlimited undo, auto-finish
- Flavors: Awesome, Mundane, Lo-Fi, plus Aurora and Depths (made from my own pictures with `tools/add_flavor.py`; they share Awesome's card sheet and only store their card-back picture)
- Parallax star layers that drift and speed up or slow down as you tilt the phone (Settings → Stars in game turns them off in the game; the animation and the motion sensor then pause there to save battery)
- Custom Card Back and Custom Background: pick any picture on the phone and crop it in the app. The card back keeps the flavor's cream border; the pictures are stored on the device (not in backups)
- Card flip animations and a mystery surprise win animation 
- Dollar score with ×2 "Hot Streak!" multiplier (the point values are my guess, not the original's)
- Per-mode stats: win rate, streaks, fastest win, fewest moves, best score
- Saves your game if Android closes the app; the back button returns to the menu
- Winnable, Baby Mode and Daily deals are proven winnable before they're dealt. Hints follow a winning line when one is known, and otherwise suggest the next useful move
- Settings → Winning-path hints only turns off those unverified suggestions. If no winning path is found from the current position, the game says so; that doesn't mean the position is unwinnable. Off by default
- Hints can suggest moving a card from a foundation back to the tableau when that move has a verified winning continuation
- With **Winnable deals only** and **Winning-path hints only** enabled before a new deal, the game saves a winning route. Following the hints keeps you on a verified path, including after reopening the saved game. If you deviate, the game searches from the new position; **Deal → Return to verified position** restores the last saved checkpoint and rolls back progress since then.
- If a verified deal search is exhausted, the game can use a preverified recovery deal. Daily Deal recovery is deterministic; persistent Daily Deal solver errors are reported instead of substituting a different layout.
- Settings separates gameplay and app options. See **Help → Hints** for details on each hint option.

## Android versions

The app installs on Android 5.0 (Lollipop) and newer. It's built for Android 15.

The game runs inside the phone's built-in web viewer (Android System WebView), so in practice that needs to be reasonably up to date: roughly version 87 from late 2020 or newer. On any phone that gets Play Store updates, it updates itself, so in practice anything Android 7 or newer is fine. A very old Android 5 or 6 phone with an outdated WebView would install the app, but the game might not run right.

## Running

**In a browser:** open `www/index.html` (or serve the folder). Use a phone-sized window.

**iPhone and Mac:** Open `apple/AwesomeSolitaire.xcodeproj` in Xcode. Select **Awesome Solitaire** for iOS 17 or later, or **Awesome Solitaire Mac** for macOS 13 or later. The Mac app has a resizable window and **Settings…** in its app menu (Command-comma). The apps bundle `www/` and run offline.

For a physical iPhone, select your signing team and a unique bundle identifier in Xcode, connect and unlock the device, and enable Developer Mode if prompted. No App Store submission is required. The iPhone and Mac use separate local storage; use **Stats → Back Up** and **Restore** to transfer saved games and settings. Custom art is not included in backups. Deleting the app or its local web data may remove saved games. The iPhone share sheet may be canceled after the game reports its backup downloaded. Device motion, haptics, audio and file pickers should be tested on a physical iPhone.

```sh
xcodebuild -project apple/AwesomeSolitaire.xcodeproj -scheme "Awesome Solitaire" -configuration Debug -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO build
xcodebuild -project apple/AwesomeSolitaire.xcodeproj -scheme "Awesome Solitaire Mac" -configuration Debug -destination 'platform=macOS' build
```

**Android build:**

```sh
cd android
echo "sdk.dir=/path/to/Android/sdk" > local.properties
./gradlew assembleRelease          # -> app/build/outputs/apk/release/app-release.apk
```

Signing: create `android/keystore.properties` (git-ignored) next to your `.jks`:

```properties
storeFile=awesome-solitaire.jks
storePassword=...
keyAlias=solitaire
keyPassword=...
```

or set `SIGNING_STORE_FILE`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD`. Without either, release builds use the debug key, and those can't install over a release-signed copy.

## Releases (GitHub Actions)

Push a tag to build a signed APK and a `-web.zip` of `www/` (for hosting the browser version) and attach both to a GitHub Release:

```sh
git tag v1.3 && git push origin v1.3
```

`.github/workflows/release.yml` signs with these repo secrets: `KEYSTORE_BASE64` (the `.jks`, base64-encoded), `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`. The versionName comes from the tag, and the versionCode counts up automatically. You can also run the workflow manually from the Actions tab to get both as an artifact without making a release.

## Tests

Needs Python with Playwright and Chrome (`pip install playwright`).

```sh
node --test tests/*.test.js                    # solver, hints, deals, Settings options, and what the Mac app relies on
python tests/flows.py                          # scripted checks: screens, dialogs, deals, hints, auto-finish, wins, stats, saves, rotation
python tests/fuzz.py 500 1 portrait 1 0        # random taps/drags/draws/undos/reloads vs an independent rules model
python tests/fuzz.py 500 2 landscape 3 1       # args: actions seed portrait|landscape draw(1|3) deck-on-left(0|1)
```

The game exposes a test hook (`window.__T`) only when opened with `#test` in the URL.

## Regenerating high-res art

```sh
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
pip install spandrel pillow numpy
# models: RealESRGAN_x4plus_anime_6B.pth (flat art) and RealESRGAN_x4plus.pth (photos) from xinntao/Real-ESRGAN releases
python tools/upscale.py anime6b.pth 2.5  www/img/hd www/img/cards-*.png
python tools/upscale.py x4plus.pth  2.25 www/img/hd www/img/bg-*.jpg www/img/menu-bg*.jpg
```

The star parallax layers are resized with plain Lanczos instead, because the AI erases faint stars. Then regenerate `www/hdlist.js`.
