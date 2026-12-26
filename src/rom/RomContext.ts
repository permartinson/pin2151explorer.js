import type { Banks } from "./banks.js";
import type { SoundProgram } from "./soundProgram.js";

/** The part of U18 with the lists of everything. */
export const LIST_BANK = 0x7c;

/** Where the pointers to the lists are, and the highest numbers in two of them. */
const pointers = {
  instruments: 0x4001,
  samples: 0x4003,
  waitingEffects: 0x4005,
  effects: 0x4007,
  waitingMusic: 0x4009,
  speechLists: 0x400b,
  lastCommand: 0x400e,
  commands: 0x400f,
  music: 0x4011,
  waitingCommands: 0x4013,
  phrases: 0x4015,
  lastExtraCommand: 0x4018,
  extraCommands: 0x4019,
} as const;

const EXTRA_COMMANDS = 0x7a00;
const EXTRA_COMMANDS_TYPE = 0x18;
export const INSTRUMENT_SIZE = 26;
const SAMPLE_SIZE = 5;
export const MUSIC_CHANNELS = 10;
const YM_CHANNELS = 8;

/** What the sound board does with a number from the game. The types have the program's numbers. */
export const commandTypes = {
  stopAll: 0x00,
  music: 0x01,
  waitingMusic: 0x02,
  effect: 0x04,
  stopSpeech: 0x06,
  speech: 0x07,
  waitingEffectFromList: 0x13,
  waitingEffect: 0x14,
} as const;

export interface Command {
  readonly type: number;
  readonly value: number;
}

/** Where the instructions for a channel are. 0-7 are the YM2151, and the rest sampled sounds. */
export interface VoiceStart {
  readonly channel: number;
  readonly position: number;
}

/** The place of a recording. The bytes are from `start` up to `end`. */
export interface Recording {
  readonly bank: number;
  readonly start: number;
  readonly end: number;
  /** The address in the list bank of the bytes that say where it is. */
  readonly entry: number;
}

/** The lists that the tracks are made of. */
export class RomContext {
  /** Goes up when something in the ROM changes, so that what was read before can be read again. */
  public revision = 0;

  constructor(
    public readonly banks: Banks,
    public readonly program: SoundProgram,
  ) {}

  /** What the numbers from the game mean. Those from 7A00 are sent as two bytes. */
  public readCommands(): Map<number, Command> {
    const commands = new Map<number, Command>();
    const last = this.byte(pointers.lastCommand);
    for (let number = 0; number <= last; number++) commands.set(number, this.readCommand(number));
    if (![...commands.values()].some(({ type }) => type === EXTRA_COMMANDS_TYPE)) return commands;
    const lastExtra = this.byte(pointers.lastExtraCommand);
    const list = this.word(pointers.extraCommands);
    for (let i = 0; i <= lastExtra; i++) {
      commands.set(EXTRA_COMMANDS + i, this.commandAt(list + 2 * i));
    }
    return commands;
  }

  public readCommand(number: number): Command {
    return this.commandAt(this.word(pointers.commands) + 2 * number);
  }

  public musicVoices(number: number): VoiceStart[] {
    const list = this.listItem(pointers.music, number);
    const channels = Array.from({ length: MUSIC_CHANNELS }, (_, i) => MUSIC_CHANNELS - 1 - i);
    return channels.map((channel) => ({ channel, position: this.word(list + 2 * channel) }));
  }

  /** The voices in the order that the program starts them, which isn't the order in the ROM. */
  public effectVoices(number: number): VoiceStart[] {
    const voices: VoiceStart[] = [];
    let next = this.listItem(pointers.effects, number);
    const readVoice = (channel: number) => {
      voices.push({ channel, position: this.word(next) });
      next += 2;
    };
    const channels = this.byte(next++);
    for (let channel = 0; channel < YM_CHANNELS; channel++) {
      if ((channels >> channel) & 1) readVoice(channel);
    }
    voices.reverse();
    const sampleChannels = this.byte(next++);
    if (sampleChannels) readVoice(YM_CHANNELS + lowestBit(sampleChannels));
    return voices;
  }

  public speechList(number: number): number {
    return this.listItem(pointers.speechLists, number);
  }

  /** The music that has waited for a place where it can start, which the place decides. */
  public waitingMusic(place: number, variant: number, number: number): number {
    return this.waiting(pointers.waitingMusic, place, variant, number);
  }

  public waitingEffect(place: number, variant: number, number: number): number {
    return this.waiting(pointers.waitingEffects, place, variant, number);
  }

  public waitingCommand(number: number): number {
    return this.byte(this.word(pointers.waitingCommands) + number);
  }

  /** The bytes that a track uses for the sample are either its number or its place in the list. */
  public sample(id: number): Recording {
    const offset = this.program.hasSampleNumbers ? id * SAMPLE_SIZE : id;
    return this.recordingAt(this.word(pointers.samples) + offset);
  }

  /** What a track uses for the sample with the entry. */
  public sampleId(entry: number): number {
    const offset = entry - this.word(pointers.samples);
    return this.program.hasSampleNumbers ? offset / SAMPLE_SIZE : offset;
  }

  /** The address of the pointer to the list of channels. */
  public musicEntry(number: number): number {
    return this.word(pointers.music) + 2 * number;
  }

  public phrase(number: number): Recording {
    return this.recordingAt(this.listItem(pointers.phrases, number));
  }

  /** What is written to registers 20, 38, 40, 48 ... F8 for an instrument. */
  public instrument(number: number): Uint8Array {
    const start = this.word(pointers.instruments) + number * INSTRUMENT_SIZE;
    return Uint8Array.from({ length: INSTRUMENT_SIZE }, (_, i) => this.byte(start + i));
  }

  private byte(address: number): number {
    return this.banks.readByte(LIST_BANK, address);
  }

  private word(address: number): number {
    return this.banks.readWord(LIST_BANK, address);
  }

  private commandAt(address: number): Command {
    return { type: this.byte(address), value: this.byte(address + 1) };
  }

  private listItem(pointer: number, number: number): number {
    return this.word(this.word(pointer) + 2 * number);
  }

  private waiting(pointer: number, place: number, variant: number, number: number): number {
    return this.byte(this.word(this.listItem(pointer, place) + 2 * variant) + number);
  }

  /**
   * The last byte of a recording is never played, so it isn't included. Some games use a place
   * without a recording for silence.
   */
  public recordingAt(address: number): Recording {
    const start = this.word(address + 1);
    const end = Math.max(start, this.word(address + 3) - 1);
    return { bank: this.byte(address), start, end, entry: address };
  }
}

const lowestBit = (bits: number) => Math.log2(bits & -bits);
