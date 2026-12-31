# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.0] - 2026-12-31

### Added
- `track.toSampleChunks()` gives the samples of a track a quarter of a second at a time, so that a long track can start to play at once. They are the same as from `toSamples()`.

## [0.5.1] - 2026-12-29

### Changed
- `toWav()` and `toSamples()` play the part that repeats at most 10 times, instead of 100. The longest track would have been almost 6 GB.

### Fixed
- Doctor Who, White Water and Hot Shot Basketball can be opened. The library said that U18 was missing.
- `rom.game.name` is there for all known games after their sounds have been replaced and the files saved. Only six games had it.
- New music can be silent, or hold a note, for more than 32767 ticks (from about a minute, depending on the tempo). The game skipped the wait and went on at once.
- Harley-Davidson is played right. 67 of its tracks had wrong notes, and the music often ended after a few.
- The pitch when all music or all effects are transposed, notes that effects play on the channels for sampled sounds, the command that stops the music, very long waits, and in some games the end of a note before another instrument. This changes a few tracks in most games.
- A track in a damaged file that goes back in time is stopped at once.
- `tracks` for a sound or an instrument, `rom.instruments` and `track.instruments` are right directly after music has been replaced or put back, and not only when the files are loaded again.
- Music without `channels` or `instruments` gives an `invalid-music` error, and not one from JavaScript.
- Two pieces of speech that start in the same place but have different lengths are not mixed up in a WAV file. No known game has any.

## [0.5.0] - 2026-12-28

### Added
- `rom.sounds.add()` adds speech without replacing another sound, with a new number that the game can ask for. `rom.sounds.encodeNew()` makes it, and `rom.sounds.largestNewRoom` tells how large it can be, and `rom.tracks.unusedNumbers` which numbers are left.

## [0.4.0] - 2026-12-27

### Added
- `rom.expand()` adds a sound ROM in an empty place, or makes one larger, up to 512 kB each. Longer sounds then have room. `rom.expansions` tells what is possible. It is a last resort: PinMAME can't use such files, a machine needs other chips, and it hasn't been tried in one.
- `rom.updateChecksums()` makes wrong checksums right, also those that were wrong when the files were loaded.
- `rom.revert()` puts back everything as it was, also the sizes.
- The error code `invalid-size`.

### Changed
- `inputIndex` in `rom.files` and `rom.changedFiles` is `undefined` for a ROM that `rom.expand()` has added.

## [0.3.0] - 2026-12-26

### Added
- `rom.tracks.encode()` and `rom.tracks.edit()` replace music with new notes. What comes again is stored once, also in another key, and the places that the game waits for are kept. Channels that haven't been changed can stay as they are.
- `rom.tracks.revert()` puts back one piece of music, or all of it.
- `track.room` tells about how many bytes new music can take, and `track.isEdited` if the music is replaced.
- `rom.sounds.encode()` and `rom.sounds.edit()` replace the speech and the sampled sounds. A new sound that is longer than the old one is moved to empty space, and all tracks that play it are changed to find it there. The checksums stay right.
- Speech is encoded with the filter of the sound board in mind, and the noise is put where the voice hides it. The voice is prepared a little first, so that the chip can follow it better. The options `hideNoise` and `prepareVoice` turn this off, for sounds that aren't voices.
- `rom.sounds.revert()` puts back one of the sounds, or all of them.
- `rom.changedFiles`: the files to save after a change.
- `room` in `rom.sounds.info()` tells how many bytes a new sound can take, and `isEdited` if the sound is replaced.
- `originalAddress` in `rom.sounds.info()` is the address before any changes, to use as a name.
- `track.tickDuration`, and the `tick` of all writes, sounds and loops: the exact rhythm of the music, without the small delays of the sound program.
- `track.nextTrack`: the music that a track starts when it is done. New music only replaces what comes before it.
- The error codes `invalid-sound`, `invalid-music` and `no-room`.

### Changed
- A game is recognized by its sound program too, so that it has its name after its sounds have been replaced.

### Fixed
- `track.instruments` and the `tracks` of the sounds and the instruments left out some that are used, in four of the games.
- The part that repeats is found when it starts, and not after it has been played a few times. `track.duration` was much too long for a fourth of the music, and so were the WAV files, with the same thing over and over.
- When U18 had been changed, unchanged files for U15 and U14 weren't found.
- In Funhouse, a sound effect was played wrong. Its sound program only remembers one place to go back to on each channel, so a part that is played from another part loses the way back.

## [0.2.0] - 2026-12-25

### Added
- `track.writes`: everything that a track writes to the registers of the YM2151, with the time. It has what the notes don't tell, such as fades and panning, so that music can be turned into other formats.
- The sounds in `track.sounds` have their `duration`, until they end or something stops them, and their `volume`.

## [0.1.0] - 2026-12-25

The first version. It reads the sound ROMs, but can't change them yet.

### Added
- `Pin2151Explorer.load()` reads the sound ROMs of a game (U18, and U15 and U14 if it has them), in any order. It recognizes the game, tells which files are missing and which have the wrong checksum, and reads what it can anyway.
- `rom.sounds`: the speech and the sampled sounds, decoded to samples or to a WAV file, and where they are in the ROM.
- `rom.tracks`: the music and the effects, played with the same notes as in the game, as a WAV file with everything mixed. Music can be repeated as many times as you like, and have loop points. The notes can also be read one by one, or as text.
- `rom.instruments`: the settings of the sound chip for every instrument.

[Unreleased]: https://github.com/permartinson/pin2151explorer.js/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/permartinson/pin2151explorer.js/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/permartinson/pin2151explorer.js/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/permartinson/pin2151explorer.js/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/permartinson/pin2151explorer.js/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/permartinson/pin2151explorer.js/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/permartinson/pin2151explorer.js/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/permartinson/pin2151explorer.js/releases/tag/v0.1.0
