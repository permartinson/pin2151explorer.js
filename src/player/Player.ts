import { undefinedIfDamaged } from "../Pin2151ExplorerError.js";
import { commandTypes, LIST_BANK } from "../rom/RomContext.js";
import type { Command, RomContext, VoiceStart } from "../rom/RomContext.js";
import { registers } from "../synth/registers.js";
import type { Code, Instruction, InstructionReader } from "../tracks/instructions.js";
import { Board } from "./Board.js";
import { handlers } from "./handlers.js";
import { Voice } from "./Voice.js";
import type { Gradual } from "./Voice.js";

/** A track can't do more than this without waiting. One that does is damaged. */
const MAX_INSTRUCTIONS = 1000;
/** How long the program needs to look at a voice, and for an instruction, in samples. */
const VOICE_TIME = 3;
const INSTRUCTION_TIME = 6;
const NEW_VOICE_TIME = 70;
const NEW_GRADUAL_TIME = 55;
const LFO_RESET = 0x02;

/** Those that aren't heard by themselves, except that a rest stops a note once. */
const quietCodes: ReadonlySet<Code> = new Set([
  "wait",
  "rest",
  "short-rest",
  "loop-start",
  "loop-start-at",
  "loop-end",
  "jump",
  "call",
  "return",
  "tell-game",
  "place-for-waiting-music",
  "place-for-waiting-effect",
  "place-for-waiting-command",
]);

/** Music that a track starts when it is done. */
export interface NextMusic {
  readonly number: number;
  readonly tick: number;
}

/** Follows the instructions of a track, as the sound program does when nothing else is played. */
export class Player {
  public readonly board: Board;
  /** Numbers that the track has sent, as if they came from the game. */
  public readonly commands: number[] = [];
  /** True if a voice went back to something it had done before, since this was last set to false. */
  public hasJumpedBack = false;
  /** The tick when it did. */
  public jumpTick = 0;
  /** The first music that the track has asked for: its command, and the tick when it did. */
  public nextMusic: NextMusic | undefined;
  private voices: Voice[] = [];
  private startsOver = false;
  private lastEnd = 0;

  constructor(
    private readonly ctx: RomContext,
    private readonly reader: InstructionReader,
  ) {
    this.board = new Board(ctx);
  }

  public get isPlaying(): boolean {
    return this.commands.length > 0 || this.voices.some(({ isIdle }) => !isIdle);
  }

  /** When something was last done, in samples. */
  public get end(): number {
    if (this.voices.length === 0 || this.isPlaying) return this.board.time;
    return Math.max(this.lastEnd, ...this.voices.map(({ quietSince = 0 }) => quietSince));
  }

  public start({ type, value }: Command) {
    const { board } = this;
    switch (type) {
      case commandTypes.stopAll:
        this.stopAll();
        break;
      case commandTypes.music:
        this.startMusic(value);
        break;
      case commandTypes.waitingMusic:
        if (this.voices.length > 0) board.waiting.music = value;
        else this.startMusic(this.ctx.waitingMusic(0, 0, value - 1));
        break;
      case commandTypes.effect:
        this.startEffect(value);
        break;
      case commandTypes.waitingEffectFromList:
        board.waiting.effectFromList = value;
        break;
      case commandTypes.waitingEffect:
        board.waiting.effect = value;
        break;
      case commandTypes.stopSpeech:
        this.stopSpeech();
        break;
      case commandTypes.speech:
        this.startSpeech(value);
        break;
    }
  }

  /**
   * Lets every voice that has something to do go on until it waits. If none has, this goes to the
   * next tick instead, and returns false.
   */
  public playPass(): boolean {
    const { board } = this;
    for (const number of this.commands.splice(0)) this.startNext(number);
    this.startsOver = false;
    let isIdle = true;
    // A voice can add another after itself, and the loop then comes to it too.
    for (const voice of this.voices) {
      board.spend(VOICE_TIME);
      if (voice.due > board.now || voice.isStopped) continue;
      isIdle = false;
      this.playVoice(voice);
      if (this.startsOver) break;
    }
    if (this.voices.some(({ isStopped }) => isStopped)) {
      this.voices = this.voices.filter(({ isStopped }) => !isStopped);
      this.lastEnd = board.time;
    }
    if (isIdle) board.waitForTick();
    return !isIdle;
  }

  public describeState(): string {
    const { now } = this.board;
    const voices = this.voices.map((voice) => voice.describeState(now));
    return [this.board.describeState(), ...voices].join("/");
  }

  private startNext(number: number) {
    const command = this.ctx.readCommand(number);
    if (command.type === commandTypes.music || command.type === commandTypes.waitingMusic) {
      this.nextMusic ??= { number, tick: this.board.due };
    }
    this.start(command);
  }

