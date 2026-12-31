# Getting LOOB online and onto the Meta Horizon Store

## 1. Put the game online
Any host that runs Node 18+ (or the Dockerfile) and gives an https address works. `render.yaml` sets it up on Render:
sign in with GitHub, choose New > Blueprint, pick this repository, and fill in these values:

- `OWNER_KEY`: the main owner's secret code, 4 to 24 capital letters or numbers. Same tools as `MOD_KEY`, a [MAIN OWNER] tag, and it can also mute, kick, ban and remove other owners. Nobody can act on the main owner. Never put it in this repository.
- `CO_KEY`: a secret code for co-owners. Same tools as an owner and a [CO-OWNER] tag, but they cannot act on the owners. Never put it in this repository.
- `MOD_KEY`: your secret mod code, 4 to 24 capital letters or numbers. Longer is much harder to guess. Never put it in this repository.
- `ADMIN_KEY`: optional, a second secret code for people you trust. It goes in the same code box and gives an [ADMIN] tag, the Admin menu tab and the mod tools. Admins cannot act on the owner, lock rooms, give coins or pick mods. Never put it in this repository.
- `MOD_NAME`: the owner's name in the game.
- `CONTACT_EMAIL`: a public email for the game, shown on the privacy page at `/privacy`.

Run one copy only, because rooms live in that copy's memory. Free hosting may sleep when nobody is playing, so the first visit can be slow.
`https://YOUR-ADDRESS/status` shows how many players are connected right now.

## 2. Mod room
In the lobby, open the computer, pick MOD, and enter the code. The gold door by the shop opens.
Inside: player list, go to room, mute, kick, 24 hour ban, reports, announcements and round controls.
Whoever used the code can press MAKE MOD next to a player, and REMOVE MOD later. Picked mods can mute and kick, but have no ban hammer. Admins ban for 1 hour. Owners and co-owners choose the ban time: 10 minutes, 1 hour, 1 day, 1 week or 30 days. Mods cannot pick others or act on the owner. They stay mods, also after a restart, until the owner removes them (Owner menu, Remove mod). Their pass is signed with `MOD_KEY` plus Render's own service id, or `MOD_SECRET` (12 or more characters) on another host; without either, mods last until the server restarts.
The owner also gets an Owner tab in the spawn menu (Q, the wrist menu, or the OWNER button on a phone). On a phone, enter the mod code under Menu, World: bring, freeze, gravity, sky, lock the room, coins, fly, speed and invisible. Room rules reset when the owner leaves.
Five wrong codes in a row mean a 30 second wait, so a longer code is safer.
The mod tools are on the CONTROLS panel. On a keyboard: B ban hammer, J kick hammer, K kick gun. For the hammers, hold the trigger and swing. Kicked players can come back, banned players cannot for the time that was picked. UNDO LAST BAN lets the last person back in.
Bans need `IP_HEADER` to name the header your host sets with the visitor's address. Check a ban on the live site before relying on it. Restarting the server clears bans and the report list.

Build mode: on a computer the owner presses P to place and move pieces while people play. Everybody sees it at once, in every room. The server forgets when it restarts, and the owner's browser puts the pieces back. To make a build permanent, use Build, Save to a file, and put that file in this repository as `world.json`.

## 3. Build the app
The package name is `com.loobvr.app` and cannot change after release. `assetlinks.json` holds the signing key's fingerprint, which is meant to be public. The key and its password are not in this repository; keep them safe, because every update needs them.
The app enters VR by itself when it opens. Store uploads need target API level 34 and a v2 signature.
Microphone: `enableMicrophone` alone is not enough. The app also needs the `com.meta.androidbrowserhelper:horizonpermissions` library, its `PermissionRequestExtraCommandHandler` registered in `DelegationService`, and that service switched on (`enableNotification` true in `build.gradle`). Without them the headset never asks.
Build with Meta Quest Bubblewrap in immersive mode, using `https://YOUR-ADDRESS/manifest.webmanifest`. The APK is tied to that address.

## 4. Test on a headset
Turn on developer mode, then:

    adb install LOOB.apk

Check frame rate, comfort, menus, voice, and a full round with a second headset.

## 5. Submit
App Lab was folded into the main store. Someone 18 or older creates the developer account and app at https://developers.meta.com/horizon/.
Upload to the ALPHA channel first, then fill in the store page, content rating, Data Use Checkup and privacy policy.

## Before review
- Gore: answer the rating questions honestly. Expect a mature rating.
- The privacy policy is `privacy.html`. Update it whenever the game uses new data. Someone has to handle reports and deletion requests.
- Player names have no bad-word filter yet.
- Voice connects players directly. Some networks block that; a TURN server in `iceServers` in index.html fixes it.
- Do not use Gilla VR or Gorilla Tag names, logos or art in the listing.
- Coins and quests are saved in the player's browser, so they can be edited.

## The lobby TV
Mods, admins and owners can put one of their recorded videos on the TV by the shop, at most 40 MB. Everybody online sees it. STOP takes it off, and owners can press STAFF ONLY to let everyone use it. Kicking, banning or muting somebody also stops their video. Each showing downloads the video once per player, which counts towards the host's monthly bandwidth.

`trailer.mp4` plays on the lobby TV when nobody is showing a video. Replace the file to change it, and keep it under about 6 MB because every visitor downloads it.

## Anti-cheat
The server watches for moving too fast in rounds, being outside the map, arms that are too long, impossible scores, flooding, winning a round at once, and one device joining many times. Four strikes in a minute mean a kick, and a second kick within half an hour is a 10 minute ban. Owners and admins are exempt, staff get an alert, and owners can turn it off in the Owner menu until the next restart. Coins and items are kept in the player's own browser with a check mark against editing. That stops easy cheats, not somebody who changes the game's code: real protection for coins would need accounts and a database.

## Body tracking

The game asks for the optional WebXR feature `body-tracking` when VR starts. The headset may ask the player to allow it. If they say no, or the headset does not have it, the game guesses from head and hands. If the store form asks which data the app uses, body movement is one of them. `privacy.html` describes it.
