/**
 * BBC micro:bit Universal Hex (.hex) Codec
 * Implements PXT Source Embedding extraction (Magic 41 14 0E 2F B8 2F A2 BB + LZMA)
 * and portable PXT HEX export compatible with MakeCode import.
 */
(function (global) {
  'use strict';

  const PXT_MAGIC = [0x41, 0x14, 0x0e, 0x2f, 0xb8, 0x2f, 0xa2, 0xbb];

  function hexLineToBytes(line) {
    const clean = line.trim();
    if (!clean.startsWith(':') || clean.length < 11) return null;
    const byteCount = parseInt(clean.slice(1, 3), 16);
    const addr = parseInt(clean.slice(3, 7), 16);
    const recType = parseInt(clean.slice(7, 9), 16);
    const data = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) {
      data[i] = parseInt(clean.slice(9 + i * 2, 11 + i * 2), 16);
    }
    return { byteCount, addr, recType, data };
  }

  function formatIntelHexRecord(addr, recType, dataBytes) {
    const len = dataBytes.length;
    const addrHi = (addr >> 8) & 0xff;
    const addrLo = addr & 0xff;
    let sum = len + addrHi + addrLo + recType;
    let hex = ':' +
      len.toString(16).padStart(2, '0') +
      addr.toString(16).padStart(4, '0') +
      recType.toString(16).padStart(2, '0');
    for (let i = 0; i < len; i++) {
      const b = dataBytes[i] & 0xff;
      sum += b;
      hex += b.toString(16).padStart(2, '0');
    }
    const checksum = ((~sum + 1) & 0xff);
    hex += checksum.toString(16).padStart(2, '0');
    return hex.toUpperCase();
  }

  function findMagicIndex(bytes) {
    const limit = bytes.length - 16;
    for (let i = 0; i <= limit; i++) {
      if (bytes[i] !== PXT_MAGIC[0]) continue;
      let match = true;
      for (let j = 1; j < 8; j++) {
        if (bytes[i + j] !== PXT_MAGIC[j]) {
          match = false;
          break;
        }
      }
      if (match) return i;
    }
    return -1;
  }

  function lzmaDecompressAsync(byteArray) {
    return new Promise((resolve, reject) => {
      if (!global.LZMA || typeof global.LZMA.decompress !== 'function') {
        reject(new Error('Décompresseur LZMA indisponible'));
        return;
      }
      try {
        global.LZMA.decompress(Array.from(byteArray), (result, error) => {
          if (error) reject(error);
          else resolve(result);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  function lzmaCompressAsync(str) {
    return new Promise((resolve, reject) => {
      if (!global.LZMA || typeof global.LZMA.compress !== 'function') {
        reject(new Error('Compresseur LZMA indisponible'));
        return;
      }
      try {
        global.LZMA.compress(str, 1, (result, error) => {
          if (error) reject(error);
          else {
            const u8 = new Uint8Array(result.length);
            for (let i = 0; i < result.length; i++) u8[i] = result[i] & 0xff;
            resolve(u8);
          }
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Extract embedded MakeCode project files (main.ts, main.blocks, main.py, pxt.json)
   * from a standard Intel HEX or micro:bit Universal HEX file.
   */
  async function extractProjectFromHex(hexText) {
    const lines = hexText.split(/\r?\n/);
    const chunksStandard = [];
    const chunksCustom = [];
    let totalStandard = 0;
    let totalCustom = 0;

    for (let i = 0; i < lines.length; i++) {
      const rec = hexLineToBytes(lines[i]);
      if (!rec) continue;
      if (rec.recType === 0x00) {
        chunksStandard.push(rec.data);
        totalStandard += rec.data.length;
      } else if (rec.recType === 0x0d || rec.recType === 0x0e) {
        chunksCustom.push(rec.data);
        totalCustom += rec.data.length;
      }
    }

    const concat = (chunks, total) => {
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.length;
      }
      return out;
    };

    // Universal Hex puts MakeCode embedded source inside 0x0D custom data records;
    // legacy V1 Hex puts it inside 0x00 data records. Search both!
    const candidates = [concat(chunksCustom, totalCustom), concat(chunksStandard, totalStandard)];
    for (const buf of candidates) {
      if (buf.length < 32) continue;
      const magicIdx = findMagicIndex(buf);
      if (magicIdx < 0) continue;

      const metaLen = buf[magicIdx + 8] | (buf[magicIdx + 9] << 8);
      const textLen = (buf[magicIdx + 10] | (buf[magicIdx + 11] << 8) | (buf[magicIdx + 12] << 16) | (buf[magicIdx + 13] << 24)) >>> 0;
      const metaStart = magicIdx + 16;
      const metaEnd = metaStart + metaLen;
      const textStart = metaEnd;
      const textEnd = Math.min(buf.length, textStart + textLen);

      if (metaEnd > buf.length) continue;

      const decoder = new TextDecoder('utf-8');
      const metaStr = decoder.decode(buf.subarray(metaStart, metaEnd));
      let meta = {};
      try {
        meta = JSON.parse(metaStr);
      } catch (e) {
        continue;
      }

      const rawTextBytes = buf.subarray(textStart, textEnd);
      let unpackedStr = '';
      if (meta.compression === 'LZMA') {
        const dec = await lzmaDecompressAsync(rawTextBytes);
        if (typeof dec === 'string') {
          unpackedStr = dec;
        } else if (dec && dec.length) {
          const u8 = new Uint8Array(dec.length);
          for (let k = 0; k < dec.length; k++) u8[k] = dec[k] & 0xff;
          unpackedStr = decoder.decode(u8);
        }
      } else {
        unpackedStr = decoder.decode(rawTextBytes);
      }

      const headerSize = meta.headerSize || 0;
      let headerObj = {};
      if (headerSize > 0 && unpackedStr.length >= headerSize) {
        try {
          headerObj = JSON.parse(unpackedStr.slice(0, headerSize));
        } catch (_) {}
      }
      const filesStr = unpackedStr.slice(headerSize);
      const files = JSON.parse(filesStr);
      return {
        meta,
        header: headerObj,
        files,
        name: headerObj.name || meta.name || 'Imported Project'
      };
    }

    throw new Error('Aucune source MakeCode embarquée (magic PXT) trouvée dans ce fichier .hex');
  }

  /**
   * Build a valid MakeCode-importable .hex containing PXT embedded source
   * (used as fallback when MakeCode iframe cloud compilation isn't triggered).
   */
  async function buildPortablePxtHex(filesMap, projectName) {
    const encoder = new TextEncoder();
    const headerObj = {
      name: projectName || 'MaqueenProject',
      meta: {},
      editor: 'tsprj',
      pubId: '',
      pubCurrent: false,
      target: 'microbit',
      targetVersion: '7.0.51',
      cloudId: 'pxt/microbit'
    };
    const headerStr = JSON.stringify(headerObj);
    const filesStr = JSON.stringify(filesMap);
    const combinedStr = headerStr + filesStr;

    let payloadBytes;
    let compression = '';
    try {
      payloadBytes = await lzmaCompressAsync(combinedStr);
      compression = 'LZMA';
    } catch (_) {
      payloadBytes = encoder.encode(combinedStr);
      compression = '';
    }

    const metaObj = {
      compression,
      headerSize: headerStr.length,
      textSize: filesStr.length,
      name: projectName || 'MaqueenProject',
      eURL: 'https://makecode.microbit.org/',
      eVER: '7.0.51',
      pxtTarget: 'microbit'
    };
    const metaBytes = encoder.encode(JSON.stringify(metaObj));

    const totalLen = 16 + metaBytes.length + payloadBytes.length;
    const paddedLen = Math.ceil(totalLen / 16) * 16;
    const block = new Uint8Array(paddedLen);
    for (let i = 0; i < 8; i++) block[i] = PXT_MAGIC[i];
    block[8] = metaBytes.length & 0xff;
    block[9] = (metaBytes.length >> 8) & 0xff;
    block[10] = payloadBytes.length & 0xff;
    block[11] = (payloadBytes.length >> 8) & 0xff;
    block[12] = (payloadBytes.length >> 16) & 0xff;
    block[13] = (payloadBytes.length >> 24) & 0xff;
    block[14] = 0;
    block[15] = 0;
    block.set(metaBytes, 16);
    block.set(payloadBytes, 16 + metaBytes.length);

    const lines = [];
    // Valid first Intel HEX record (Extended Linear Address 0x0000)
    lines.push(formatIntelHexRecord(0x0000, 0x04, [0x00, 0x00]));
    // Universal Hex Block Start (0x9903 = micro:bit V2)
    lines.push(formatIntelHexRecord(0x0000, 0x0a, [0x99, 0x03, 0xc0, 0xde]));

    let addr = 0;
    let upper = 0;
    for (let offset = 0; offset < block.length; offset += 16) {
      if (addr >= 0x10000) {
        addr = 0;
        upper++;
        lines.push(formatIntelHexRecord(0x0000, 0x04, [(upper >> 8) & 0xff, upper & 0xff]));
      }
      const slice = block.subarray(offset, Math.min(offset + 16, block.length));
      lines.push(formatIntelHexRecord(addr, 0x0d, slice));
      addr += slice.length;
    }

    lines.push(formatIntelHexRecord(0x0000, 0x0b, []));
    lines.push(':00000001FF');
    return lines.join('\r\n') + '\r\n';
  }

  global.MicrobitHexCodec = {
    extractProjectFromHex,
    buildPortablePxtHex
  };
})(window);