  public startMusic(number: number) {
    const { board } = this;
    const { music } = board;
    music.clearLoops();
    music.transpositions.fill(0);
    music.transposition = 0;
    const { keyFraction, lfoRate, lfoWaveform } = registers;
    music.registers.fill(0, keyFraction, keyFraction + 8);
    music.registers.fill(0, lfoRate, lfoWaveform + 1);
    music.registers[registers.vibratoDepth] = 0x80;
    board.waiting.music = 0;
    board.write(registers.test, LFO_RESET);
    board.write(registers.test, 0);

    const first = board.now + 1;
    const voices = this.ctx
      .musicVoices(number)
      .map((start) => this.makeVoice(start, "music", first));
    const old = this.voices.filter(({ side, isSpeech }) => side === music && !isSpeech);
    this.replace(old, voices);
    board.sampleVolumes.music = 0;
    if (board.takenSamples === 0) {
      board.stopSample();
      board.useSampleVolume("music");
    }
  }

  public startEffect(number: number) {
    const { board } = this;
    const { effects } = board;
    const first = board.now + 1;
    for (const start of this.ctx.effectVoices(number)) {
      const voice = this.makeVoice(start, "effects", first);
      const { channel, isSampled } = voice;
      const isReplaced = (other: Voice) =>
        isSampled ? other.isSampled : other.channel === channel;
      const old = this.voices.filter((other) => isEffect(other) && isReplaced(other));
      this.replace(old, [voice]);
      effects.loopsOf(channel).length = 0;
      if (isSampled) {
        board.takeSamples(voice);
      } else {
        board.takenChannels |= voice.channelBit;
        board.followingChannels = 0;
        effects.registers[registers.keyFraction | channel] = 0;
        effects.transpositions[channel] = 0;
      }
    }
  }

  public stopEffectVoices(isOne: (voice: Voice) => boolean) {
    for (const voice of this.voices) {
      if (isEffect(voice) && isOne(voice)) voice.isStopped = true;
    }
  }

  /** Lets another voice go on with the instructions, while this one does something in steps. */
  public readonly startGradual = (voice: Voice, gradual: Gradual) => {
    const next = new Voice(voice.side, voice.channel, voice);
    next.calls.push(...voice.calls);
    this.voices.splice(this.voices.indexOf(voice) + 1, 0, next);
    this.board.spend(NEW_GRADUAL_TIME);
    voice.isGradualOnly = true;
    voice.gradual = gradual;
  };

  /** Does what a number from the game means now, before the other voices do anything more. */
  public startNow(number: number) {
    this.commands.push(number);
    this.startsOver = true;
  }

  public jump(voice: Voice, position: number) {
    if (position < voice.position) this.repeatFrom(voice, position);
    else voice.position = position;
  }

  public repeatFrom(voice: Voice, position: number) {
    voice.repeatFrom(position);
    if (voice.isIdle) return;
    this.hasJumpedBack = true;
    this.jumpTick = this.board.due;
  }

  public nextInstruction({ bank, position }: Voice): Instruction {
    return this.reader.read(bank, position);
  }

  private playVoice(voice: Voice) {
    voice.isWaiting = false;
    let left = MAX_INSTRUCTIONS;
    while (!voice.isWaiting && !voice.isStopped) {
      this.board.due = voice.due - voice.lateness;
      const isDone = undefinedIfDamaged(() => {
        this.step(voice);
        return true;
      });
      if (!isDone || left-- === 0) voice.isStopped = true;
      this.board.spend(INSTRUCTION_TIME);
    }
  }

  private step(voice: Voice) {
    if (voice.gradual) {
      if (voice.gradual.step(voice)) return;
      voice.gradual = undefined;
      voice.isStopped = voice.isGradualOnly;
      return;
    }
    if (voice.isSpeech) {
      handlers.speech(this, voice, []);
      return;
    }
    const { code, isMusic, operands, next } = this.nextInstruction(voice);
    // Instructions for effects in the music turn the voice into one.
    if (!isMusic) voice.side = this.board.effects;
    voice.position = next;
    voice.noteActivity(quietCodes.has(code), this.board.time);
    handlers[code](this, voice, operands);
  }

  /** `first` is the tick that the first voice starts at. */
  private makeVoice(
    { channel, position }: VoiceStart,
    side: "music" | "effects",
    first: number,
  ): Voice {
    this.board.spend(NEW_VOICE_TIME);
    const due = this.board.now + 1;
    const start = { bank: LIST_BANK, position, due, lateness: due - first };
    return new Voice(this.board[side], channel, start);
  }

  /** The new voices take the places of the old, because the order decides what is done first. */
  private replace(old: readonly Voice[], voices: readonly Voice[]) {
    old.forEach((voice, i) => {
      voice.isStopped = true;
      if (i < voices.length) this.voices[this.voices.indexOf(voice)] = voices[i];
    });
    this.voices.push(...voices.slice(old.length));
  }

  private startSpeech(number: number) {
    const { effects, now } = this.board;
    const start = { bank: LIST_BANK, position: this.ctx.speechList(number), due: now + 1 };
    const voice = new Voice(effects, 0, start, true);
    this.board.stopSpeech();
    const old = this.voices.filter(({ isSpeech }) => isSpeech);
    this.replace(old, [voice]);
  }

  private stopSpeech() {
    for (const voice of this.voices) if (voice.isSpeech) voice.isStopped = true;
    this.board.stopSpeech();
  }

  private stopAll() {
    for (const voice of this.voices) voice.isStopped = true;
    this.voices = [];
    this.board.reset();
  }
}

const isEffect = ({ side, isSpeech }: Voice) => side.name === "effects" && !isSpeech;
