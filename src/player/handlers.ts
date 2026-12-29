import { INSTRUMENT_SIZE } from "../rom/RomContext.js";
import { registers } from "../synth/registers.js";
import type { Code } from "../tracks/instructions.js";
import { registerOf } from "./Board.js";
import type { Board } from "./Board.js";
import { addToField, findField, subtractFromField } from "./fields.js";
import { changeFieldInSteps, glide, makeQuieter, quieterInSteps } from "./gradual.js";
import { continueNote, playNote, toInt16 } from "./notes.js";
import type { Player } from "./Player.js";
import type { Side } from "./Side.js";
import type { Loop, Voice, VoiceChannel } from "./Voice.js";

type Handler = (player: Player, voice: Voice, operands: readonly number[]) => void;

const MAX_CALLS = 8;
const YM_CHANNELS = 8;
const SPEECH_CHECK_TICKS = 10;
const NO_PHRASE = 0xff;
const SAME_VARIANT = 0xff;

/** The registers in the order that an instrument has them. */
const instrumentRegisters = [
  registers.connection,
  registers.lfoSensitivity,
  ...Array.from({ length: INSTRUMENT_SIZE - 2 }, (_, i) => registers.multiple + YM_CHANNELS * i),
];

const noteHandlers = {
  note: ({ board }, voice, [note, length]) => {
    playNote(board, voice, note);
    voice.wait(length);
  },
  "tied-note": ({ board }, voice, [note, length]) => {
    continueNote(board, voice, note);
    voice.wait(length);
  },
  "short-note": ({ board }, voice, [note, length]) => {
    const { side, channel } = voice;
    playNote(board, voice, note);
    voice.wait(length - side.shortening[channel]);
    const rest = () => {
      if (!board.isSilenced(voice)) board.keyOff(channel);
      voice.wait(side.shortening[channel]);
      return false;
    };
    voice.gradual = { step: rest, state: () => "short" };
  },
  "set-shortening": (_, { side, channel }, [ticks]) => {
    side.shortening[channel] = ticks;
  },
  "add-shortening": (_, { side, channel }, [ticks]) => {
    side.shortening[channel] += ticks;
  },
  "set-length": ({ board }, { channel }, [length]) => {
    board.noteLengths[channel] = length;
  },
  "add-length": ({ board }, { channel }, [length]) => {
    board.noteLengths[channel] += length;
  },
  "note-of-set-length": ({ board }, voice, [note]) => {
    playNote(board, voice, note & 0x7f);
    voice.wait(board.noteLengths[voice.channel]);
  },
  glide: ({ board }, voice, [note, , count, wait, amount, lastWait, lastAmount]) => {
    voice.gradual = glide(board, { note, count, wait, amount, lastWait, lastAmount });
  },
  "glide-of-fixed-steps": ({ board }, voice, [note, , count, amount, lastWait, lastAmount]) => {
    const wait = board.ctx.program.glideStep ?? 0;
    voice.gradual = glide(board, { note, count, wait, amount, lastWait, lastAmount });
  },
  rest,
  "short-rest": rest,
  wait: (_, voice, [ticks]) => {
    voice.wait(ticks);
  },
  "transpose-music-channel": (player, voice, [change]) => {
    const { music } = player.board;
    transposeChannel(player, voice, music, music.transpositions[voice.channel] + change);
  },
  "transpose-effect-channel": (player, voice, [change]) => {
    const { effects } = player.board;
    transposeChannel(player, voice, effects, effects.transpositions[voice.channel] + change);
  },
  "set-music-channel-transposition": (player, voice, [transposition]) => {
    transposeChannel(player, voice, player.board.music, transposition);
  },
  "set-effect-channel-transposition": (player, voice, [transposition]) => {
    transposeChannel(player, voice, player.board.effects, transposition);
  },
  "transpose-music": (player, voice, [change]) => {
    const { board } = player;
    transposeAll(player, voice, board.music, board.music.transposition + change);
  },
  "transpose-effects": (player, voice, [change]) => {
    const { board } = player;
    transposeAll(player, voice, board.effects, board.effects.transposition + change);
  },
  "set-music-transposition": (player, voice, [transposition]) => {
    transposeAll(player, voice, player.board.music, transposition);
  },
  "set-effect-transposition": (player, voice, [transposition]) => {
    transposeAll(player, voice, player.board.effects, transposition);
  },
  "follow-effect-transposition": ({ board }, { channelBit }) => {
    board.followingChannels |= channelBit;
  },
  "ignore-effect-transposition": ({ board }, { channelBit }) => {
    board.followingChannels &= ~channelBit;
  },
} satisfies Partial<Record<Code, Handler>>;

