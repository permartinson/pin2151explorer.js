# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/permartinson/pin2151explorer.js/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/permartinson/pin2151explorer.js/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/permartinson/pin2151explorer.js/releases/tag/v0.1.0
