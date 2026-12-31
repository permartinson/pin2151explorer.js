# Pin2151Explorer.js

Pin2151Explorer.js is a JavaScript library that reads and changes the sound ROM files of Williams and Bally pinball games from the years before DCS, when the sound board had a YM2151 chip for the music. It plays the music and the effects and saves them as WAV files, decodes the speech and the sampled sounds, and shows the notes and the instruments. It can also replace the speech, the sampled sounds and the music.

The library follows [WPCEdit.js](https://github.com/permartinson/wpcedit.js), which reads the game ROM of the same machines, and [DCSExplorer.js](https://github.com/permartinson/dcsexplorer.js), which reads the sound ROMs of the games that came after. It works in the same way as them.

## Disclaimer

Pin2151Explorer.js is an independent project. It is not affiliated with, endorsed by or sponsored by the copyright or trademark holders of the games. Names of games and companies are only used to describe what the software works with, and trademarks belong to their respective owners.

- **ROM images are not included.** You need to have the right to use the ROM images that you load, and it is up to you to determine if you can use this software without violating any agreement or law.
- **The contents of a ROM image are copyrighted.** Do not distribute ROM images, modified or not, and do not publish or sell exported sounds or music without permission from the copyright holder. The license of this software covers only its own code.

## Games

The library reads the sound ROMs of WPC games from 1990 to 1993. These have been tried: Black Rose, Bram Stoker's Dracula, Creature from the Black Lagoon, Doctor Who, Fish Tales, Funhouse, Gilligan's Island, Harley-Davidson, Hot Shot Basketball, Hurricane, Slugfest, Terminator 2, The Addams Family and its Special Collectors Edition, The Getaway: High Speed II, The Machine: Bride of Pinbot, The Party Zone, Twilight Zone and White Water. The tests use six of them: Funhouse, Slugfest, Terminator 2, The Addams Family, Creature from the Black Lagoon and Twilight Zone. The sound program is a little different in each game, and the library reads what it needs to know about it from the ROM.

Games from 1993 and on with DCS sound have another format, which DCSExplorer.js reads. System 11 games have the same sound chip, but the library can't read them.

## Installation

```
npm install pin2151explorer
```

```javascript
import { Pin2151Explorer } from "pin2151explorer";
```

The library runs in browsers and in Node.js. It has no dependencies.

## Quick start

```javascript
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { formatAddress, formatTrackNumber, Pin2151Explorer } from "pin2151explorer";

const files = readdirSync("fh").map((name) => new Uint8Array(readFileSync(`fh/${name}`)));
const rom = Pin2151Explorer.load(files);

// All music and all effects as WAV files, with the part that repeats played twice
for (const track of rom.tracks) {
  writeFileSync(`${formatTrackNumber(track.number)}.wav`, track.toWav({ loops: 2 }));
}

// The speech and the sampled sounds
for (const sound of rom.sounds) {
  if (sound) writeFileSync(`${formatAddress(sound.address).replace(":", "-")}.wav`, sound.toWav());
}

// The notes of every track
writeFileSync("tracks.txt", rom.tracks.toText());
```

Replace a sound, and save the files that have changed:

```javascript
const index = 5;
const { sampleRate, room } = rom.sounds.info(index);
const samples = new Int16Array(sampleRate); // One second, for you to fill
const sound = rom.sounds.encode(index, samples);
writeFileSync("preview.wav", sound.toWav());

rom.sounds.edit(index, sound);
for (const { chip, bytes } of rom.changedFiles) writeFileSync(`${chip}.rom`, bytes);
```

Add a sound ROM if there is no room, see [Larger and more sound ROMs](#larger-and-more-sound-roms) first:

```javascript
console.log(rom.expansions); // For example [{ chip: "U14", size: 0, sizes: [131072, 262144, 524288] }]
rom.expand("U14", 524288);
```

Replace a piece of music. This one has two notes, and starts over after a second:

```javascript
const number = 1;
const music = rom.tracks.encode(number, {
  duration: 1,
  loopStartTime: 0,
  channels: [
    [
      { type: "note", time: 0, pitch: 60, instrument: 0, volume: 127 },
      { type: "note", time: 0.5, pitch: 67, instrument: 0, volume: 100 },
      { type: "off", time: 0.9 },
    ],
  ],
  instruments: [rom.instruments.get(rom.instruments.numbers[0]).bytes],
});
console.log(music.size, rom.tracks.get(number).room);
rom.tracks.edit(number, music);
```

A minute of music takes about three seconds to play to a WAV file. In a browser that is best done in a web worker. To play it without that wait, use `track.toSampleChunks()`.

## API

### `Pin2151Explorer`

- `Pin2151Explorer.load(files)`: reads the sound ROMs of one game, as an array of `Uint8Array`, and returns a `Rom`. A game has up to three: U18 has the sound program and all lists and most tracks, and U15 and U14 have more sounds. They are recognized by their contents, so the order doesn't matter, and other files, such as the game ROM, are ignored. The data is copied. Several games can be open at the same time.

### `Rom`

- `rom.game.name`: the name of the game, or `undefined` if U18 isn't one that the library knows, for example after speech has been added and saved. It is read anyway.
- `rom.files`: the sound ROMs, starting with U18. Each has `chip` (`"U18"`, `"U15"` or `"U14"`), `inputIndex` (its position in the array you loaded, or `undefined` for a ROM that `rom.expand()` has added), `size` and `checksum`, with `isValid` and `invalidParts` (where each part of 32 kB with a wrong checksum starts).
- `rom.missing`: the chips that the game also has, but that weren't among the files, for example `["U15"]`. Everything else can be used without them.
- `rom.size`: the size of all files in bytes.
- `rom.changedFiles`: the files to save after a change, each with `inputIndex`, `chip` and `bytes`. Empty if nothing has changed. The files that you loaded are never changed.
- `rom.expansions`: the sound ROMs that can be added or made larger, each with `chip`, `size` (0 if there is none) and `sizes`, which it can have instead. All sizes are in bytes. Empty if all three have 512 kB.
- `rom.expand(chip, size)`: makes a sound ROM larger, or adds one. See [Larger and more sound ROMs](#larger-and-more-sound-roms).
- `rom.updateChecksums()`: makes the checksums of all files right. `edit()` and `expand()` keep them right by themselves, so this is only for files that were wrong when they were loaded. A wrong checksum can mean that a file is damaged, and the file is still damaged after this. So find out why it is wrong first.
- `rom.revert()`: puts back everything as it was when the ROM was loaded, also the sizes and the checksums.
- `rom.tracks`, `rom.sounds` and `rom.instruments`: see below.

### `rom.tracks`

The game asks the sound board for a track by its number. A track is a small program for each of the channels that it uses: eight on the YM2151, and one for sampled sounds.

- `rom.tracks.count` and `rom.tracks.numbers`: how many tracks there are, and their numbers. Most games skip many numbers. The speech often has numbers from 7A00.
- `rom.tracks.unusedNumbers`: the numbers that new speech gets from `rom.sounds.add()`, the next one first.
- `rom.tracks.get(number)`: the `Track` with the number, or `null`. `rom.tracks` can also be used in a `for...of` loop.
- `rom.tracks.toText()`: all tracks as text.
- `rom.tracks.encode(number, music)`: writes new music in the game's format, without changing the ROM. Returns an `EncodedMusic` with its `size` in bytes. It can be stored: `new EncodedMusic(music.music, music.blocks, music.keptChannels)` makes it again, for the same ROM. See [New music](#new-music).
- `rom.tracks.edit(number, music)`: replaces the music with some from `encode()`, for all numbers that play the same music. No other music is moved, and the checksums stay right.
- `rom.tracks.revert(number)`: puts back the music that was there when the ROM was loaded. Without a number it puts back all of it.

### `Track`

- `track.number`: `formatTrackNumber(number)` gives it as text, for example `0A`.
- `track.kind`: `"music"`, `"effect"` or `"speech"`.
- `track.isDeferred`: `true` for music that waits for a good place in the music that is played before it starts.
- `track.nextTrack`: `number` and `time` for music that starts other music when it is done, or `undefined`. The other music is then a part of this track too.
- `track.duration`: the length in seconds, with the intro and one time through the part that repeats.
- `track.loop`: `startTime` and `endTime` of the part that repeats until something stops it, or `undefined` if the track ends. What comes before is the intro. `startTick` and `endTick` are the same in ticks.
- `track.isCut`: `true` for a track that goes on for more than 10 minutes without repeating, because its channels have loops of different lengths, or because the pitch moves a little each time. Most games have a few. The rest of the track is left out.
- `track.notes`: the notes on the YM2151 in the order they start. Each has `time` and `duration` in seconds, `channel` (0 to 7), `pitch` (in semitones, where 60 is middle C, and with decimals), `instrument` (its number in `rom.instruments`), `volume` (0 to 127), and `isTied` (`true` if it continues from the note before without a new attack).
- `track.sounds`: the sampled sounds and the speech in the order they start. Each has `time`, `kind`, `sound` (its index in `rom.sounds`), `address`, `duration` in seconds until it ends or something stops it, and `volume` when it starts (0 to 255).
- `track.writes`: everything that the track writes to the registers of the YM2151, with `time`, `register` and `value`. It has what the notes don't tell, such as a volume that changes during a note, for programs that turn the music into another format.
- `track.tickDuration`: the length in seconds of a tick, which is what the sound program counts time in. Everything in `writes` and `sounds` also has its `tick`. The sound program is always a little late, and later in some channels than in others, so for the exact rhythm of the music `tick * tickDuration` is better than `time`.
- `track.instruments`: the numbers of the instruments that it uses.
- `track.room`: about how many bytes new music can take. It gets smaller when other music takes some of the empty space, and is 0 for effects and speech, which can't be replaced.
- `track.isEdited`: `true` after `rom.tracks.edit()`, until `revert()`.
- `track.toWav(options?)`: a complete WAV file as a `Uint8Array`, with everything mixed: mono, 16 bits, 55930 samples per second. `{ loops: 3 }` plays the part that repeats three times, and 10 is the most. `{ loopPoints: true }` marks the last of them, for programs that can repeat it. Use two or more loops for that, because the notes from the intro can be heard a little into the first.
- `track.toSamples(options?)`: the same as an `Int16Array`.
- `track.toSampleChunks(options?)`: the same samples a quarter of a second at a time, for a `for...of` loop. Each chunk is made when you ask for it, so a program can start to play a long track at once, and doesn't need to have all of it in memory. Don't change the ROM until you have the last one.
- `track.toText()`: the track as text. Times are in seconds:

```
Track 01, music
Intro:
   0.02  channel 1  A4   0.27 s  (instrument 0, volume 119)
   0.02  channel 0  C4   0.55 s  (instrument 0, volume 119)
Loop:
   1.12  channel 0  C4   0.55 s  (instrument 0, volume 119)
   2.22  back to 1.12
```

### New music

`rom.tracks.encode()` takes an object with all times in seconds:

- `duration`: the length, up to 10 minutes. `loopStartTime` is where the part that repeats starts. Without it the music ends.
- `channels`: up to 8, each an array of events in the order of time:
  - `{ type: "note", time, pitch, instrument, volume }`: a note with a new attack. `pitch` is in semitones from 13 to 108, where 60 is middle C, and can have decimals. `instrument` is an index in `instruments`, and `volume` goes from 0 to 127, where 127 is as loud as the instrument is by itself.
  - `{ type: "change", time, pitch, instrument, volume }`: changes the note without a new attack. What you leave out stays.
  - `{ type: "off", time }`: lets go of the note.
- `instruments`: the 26 bytes of each instrument, as `bytes` in `rom.instruments`. It takes least space if they are like those in the game.
- `sounds`: the sampled sounds, each with `time`, `sound` (its index in `rom.sounds`, or `null` to stop the one before) and `volume` (0 to 255).
- `writes`: changes of the tremolo and the vibrato, each with `time`, `register` (0x18, 0x19 or 0x1B) and `value`.
- `stepDuration`: the length of the shortest regular step, for example a row in a tracker. The sound board counts time in ticks of about 2 ms. If each step is as many ticks, much more of the music is the same and only has to be stored once.
- `keptChannels`: the channels that stay as they are in the ROM, where 8 has the sampled sounds. They take no more space than before. The duration and the loop must then be the same as those of the old music, and the times are best as `tick * tickDuration` from the old track.

The game waits for some places in the music, for example to go on to other music. They are kept from the old music, at the same distances from its start and its end. If the old music starts other music when it is done (see `track.nextTrack`), the new music does so at the same moment, and what comes after that in it is left out.

There is little empty space in the ROMs, so what comes again is stored once, also in another key. If all of the music in the six games is replaced by the same notes, piece by piece, nine of ten have room. If only one channel is replaced there has always been room. All music shares the empty space, so not everything can be replaced at the same time.

### `rom.sounds`

The ROM has no names for the sounds. These are the ones that the tracks play, in the order that their addresses had when the ROM was loaded, and then those that you have added. A sound keeps its index even if new music means that no track plays it any more.

- `rom.sounds.count`: the number of sounds.
- `rom.sounds.get(index)`: decodes the sound and returns a `RomSound`, or `null` if there is none, if it is damaged, or if it is in a missing file. `rom.sounds` can also be used in a `for...of` loop.
- `rom.sounds.info(index)`: where the sound is, without decoding it, or `null` if there is none:
  - `kind`: `"speech"` or `"sampled"`.
  - `address`: its bank and address. `formatAddress(address)` gives it as text, for example `7F:4A25`.
  - `originalAddress`: the same as it was when the ROM was loaded. A new sound can be moved, so this is better as a name. A sound that you have added has a number that is too high for the ROM, from 0x1000000, until the files are saved and loaded again.
  - `chip` and `offset`: the ROM that holds it, and the position in that file.
  - `size`: how many bytes it takes in the ROM.
  - `room`: how many bytes a new sound can take. A second of speech needs 2797 bytes, and a second of a sampled sound 11186. It gets smaller when other sounds take some of the empty space.
  - `isEdited`: `true` after `edit()`, until `revert()`, and for an added sound.
  - `sampleRate` and `duration`: samples per second, and the length in seconds.
  - `tracks`: the numbers of the tracks that play it.

- `rom.sounds.encode(index, samples, options?)`: makes a new sound for the place of the sound at the index, without changing the ROM. `samples` is an `Int16Array` with one channel, `info(index).sampleRate` samples per second, and about as loud as `get(index)`. Returns an `EncodedSound`: a `RomSound` with what the game will play, and also `bytes` and `size`. It can be stored: `new EncodedSound(sound.kind, sound.address, sound.bytes)` makes it again. Speech takes a while: up to as long as it lasts. It also has two options, which both are `true` from the start:
  - `hideNoise` puts the noise from the encoding at the frequencies where the voice is loud, so that it is heard less. `false` gives as little noise as possible, but it is easier to hear.
  - `prepareVoice` changes the voice a little first, so that the speech chip can follow it better: the peaks are spread out and the treble is taken down. `false` encodes the sound as it is.

  Try `{ hideNoise: false, prepareVoice: false }` for speech slots with something else than a voice, such as an effect.
- `rom.sounds.edit(index, sound)`: replaces the sound with one from `encode()`, for all tracks that play it. If it is longer than the old one it is put in empty space, sometimes in another file. Nothing else is moved, and the checksums stay right.
- `rom.sounds.revert(index)`: puts back the sound that was there when the ROM was loaded. Without an index it puts back all of them. Added sounds stay until `rom.revert()`.
- `rom.sounds.encodeNew(samples, options?)`: makes speech for `add()`, with the same options as `encode()`. The samples have to be 22372 per second.
- `rom.sounds.add(sound)`: adds the speech without replacing anything, and returns its index. It is after all the others, so they keep theirs. See [Adding speech](#adding-speech).
- `rom.sounds.largestNewRoom`: the most bytes that added speech can take. 0 if there is no room for the lists, or no number left.

A sound can have any length that there is room for, but most tracks go on as if it was as long as before. Funhouse, The Addams Family and Twilight Zone have almost no empty space, so there a new sound can't be much longer than the old one, unless a ROM is [made larger](#larger-and-more-sound-roms). Speech has only one bit for each sample, and nothing above 3.6 kHz. It sounds best with a clear voice and no music behind it.

### Adding speech

Speech can be added without replacing another sound. It gets a track of its own, and the game program has to ask for the number of that track. This library doesn't change the game program.

```javascript
const index = rom.sounds.add(rom.sounds.encodeNew(samples));
const [number] = rom.sounds.info(index).tracks; // for example 0x7A5D
```

The numbers come after the last one that the game has from 7A00. There are at most 256 of them, and the tested games use between 83 and 164. The lists get longer, so they are moved to the empty space next to the sound program. New music uses the same space.

Only speech can be added. Another sound can be encoded as speech, with less treble and more noise.

### Larger and more sound ROMs

The sound board has places for three sound ROMs, and the sound program can use 512 kB in each. Most games have less, or an empty place. `rom.expand()` gives them more empty space, which `rom.sounds.edit()` then uses by itself. **See it as a last resort**, when a sound can't be made shorter and there is no room for it in another way:

- **It doesn't work in PinMAME, or in Visual Pinball, which uses it.** They have a fixed size for each file.
- **A machine needs other chips:** a larger or a new one, and always a new U18, which has the lists of everything.
- **It hasn't been tried in a real machine.** It is not known if the sound board needs other jumpers for larger chips, so check that first.

Everything in the old files keeps its address. The sound board checks all parts of all ROMs when it starts, so the new parts are added to its list. That takes 0.16 seconds for each 32 kB.

What it doesn't help:

- **Music with notes.** It has to be in the same part of U18 as before.
- **Sounds that are longer than a part of 32 kB:** about 11.7 seconds of speech, or 2.9 seconds of a sampled sound.

### `RomSound`

- `sound.samples`: an `Int16Array` with one channel, at full volume.
- `sound.sampleRate`: 22372 for speech, and 11186 for sampled sounds.
- `sound.duration`: the length in seconds.
- `sound.kind` and `sound.address`.
- `sound.toWav()`: a complete WAV file as a `Uint8Array`: mono, 16 bits.

### `rom.instruments`

The settings of the YM2151 for the sounds that it makes itself. These are the instruments that the tracks use.

- `rom.instruments.count` and `rom.instruments.numbers`.
- `rom.instruments.get(number)`: the instrument, or `null` if no track uses it. `rom.instruments` can also be used in a `for...of` loop. It has `algorithm`, `feedback`, `vibratoSensitivity`, `tremoloSensitivity`, `operators` (four, in the order M1, C1, M2, C2), `tracks` and `bytes`.
- Each operator has `multiple`, `detune`, `detune2`, `totalLevel`, `keyScale`, `attackRate`, `decayRate`, `sustainRate`, `sustainLevel`, `releaseRate` and `hasTremolo`, with the numbers that the chip uses.

### Errors

When something can't be done the library throws a `Pin2151ExplorerError`. It is an `Error` with a `message` in English and a `code` that a program can compare with. The messages can change between versions, but the codes stay the same:

| `code` | Meaning |
|---|---|
| `not-a-sound-rom` | None of the files is a sound ROM that the library can read. |
| `missing-u18` | There is a U14 or U15, but no U18, and the others can't be read without it. |
| `several-games` | There are sound ROMs from more than one game or version. |
| `unsupported-format` | The sound program in U18 isn't one that the library knows. |
| `damaged` | The lists in U18 can't be read, or there is no sound to replace at the index. |
| `invalid-sound` | The samples for a new sound can't be used. |
| `invalid-music` | Something in the new music can't be used, or there is no music with the number. |
| `no-room` | There isn't enough empty space in the ROM for a new sound or new music, or for the list of parts after `expand()`. |
| `invalid-size` | The game can't have a sound ROM of that size in that place. |

A sound ROM with the wrong checksum is loaded anyway. `checksum.isValid` is then `false`, and changes don't hide it. If only a few bytes are wrong, almost everything sounds as it should.

## How close it is

The library follows the sound program in the ROM, instruction by instruction, but it isn't an emulator. It was compared with one: in 20 sets of ROMs, 4734 of 4780 tracks write exactly the same to the YM2151 in the first 40 seconds, and most of the others differ in the order of two writes, or in a note that is let go after the end of the track. When a volume changes little by little, a note can be one step of 0.75 dB louder or quieter.

- The sound chip gives exactly the same samples as [ymfm](https://github.com/aaronsgiles/ymfm).
- The speech is decoded in the same way as in [PinMAME](https://github.com/vpinball/pinmame), and music, speech and sampled sounds are mixed with the same levels as there.
- ROMs with 512 kB in all three places were tried in all six games in the emulator. Every track plays the same as before, and the games' own check finds the new parts, and an error in one of them.
- Replaced sounds were tried in all six games with their own sound programs in the emulator. They play every sample of the new sounds, and their own check of the checksums finds nothing wrong.
- Three added pieces of speech were tried in each of the six games in the emulator. They are played to the end, and every fourth of the old tracks is the same as before.
- A track is played as if nothing else was playing. In the game, an effect takes over some of the channels of the music.

## Development

- `npm run check`: type check, lint, tests and build. Run it before every commit.
- `npm run test:update`: makes the snapshots again, after an intended change.
- `npm run hooks:on`: runs the check before every push.

ROM files are never part of the repository. To run all tests, put the sound ROMs in `roms/`, with one folder per game, or set `PIN2151EXPLORER_ROMS` to another folder with the same layout. Without them those tests are skipped, and the rest use a small made-up game.

- `tests/reference/` has a fingerprint of the notes of every track in the tested games, made with the games' own sound programs in an emulator. The library must play the same notes.
- `tests/snapshots/` shows what the library finds in each game, so that a change is always noticed.

## License

Pin2151Explorer.js is released under the [BSD 3-Clause license](LICENSE). The sound chip is a port of ymfm by Aaron Giles, and the decoder for the speech is a port of the one in PinMAME. Both have the same license, and their copyright notices are in the same file. A program that includes the library has to show the copyright notices and the license text, for example in its About dialog.