function rest({ board }: Player, voice: Voice, [ticks]: readonly number[]) {
  if (!board.isSilenced(voice)) board.keyOff(voice.channel);
  voice.wait(ticks);
}

function updatePitch(board: Board, voice: VoiceChannel) {
  if (!board.isSilenced(voice)) board.writePitch(voice);
}

/** Some effects transpose the music by mistake, and then go on as a part of it. */
function transposeChannel(player: Player, voice: Voice, side: Side, transposition: number) {
  const { board } = player;
  side.transpositions[voice.channel] = transposition;
  if (side === board.music && player.nextInstruction(voice).isMusic) voice.side = board.music;
  updatePitch(board, voice);
}

/** Writes the pitches for the side of the voice, even if the other is transposed. */
function transposeAll(player: Player, voice: Voice, side: Side, transposition: number) {
  const { board } = player;
  side.transposition = toInt16(transposition);
  if (side === board.music && player.nextInstruction(voice).isMusic) voice.side = board.music;
  for (let channel = YM_CHANNELS - 1; channel >= 0; channel--) {
    updatePitch(board, { side: voice.side, channel, ymChannel: channel, channelBit: 1 << channel });
  }
}

const registerHandlers = {
  instrument: ({ board }, voice, [number]) => {
    const { channel, ymChannel, side } = voice;
    if (!board.isSilenced(voice)) {
      if (side === board.music || board.ctx.program.hasSilentInstruments) board.silence(ymChannel);
      else board.keyOff(ymChannel);
    } else {
      voice.wait(0);
    }
    const values = board.ctx.instrument(number);
    instrumentRegisters.forEach((register, i) => {
      board.set(voice, registerOf(register, channel), values[i]);
    });
    side.instruments[ymChannel] = number;
  },
  quieter: ({ board }, voice, [amount]) => {
    makeQuieter(board, voice, amount);
  },
  "quieter-in-steps": ({ board, startGradual }, voice, operands) => {
    startGradual(voice, quieterInSteps(board, operands));
  },
  "set-field": changeField((value, mask, amount) => (value & ~mask) | amount),
  "add-to-field": changeField(addToField),
  "subtract-from-field": changeField(subtractFromField),
  "change-field-in-steps": ({ board, startGradual }, voice, operands) => {
    startGradual(voice, changeFieldInSteps(board, voice.ymChannel, operands));
  },
  "end-effect": (player, voice) => {
    const { board } = player;
    const { channel, ymChannel, channelBit } = voice;
    restoreTempo(board);
    board.takenChannels &= ~channelBit;
    board.silence(ymChannel);
    const restore = (register: number) => board.write(register, board.music.registers[register]);
    restore(registerOf(registers.keyFraction, channel));
    if (board.takenChannels === 0) {
      const { lfoRate, lfoWaveform, tremoloDepth, vibratoDepth } = registers;
      [lfoRate, lfoWaveform, tremoloDepth, vibratoDepth].forEach(restore);
    }
    for (const register of instrumentRegisters) restore(registerOf(register, channel));
    player.stopEffectVoices((other) => other.channel === ymChannel);
    voice.isStopped = true;
  },
} satisfies Partial<Record<Code, Handler>>;

function changeField(change: (value: number, mask: number, amount: number) => number): Handler {
  return ({ board }, voice, [number, amount]) => {
    const field = findField(number, voice.ymChannel);
    if (!field) return;
    const value = voice.side.registers[field.register];
    board.set(voice, field.register, change(value, field.mask, amount) & 0xff);
  };
}

function restoreTempo(board: Board) {
  board.tempo = board.musicTempo ?? board.tempo;
  board.musicTempo = undefined;
}

const soundHandlers = {
  speech: ({ board }, voice) => {
    if (!board.isSpeaking) {
      const phrase = board.ctx.banks.readByte(voice.bank, voice.position);
      if (phrase === NO_PHRASE) {
        voice.isStopped = true;
        return;
      }
      board.startSpeech(board.ctx.phrase(phrase));
      voice.position++;
    }
    voice.due = board.now + SPEECH_CHECK_TICKS;
    voice.wait(0);
  },
  phrase: ({ board }, _, [number]) => {
    board.startSpeech(board.ctx.phrase(number));
  },
  "sample-start": ({ board }, voice, [id, ticks]) => {
    if (!areSamplesTaken(board, voice)) board.startSample(board.ctx.sample(id));
    voice.wait(ticks);
  },
  "sample-stop": ({ board }, voice, [ticks]) => {
    if (!areSamplesTaken(board, voice)) board.stopSample();
    voice.wait(ticks);
  },
  "sample-volume": ({ board }, voice, [change]) => {
    const { name } = voice.side;
    board.sampleVolumes[name] += change;
    if (!areSamplesTaken(board, voice)) board.useSampleVolume(name);
  },
  "end-sampled-effect": ({ board }, voice) => {
    restoreTempo(board);
    board.stopSample();
    board.takenSamples &= ~voice.channelBit;
    board.useSampleVolume("music");
    voice.isStopped = true;
  },
} satisfies Partial<Record<Code, Handler>>;

