# Tools

Scripts for working on the game. None of them end up in the app.

| Script | What it does |
|---|---|
| `tools/add_flavor.py` | Makes a new flavor's art from a card back and a background |
| `tools/convert.py` | Gets the original app's art and fonts out of its IPA |
| `tools/make_backgrounds.py` | Rebuilds the high-resolution Lo-Fi and Mundane backgrounds |
| `tools/uncommented.py` | Lists the functions that have no comment, in the whole repo or only in the files you name. Run it after adding code, or on a pull request |
| `tools/upscale.py` | Makes the high-resolution art (the README has the commands) |
| `tools/claude/settings_screenshot.py` | Retakes the README's Settings screenshot. Run it after changing how Settings looks |
| `tools/claude/hint_check.js` | Follows hints on many deals and checks a year of daily deals. Run it after changing hints or the solver |
| `tools/claude/comments_only.py` | Checks that a branch only changed comments and no code |

Each script explains its options at the top.
