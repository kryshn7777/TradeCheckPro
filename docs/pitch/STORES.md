# Pitch in the shops

Two packages come out of the same game as the website's. What only you can do stands under "You". Looked up on 2027-01-01; the shops change their rules, so read their own pages again first.

## Before both

- **The name.** "Pitch" is a common word. Search Steam, the Meta store and a trademark register for it before you pay for anything.
- **AI.** Six short voices were made with a speech model, and the code and parts of the design with AI tools. Both shops ask about this in their forms; say it as it is.
  (Steam's page about it could not be read from here: look at the "Content Survey" in Steamworks.)
- **The full game.** A demo on Steam hangs on a page of the full game, and the last card sends people there. So that page comes first.
- Everything that is yours to fill in stands in `tools/pitch/app/app.json`. Each run of the tool says what is still empty.

## Steam (Windows)

```
node tools/pitch/pack.mjs steam
```

makes `dist-pitch/Pitch-win32-x64/` (about 465 MB, start `Pitch.exe`), a zip of it to try on any Windows PC, and `dist-pitch/steam-upload/app_build.vdf` for Steam's upload tool.

It is the website's screen version in a window of its own, with no internet needed. F11 or Alt+Enter: window or whole screen. Start options: `--window`, `--safe` (if a graphics card shows nothing).
VR is left out of it: the headset version goes to Meta.

**You**

1. Open a Steamworks account and pay the app fee for the full game: 100 USD, and you get it back once the game has earned 1,000 USD ([fee](https://partner.steamgames.com/doc/gettingstarted/appfee)).
2. Make the full game's page and hand it in. Steam's review of a page usually takes 3 to 5 working days; hand it in at least 7 days before you want it public
   ([releasing](https://partner.steamgames.com/doc/store/releasing)). News sites reported in November 2026 that reviews of builds took up to 12 working days, so leave time.
3. Add the demo to it. It gets an app ID of its own, its own depot and its own checklist ([demos](https://partner.steamgames.com/doc/store/application/demos)).
4. Put `appId`, `depotId` and `shop` (the address of the **full game's** page) into `app.json` and run the tool again: now the last card has its wishlist button.
5. Upload with SteamPipe: `steamcmd +login YOU +run_app_build ...\app_build.vdf +quit`.
6. When the demo is out, publish the full game's page once more, or its "Download Demo" button does not show.

The full game's page has to be public for at least two weeks before the **full game** is released.

Windows warns about programs it does not know ("SmartScreen") when you start the zip by hand. Players who get it through Steam do not see that.

## Meta (Quest)

```
node tools/pitch/pack.mjs meta
```

makes `dist-pitch/meta/web/` (125 MB, the folder for a web host) and `dist-pitch/meta/twa/twa-manifest.json` (the settings for Meta's own packaging tool).

Meta takes web games that run in VR. What is handed in is only a small shell that opens your web address, so a mistake in the game is mended by changing the website. The app goes straight into
the headset, with a loading sign that is there at once (`src/vr/first.js`), and the whole game is kept on the headset for when there is no internet.

**You**

1. Get a domain and a host for it. The file `/.well-known/assetlinks.json` has to lie at the very top of the address, or the app does not start
   ([packaging](https://developers.meta.com/horizon/documentation/web/pwa-packaging/)). `kryshn7777.github.io/TradeCheckPro/` cannot do that. Cloudflare Pages does, and its free plan suits a folder like this one.
2. Open a developer organisation at Meta, sign their agreement, and make the app in the dashboard: that gives the app ID.
3. Choose the package name once and for all, for instance `com.yourstudio.pitch`, and make the signing key, on your own computer. **Keep the key in two safe places**: without it there are no updates.
4. Put `host`, `path`, `packageId`, `appId`, `fingerprint` (of the key, SHA-256) and `shop` into `app.json`, run the tool again, and put `dist-pitch/meta/web/` on the host, all of it at once.
5. In `dist-pitch/meta/twa/`: `npx @meta-quest/bubblewrap-cli update`, then `build`. How to make the key, try it on a headset and upload it: `docs/abyssal-tether-3d/store/BUBBLEWRAP.md`, step by step
   (it was written for The Lantern; the names differ, the steps do not).
6. They want a privacy page. The game sends nothing anywhere and keeps its settings on the device; `docs/abyssal-tether-3d/store/PRIVACY_POLICY.md` can be adapted.

No clear rule about demos was found at Meta. Ask them before handing it in, or call it a free first chapter.

## What has been tried, and what has not

| | |
| --- | --- |
| Tried here | the same app built for Linux: it starts, plays, has sound, catches the mouse, keeps settings, quits |
| Tried here | the Meta folder in a simulated headset: the sign at once, the game in the same session, every room without internet; Meta's own tool finds no fault in the settings |
| **Not tried** | `Pitch.exe` on a real Windows PC: it was built here, but nothing here can start it |
| **Not tried** | the app on a real Quest: that needs your address and your key. Above all: does it hold 72 pictures a second, and does the sign come within Meta's four seconds |

## Pictures the shops want

Steam and Meta each want a set of pictures (capsules, a header, a cover, at least five shots) and a trailer. There is only an icon so far (`tools/pitch/app/icon/`, made from the game by `make.py`).
