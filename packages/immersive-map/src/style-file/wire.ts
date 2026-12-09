// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The protobuf wire format, the part of it the .imstyle schema uses: varints
// (bool, enum, uint32), 64-bit (double) and length-delimited (string, bytes,
// message) fields, packed doubles read too. The package takes no protobuf
// library: the schema's table says what each field is.

/** The wire types. */
export const WireType = Object.freeze({ Varint: 0, Fixed64: 1, LengthDelimited: 2, Fixed32: 5 } as const);
export type WireType = (typeof WireType)[keyof typeof WireType];

/** The bytes do not hold a protobuf message: a varint runs past the end, a length past the bytes. */
export class WireError extends Error {}

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const utf8Encoder = new TextEncoder();

/** A reader over a message's bytes. */
export class WireReader {
  private position = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get atEnd(): boolean {
    return this.position >= this.bytes.length;
  }

  /** A varint up to 2^53, the most a number holds exactly. */
  varint(): number {
    let result = 0;
    let scale = 1;
    for (let index = 0; index < 10; index += 1) {
      if (this.position >= this.bytes.length) throw new WireError("a varint runs past the end");
      const byte = this.bytes[this.position++]!;
      result += (byte & 0x7f) * scale;
      if (byte < 0x80) return result;
      scale *= 128;
    }
    throw new WireError("a varint longer than ten bytes");
  }

  /** A field's tag: its number and its wire type. */
  tag(): { readonly number: number; readonly wireType: number } {
    const tag = this.varint();
    return { number: Math.floor(tag / 8), wireType: tag % 8 };
  }

  double(): number {
    if (this.position + 8 > this.bytes.length) throw new WireError("a double runs past the end");
    const value = this.view.getFloat64(this.position, true);
    this.position += 8;
    return value;
  }

  /** The bytes of a length-delimited field. */
  delimited(): Uint8Array {
    const length = this.varint();
    if (this.position + length > this.bytes.length) throw new WireError("a length runs past the end");
    const out = this.bytes.subarray(this.position, this.position + length);
    this.position += length;
    return out;
  }

  string(): string {
    try {
      return utf8Decoder.decode(this.delimited());
    } catch (error) {
      if (error instanceof WireError) throw error;
      throw new WireError("a string is not UTF-8");
    }
  }

  /** Steps over a field of an unknown number: a later schema's. */
  skip(wireType: number): void {
    switch (wireType) {
      case WireType.Varint:
        this.varint();
        return;
      case WireType.Fixed64:
        this.advance(8);
        return;
      case WireType.LengthDelimited:
        this.delimited();
        return;
      case WireType.Fixed32:
        this.advance(4);
        return;
      default:
        throw new WireError(`a field of wire type ${wireType}`);
    }
  }

  private advance(count: number): void {
    if (this.position + count > this.bytes.length) throw new WireError("a field runs past the end");
    this.position += count;
  }
}

/** A writer of a message's bytes. */
export class WireWriter {
  private chunks: number[] = [];

  private pushVarint(value: number): void {
    let rest = value;
    while (rest >= 0x80) {
      this.chunks.push((rest % 128) | 0x80);
      rest = Math.floor(rest / 128);
    }
    this.chunks.push(rest);
  }

  private tag(number: number, wireType: WireType): void {
    this.pushVarint(number * 8 + wireType);
  }

  varint(number: number, value: number): void {
    this.tag(number, WireType.Varint);
    this.pushVarint(value);
  }

  double(number: number, value: number): void {
    this.tag(number, WireType.Fixed64);
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, value, true);
    for (const byte of bytes) this.chunks.push(byte);
  }

  bytes(number: number, value: Uint8Array): void {
    this.tag(number, WireType.LengthDelimited);
    this.pushVarint(value.length);
    for (const byte of value) this.chunks.push(byte);
  }

  string(number: number, value: string): void {
    this.bytes(number, utf8Encoder.encode(value));
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}
