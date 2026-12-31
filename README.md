# LOOB

A VR ape game that runs in the browser: an online lobby, base runs with sound-hunting monsters, flooded halls, voice chat and a mod room.

    npm ci
    npm start

Then open http://localhost:8080. See [STORE.md](STORE.md) for hosting, the mod room and the Meta store.

## Credits

The player model is based on [Chaotic Chimps Player Model](https://sketchfab.com/3d-models/chaotic-chimps-player-model-1b044630a228441b9f340321b18dc514) by [FlexoFrogVR](https://sketchfab.com/FlexoFrogVR), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It was split into parts and recoloured, and the monsters are the same model with new faces drawn for the game. Keep this credit wherever the model is used.

Sounds, in `sounds.mp3`, trimmed, levelled and mixed for the game:

- "[Oculus Audio Pack 01](https://developers.meta.com/vr/downloads/package/oculus-audio-pack-1/)" by Oculus VR, LLC, licensed under CC BY 4.0. Files renamed to the UCS naming convention; OGG previews transcoded from the original WAVs. Keep this credit.
- Guns: [Free Firearm Sound Library](https://github.com/buddingmonkey/FreeFirearmsSFXLibrary), CC0.
- Explosions: Kenney Sci-fi Sounds, CC0. Ape and creature voices: 80 CC0 creature SFX from OpenGameArt, CC0.
- Music: "Poor, But Happy" and "New Shoes" by HoliznaCC0, CC0.

## LOOBY and ideas

The lobby robot answers from a list inside the game, so he costs nothing to run. Ideas go to whoever used `OWNER_KEY` (the main owner) and are saved in that person's game. Optional: set `IDEA_WEBHOOK` on Render to a Discord webhook address to also get every idea in a Discord channel. Keep that address secret.

LOOBY's voice (`looby.bin`) was made with SVOX Pico (Apache License 2.0) and changed to sound like a robot.

LOOBY understands speech with [vosk-browser](https://github.com/ccoreilly/vosk-browser) (`vosk.js`) and the model vosk-model-small-en-us-0.15 by Alpha Cephei (`looby-ears.tgz`), both Apache License 2.0. They run on the player's device.
