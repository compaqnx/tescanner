/**
 * Reassembles ISO 15765-2 (ISO-TP) messages from ELM327 output lines.
 *
 * The adapter is run with headers on and spaces on (ATH1, ATS1), and with CAN
 * auto-formatting on (ATCAF1), so each line is one CAN frame whose PCI byte is
 * still visible, e.g. for a 62-byte response from ECU 0x7EC:
 *
 *   7EC 10 3E 62 01 01 FF F7 E7      first frame, total length 0x03E
 *   7EC 21 FF 9C 2E 18 26 04 89      consecutive frame #1
 *   ...
 *
 * 29-bit ids print as four bytes ("18 DA F1 10 ..."). Lines without separators
 * (adapters that ignore ATS1) are handled too.
 */

export interface IsoTpMessage {
  /** CAN id of the responding ECU. */
  id: number;
  payload: Uint8Array;
  /** False when consecutive frames were missing or out of order. */
  complete: boolean;
}

interface Assembly {
  id: number;
  expected: number;
  bytes: number[];
  nextSeq: number;
  complete: boolean;
}

function tokenize(line: string, idBits: 11 | 29): { id: number; data: number[] } | null {
  const clean = line.trim().toUpperCase();
  if (!/^[0-9A-F ]+$/.test(clean)) return null;

  let idHex: string;
  let dataHex: string[];
  if (clean.includes(' ')) {
    const tokens = clean.split(/\s+/);
    if (idBits === 29 && tokens.length >= 5 && tokens.slice(0, 4).every((t) => t.length === 2)) {
      idHex = tokens.slice(0, 4).join('');
      dataHex = tokens.slice(4);
    } else if (tokens[0].length === 3 || tokens[0].length === 8) {
      idHex = tokens[0];
      dataHex = tokens.slice(1);
    } else {
      return null;
    }
  } else {
    const idLen = idBits === 29 ? 8 : 3;
    if (clean.length <= idLen || (clean.length - idLen) % 2 !== 0) return null;
    idHex = clean.slice(0, idLen);
    dataHex = clean.slice(idLen).match(/.{2}/g) ?? [];
  }

  if (dataHex.length === 0 || dataHex.some((t) => t.length !== 2)) return null;
  return { id: Number.parseInt(idHex, 16), data: dataHex.map((t) => Number.parseInt(t, 16)) };
}

/** All complete-or-partial messages found in the lines, in arrival order. */
export function parseIsoTp(lines: string[], idBits: 11 | 29 = 11): IsoTpMessage[] {
  const messages: IsoTpMessage[] = [];
  const open = new Map<number, Assembly>();

  const finish = (assembly: Assembly) => {
    open.delete(assembly.id);
    messages.push({
      id: assembly.id,
      payload: Uint8Array.from(assembly.bytes.slice(0, assembly.expected)),
      complete: assembly.complete && assembly.bytes.length >= assembly.expected,
    });
  };

  for (const line of lines) {
    const frame = tokenize(line, idBits);
    if (!frame) continue;
    const [pci, ...rest] = frame.data;
    const type = pci >> 4;

    if (type === 0) {
      const length = pci & 0x0f;
      if (length === 0 || length > rest.length) continue;
      messages.push({ id: frame.id, payload: Uint8Array.from(rest.slice(0, length)), complete: true });
    } else if (type === 1) {
      const pending = open.get(frame.id);
      if (pending) finish(pending);
      const expected = ((pci & 0x0f) << 8) | (rest[0] ?? 0);
      const assembly: Assembly = { id: frame.id, expected, bytes: rest.slice(1), nextSeq: 1, complete: true };
      open.set(frame.id, assembly);
      if (assembly.bytes.length >= expected) finish(assembly);
    } else if (type === 2) {
      const assembly = open.get(frame.id);
      if (!assembly) continue;
      // After a lost frame every later byte would land at the wrong offset, so
      // the message keeps only what came before the gap (decoders then see
      // missing fields instead of shifted ones).
      if (!assembly.complete) continue;
      const seq = pci & 0x0f;
      if (seq !== assembly.nextSeq) {
        assembly.complete = false;
        continue;
      }
      assembly.nextSeq = (seq + 1) & 0x0f;
      assembly.bytes.push(...rest);
      if (assembly.bytes.length >= assembly.expected) finish(assembly);
    }
    // type 3 = flow control: ignore.
  }

  for (const assembly of open.values()) {
    assembly.complete = false;
    finish(assembly);
  }
  return messages;
}

export const toHex = (bytes: ArrayLike<number>): string =>
  Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

export function fromHex(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  return Uint8Array.from(clean.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
}