const areSamplesTaken = (board: Board, { side, channelBit }: Voice) =>
  side === board.music && (board.takenSamples & channelBit) !== 0;

const flowHandlers = {
  "loop-start": (_, voice, [passes]) => {
    voice.side.startLoop(voice.channel, { position: voice.position, passes });
  },
  "loop-start-at": (_, voice, [position, passes]) => {
    voice.side.startLoop(voice.channel, { position, passes });
  },
  "loop-end": (player, voice) => {
    const loops = voice.side.loopsOf(voice.channel);
    const loop = loops[loops.length - 1] as Loop | undefined;
    if (!loop) return;
    if (loop.passes === 1) {
      loops.pop();
      return;
    }
    if (loop.passes === 0) {
      player.repeatFrom(voice, loop.position);
      return;
    }
    loop.passes--;
    voice.position = loop.position;
  },
  call: ({ board }, voice, [position]) => {
    if (!board.ctx.program.hasNestedCalls) voice.calls.pop();
    voice.calls.push(voice.position);
    voice.position = position;
    // The program stops completely here.
    if (voice.calls.length === MAX_CALLS) voice.isStopped = true;
  },
  return: (_, voice) => {
    voice.position = voice.calls.pop() ?? voice.position;
  },
  jump: (player, voice, [position]) => {
    player.jump(voice, position);
  },
  "jump-to-bank": (player, voice, [bank, position]) => {
    voice.bank = bank;
    player.jump(voice, position);
  },
  end: stop,
  unknown: stop,
} satisfies Partial<Record<Code, Handler>>;

function stop(_: Player, voice: Voice) {
  voice.isStopped = true;
}

const gameHandlers = {
  command: ({ commands }, _, [number]) => {
    commands.push(number);
  },
  "command-and-end": (player, voice, [number]) => {
    player.startNow(number);
    voice.isStopped = true;
  },
  "tell-game": () => undefined,
  "set-tempo": ({ board }, { side }, [tempo]) => {
    if (side === board.music && board.musicTempo !== undefined) board.musicTempo = tempo;
    else changeTempo(board, side, tempo);
  },
  "add-tempo": ({ board }, { side }, [change]) => {
    const isSaved = side === board.music && board.musicTempo !== undefined;
    const tempo = toInt8(((isSaved ? board.musicTempo : board.tempo) ?? 0) + change);
    if (isSaved && tempo > 0) board.musicTempo = tempo;
    else if (!isSaved) changeTempo(board, side, tempo > 0 ? tempo : board.tempo);
  },
  "place-for-waiting-music": (player, _, [place, variant]) => {
    const { waiting, ctx } = player.board;
    if (variant !== SAME_VARIANT) waiting.variant = variant;
    if (waiting.music === 0) return;
    const number = ctx.waitingMusic(place, waiting.variant, waiting.music - 1);
    waiting.music = 0;
    player.startMusic(number);
  },
  "place-for-waiting-effect": (player, _, [place, variant]) => {
    const { waiting, ctx } = player.board;
    const { effect, effectFromList } = waiting;
    if (effectFromList > 0) {
      waiting.effectFromList = 0;
      player.startEffect(ctx.waitingEffect(place, variant, effectFromList - 1));
    } else if (effect > 0) {
      waiting.effect = 0;
      player.startEffect(effect - 1);
    }
  },
  "place-for-waiting-command": (player) => {
    const { waiting, ctx } = player.board;
    if (waiting.music === 0) return;
    const number = ctx.waitingCommand(waiting.music - 1);
    waiting.music = 0;
    player.start(ctx.readCommand(number));
  },
} satisfies Partial<Record<Code, Handler>>;

function changeTempo(board: Board, side: Side, tempo: number) {
  if (side === board.effects) board.musicTempo ??= board.tempo;
  board.tempo = tempo;
}

const toInt8 = (value: number) => (value << 24) >> 24;

/** What the sound program does for each instruction. */
export const handlers: Readonly<Record<Code, Handler>> = {
  ...noteHandlers,
  ...registerHandlers,
  ...soundHandlers,
  ...flowHandlers,
  ...gameHandlers,
};
