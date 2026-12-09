// Writes sounds/default.wav: a two-note chime synthesised here, so the
// add-on ships no third-party audio.
import { writeFileSync } from "node:fs";

const SAMPLE_RATE = 22050;
const BITS_PER_SAMPLE = 16;
const BYTES_PER_SAMPLE = BITS_PER_SAMPLE / 8;
const LARGEST_SAMPLE_VALUE = 32767;
const WAV_HEADER_BYTES = 44;
const PCM_FORMAT = 1;
const MONO = 1;
const FMT_CHUNK_BYTES = 16;
const VOLUME = 0.6;
// Each note decays exponentially; larger means a shorter ring.
const DECAY_PER_SECOND = 5;
const NOTES = [
  { frequencyHz: 880, startSeconds: 0, lengthSeconds: 0.6 },
  { frequencyHz: 1318.5, startSeconds: 0.25, lengthSeconds: 0.9 },
];

const totalSeconds = Math.max(...NOTES.map((note) => note.startSeconds + note.lengthSeconds));
const sampleCount = Math.ceil(totalSeconds * SAMPLE_RATE);
const samples = new Float64Array(sampleCount);

for (const note of NOTES) {
  const firstSample = Math.floor(note.startSeconds * SAMPLE_RATE);
  const noteSamples = Math.floor(note.lengthSeconds * SAMPLE_RATE);
  for (let index = 0; index < noteSamples && firstSample + index < sampleCount; index++) {
    const seconds = index / SAMPLE_RATE;
    const envelope = Math.exp(-DECAY_PER_SECOND * seconds);
    samples[firstSample + index] += Math.sin(2 * Math.PI * note.frequencyHz * seconds) * envelope;
  }
}

const loudest = Math.max(...samples.map(Math.abs));
const dataBytes = sampleCount * BYTES_PER_SAMPLE;
const wav = Buffer.alloc(WAV_HEADER_BYTES + dataBytes);
wav.write("RIFF", 0);
wav.writeUInt32LE(WAV_HEADER_BYTES - 8 + dataBytes, 4);
wav.write("WAVE", 8);
wav.write("fmt ", 12);
wav.writeUInt32LE(FMT_CHUNK_BYTES, 16);
wav.writeUInt16LE(PCM_FORMAT, 20);
wav.writeUInt16LE(MONO, 22);
wav.writeUInt32LE(SAMPLE_RATE, 24);
wav.writeUInt32LE(SAMPLE_RATE * BYTES_PER_SAMPLE * MONO, 28);
wav.writeUInt16LE(BYTES_PER_SAMPLE * MONO, 32);
wav.writeUInt16LE(BITS_PER_SAMPLE, 34);
wav.write("data", 36);
wav.writeUInt32LE(dataBytes, 40);
samples.forEach((sample, index) => {
  const value = Math.round((sample / loudest) * VOLUME * LARGEST_SAMPLE_VALUE);
  wav.writeInt16LE(value, WAV_HEADER_BYTES + index * BYTES_PER_SAMPLE);
});

writeFileSync(new URL("../sounds/default.wav", import.meta.url), wav);
