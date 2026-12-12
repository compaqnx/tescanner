import { describe, expect, it } from 'vitest';
import { parseIsoTp, toHex } from '../src/client/obd/isotp';
import { decodeDtcs, decodeVin } from '../src/client/vehicles/obd2';

describe('ISO-TP reassembly from ELM327 lines', () => {
  it('reassembles a multi-frame response with headers and spaces', () => {
    const lines = [
      '7EC 10 0B 62 01 01 AA BB CC',
      '7EC 21 DD EE FF 11 22 33 44',
    ];
    const [message] = parseIsoTp(lines);
    expect(message.id).toBe(0x7ec);
    expect(message.complete).toBe(true);
    expect(toHex(message.payload)).toBe('62 01 01 AA BB CC DD EE FF 11 22');
  });

  it('handles single frames, compact lines and multiple ECUs', () => {
    const messages = parseIsoTp(['7E8 06 41 00 BE 3F A8 13', '7E90641008000000100']);
    expect(messages.map((m) => m.id)).toEqual([0x7e8, 0x7e9]);
    expect(toHex(messages[1].payload)).toBe('41 00 80 00 00 01');
  });

  it('flags missing consecutive frames', () => {
    const [message] = parseIsoTp(['7EC 10 10 62 01 01 01 02 03', '7EC 22 04 05 06 07 08 09 0A']);
    expect(message.complete).toBe(false);
    // Bytes after the gap are dropped rather than shifted into wrong offsets.
    expect(toHex(message.payload)).toBe('62 01 01 01 02 03');
  });

  it('parses 29-bit headers', () => {
    const [message] = parseIsoTp(['18 DA F1 10 03 62 F1 90'], 29);
    expect(message.id).toBe(0x18daf110);
    expect(toHex(message.payload)).toBe('62 F1 90');
  });
});

describe('standard OBD decoding', () => {
  it('decodes VIN and DTCs', () => {
    const vin = 'KMHK581GFLU000123';
    expect(decodeVin(Uint8Array.from([0x49, 0x02, 0x01, ...Array.from(vin, (c) => c.charCodeAt(0))]), 3)).toBe(vin);
    expect(decodeDtcs(Uint8Array.from([0x43, 0x02, 0x01, 0x33, 0xd0, 0x00]), 'confirmed').map((d) => d.code)).toEqual([
      'P0133',
      'U1000',
    ]);
  });
});
