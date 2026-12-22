/**
 * Asynchronous Sandboxed BBC micro:bit V2 + MakeCode PXT Runtime
 * Supports: basic, input, led, pins, radio (shared multi-board bus), music, serial,
 * neopixel, DFRobot maqueen (V4 exact polarity), DFRobot gamePad (DFR0536 V4.0),
 * ELECFREAKS joystickbit, control, and both MakeCode TypeScript/JS & Python!
 */
(function (global) {
  'use strict';

  // 5x5 Font (compact 5-row bitmasks for digits, letters, symbols)
  const FONT_5X5 = {
    '0': [0x0e, 0x11, 0x11, 0x11, 0x0e],
    '1': [0x04, 0x0c, 0x04, 0x04, 0x0e],
    '2': [0x0e, 0x11, 0x06, 0x08, 0x1f],
    '3': [0x1e, 0x01, 0x0e, 0x01, 0x1e],
    '4': [0x02, 0x06, 0x0a, 0x1f, 0x02],
    '5': [0x1f, 0x10, 0x1e, 0x01, 0x1e],
    '6': [0x0e, 0x10, 0x1e, 0x11, 0x0e],
    '7': [0x1f, 0x01, 0x02, 0x04, 0x08],
    '8': [0x0e, 0x11, 0x0e, 0x11, 0x0e],
    '9': [0x0e, 0x11, 0x0f, 0x01, 0x0e],
    'A': [0x0e, 0x11, 0x1f, 0x11, 0x11],
    'B': [0x1e, 0x11, 0x1e, 0x11, 0x1e],
    'C': [0x0e, 0x11, 0x10, 0x11, 0x0e],
    'D': [0x1e, 0x11, 0x11, 0x11, 0x1e],
    'E': [0x1f, 0x10, 0x1e, 0x10, 0x1f],
    'F': [0x1f, 0x10, 0x1e, 0x10, 0x10],
    'G': [0x0e, 0x10, 0x13, 0x11, 0x0f],
    'H': [0x11, 0x11, 0x1f, 0x11, 0x11],
    'I': [0x0e, 0x04, 0x04, 0x04, 0x0e],
    'J': [0x07, 0x02, 0x02, 0x12, 0x0c],
    'K': [0x11, 0x12, 0x1c, 0x12, 0x11],
    'L': [0x10, 0x10, 0x10, 0x10, 0x1f],
    'M': [0x11, 0x1b, 0x15, 0x11, 0x11],
    'N': [0x11, 0x19, 0x15, 0x13, 0x11],
    'O': [0x0e, 0x11, 0x11, 0x11, 0x0e],
    'P': [0x1e, 0x11, 0x1e, 0x10, 0x10],
    'Q': [0x0e, 0x11, 0x15, 0x12, 0x0d],
    'R': [0x1e, 0x11, 0x1e, 0x12, 0x11],
    'S': [0x0f, 0x10, 0x0e, 0x01, 0x1e],
    'T': [0x1f, 0x04, 0x04, 0x04, 0x04],
    'U': [0x11, 0x11, 0x11, 0x11, 0x0e],
    'V': [0x11, 0x11, 0x11, 0x0a, 0x04],
    'W': [0x11, 0x11, 0x15, 0x1b, 0x11],
    'X': [0x11, 0x0a, 0x04, 0x0a, 0x11],
    'Y': [0x11, 0x0a, 0x04, 0x04, 0x04],
    'Z': [0x1f, 0x02, 0x04, 0x08, 0x1f],
    '-': [0x00, 0x00, 0x0e, 0x00, 0x00],
    '!': [0x04, 0x04, 0x04, 0x00, 0x04],
    '?': [0x0e, 0x01, 0x06, 0x00, 0x04],
    '+': [0x00, 0x04, 0x0e, 0x04, 0x00],
    ' ': [0x00, 0x00, 0x00, 0x00, 0x00]
  };

  const ICONS = {
    Heart: '0101011111111110111000100',
    SmallHeart: '0000001010011100010000000',
    Yes: '0000000001000101010001000',
    No: '1000101010001000101010001',
    Happy: '0000001010000001000101110',
    Sad: '0000001010000000111010001',
    Confused: '0000001010000000101010101',
    Angry: '1000101010000001111110101',
    Surprised: '0101000000001000101000100',
    Triangle: '0000000100010101111100000',
    Square: '1111110001100011000111111',
    SmallSquare: '0000001110010100111000000',
    Diamond: '0010001010100010101000100',
    SmallDiamond: '0000000100010100010000000',
    Target: '0010001110110110111000100',
    ArrowNorth: '0010001110101010010000100',
    ArrowSouth: '0010000100101010111000100',
    ArrowEast: '0010000010111110001000100',
    ArrowWest: '0010001000111110100000100',
    Ghost: '0111010101111111111110101',
    Skull: '0111010101111110111001110',
    Duck: '0110011100011110111000000',
    House: '0010001110111110111001010',
    Music: '0011000101001001110011100',
    EighthNote: '0010000110001011110011100',
    QuarterNote: '0010000100001001110011100',
    Sword: '0010000100001000111000100',
    Pacman: '0111111010111001111001111',
    Fabulous: '1111111011000000101001110'
  };

  /**
   * Shared Virtual Radio Bus connecting all active micro:bit boards
   */
  class VirtualRadioBus {
    constructor() {
      this.boards = new Set();
      this.packetLog = [];
      this.maxLog = 120;
      this.onPacketCallback = null;
      this.onExternalBroadcast = null;
    }

    register(runtime) {
      this.boards.add(runtime);
    }

    unregister(runtime) {
      this.boards.delete(runtime);
    }

    broadcast(sender, packet) {
      const entry = {
        time: new Date().toLocaleTimeString('fr-FR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }) +
          '.' + String(Date.now() % 1000).padStart(3, '0'),
        fromId: sender.id,
        fromName: sender.name,
        group: sender.radioGroup,
        power: sender.radioPower,
        kind: packet.kind, // 'number' | 'string' | 'value'
        name: packet.name || '',
        value: packet.value,
        deliveredTo: []
      };

      for (const board of this.boards) {
        if (board === sender) continue;
        if (!board.running) continue;
        // Local senders only drive local boards (remote players' Shadow robots are driven by their own LAN radio!)
        if (!sender.isShadow && board.isShadow) continue;
        if (sender.isShadow && (!board.isShadow || board.shadowPeerId !== sender.shadowPeerId)) continue;
        if (board.radioGroup === sender.radioGroup) {
          entry.deliveredTo.push(board.name);
          board._receiveRadioPacket(packet, sender.radioPower);
        }
      }

      if (!sender.isShadow && this.onExternalBroadcast) {
        this.onExternalBroadcast(sender, packet);
      }

      if (!sender.isShadow) {
        this.packetLog.push(entry);
        if (this.packetLog.length > this.maxLog) this.packetLog.shift();
        if (this.onPacketCallback) this.onPacketCallback(entry);
      }
    }

    injectExternalPacket(fromName, group, power, packet, fromPeerId = null) {
      const entry = {
        time: new Date().toLocaleTimeString('fr-FR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }) +
          '.' + String(Date.now() % 1000).padStart(3, '0'),
        fromId: fromPeerId || 'remote',
        fromName: `🌐 ${fromName || 'Distant'}`,
        group,
        power: power || 7,
        kind: packet.kind,
        name: packet.name || '',
        value: packet.value,
        deliveredTo: []
      };

      for (const board of this.boards) {
        if (!board.running) continue;
        if (board.radioGroup !== group) continue;
        // Deliver to the remote peer's Shadow micro:bit(s) (isolated per peer so Group 1 vs Group 1 never clashes!)
        if (board.isShadow) {
          if (fromPeerId && board.shadowPeerId !== fromPeerId) continue;
          entry.deliveredTo.push(board.name);
          board._receiveRadioPacket(packet, power || 7);
        } else if (!fromPeerId) {
          entry.deliveredTo.push(board.name);
          board._receiveRadioPacket(packet, power || 7);
        }
      }

      this.packetLog.push(entry);
      if (this.packetLog.length > this.maxLog) this.packetLog.shift();
      if (this.onPacketCallback) this.onPacketCallback(entry);
    }

    clearLog() {
      this.packetLog = [];
    }
  }

  /**
   * Lightweight MakeCode Python -> JavaScript Transpiler
   */
  function transpilePythonToJS(pyCode) {
    const lines = pyCode.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    const indentStack = [0];
    const declaredVars = new Set();

    const convertExpr = (expr) => {
      return expr
        .replace(/\bTrue\b/g, 'true')
        .replace(/\bFalse\b/g, 'false')
        .replace(/\bNone\b/g, 'null')
        .replace(/\band\b/g, '&&')
        .replace(/\bor\b/g, '||')
        .replace(/\bnot\s+/g, '!')
        .replace(/\bstr\(/g, 'String(')
        .replace(/\bint\(/g, 'Math.trunc(')
        .replace(/\babs\(/g, 'Math.abs(')
        .replace(/\blen\(([^)]+)\)/g, '($1).length');
    };

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      // Strip inline comment (outside strings)
      let code = raw;
      let inStr = null;
      for (let c = 0; c < raw.length; c++) {
        const ch = raw[c];
        if (inStr) {
          if (ch === inStr && raw[c - 1] !== '\\') inStr = null;
        } else if (ch === '"' || ch === "'") {
          inStr = ch;
        } else if (ch === '#') {
          code = raw.slice(0, c);
          break;
        }
      }
      if (!code.trim()) continue;

      const indent = code.search(/\S/);
      let trimmed = code.trim();

      // Close blocks when dedenting
      while (indent < indentStack[indentStack.length - 1]) {
        indentStack.pop();
        out.push(' '.repeat(indentStack[indentStack.length - 1]) + '}');
      }

      if (/^global\s+/.test(trimmed)) continue;
      if (trimmed === 'pass') continue;

      const pad = ' '.repeat(indent);

      // def name(params):
      let m = trimmed.match(/^def\s+([a-zA-Z_]\w*)\s*\(([^)]*)\)\s*:\s*$/);
      if (m) {
        const fnName = m[1];
        const params = m[2].replace(/:\s*[^,)]+/g, '');
        out.push(`${pad}function ${fnName}(${params}) {`);
        indentStack.push(indent + 1);
        continue;
      }

      // if / elif / else
      m = trimmed.match(/^if\s+(.+):\s*$/);
      if (m) {
        out.push(`${pad}if (${convertExpr(m[1])}) {`);
        indentStack.push(indent + 1);
        continue;
      }
      m = trimmed.match(/^elif\s+(.+):\s*$/);
      if (m) {
        out.push(`${pad}else if (${convertExpr(m[1])}) {`);
        indentStack.push(indent + 1);
        continue;
      }
      if (/^else\s*:\s*$/.test(trimmed)) {
        out.push(`${pad}else {`);
        indentStack.push(indent + 1);
        continue;
      }

      // while
      m = trimmed.match(/^while\s+(.+):\s*$/);
      if (m) {
        out.push(`${pad}while (${convertExpr(m[1])}) {`);
        indentStack.push(indent + 1);
        continue;
      }

      // for x in range(a[, b[, c]]):
      m = trimmed.match(/^for\s+([a-zA-Z_]\w*)\s+in\s+range\(([^)]+)\)\s*:\s*$/);
      if (m) {
        const v = m[1];
        const args = m[2].split(',').map(s => convertExpr(s.trim()));
        if (args.length === 1) {
          out.push(`${pad}for (let ${v} = 0; ${v} < ${args[0]}; ${v}++) {`);
        } else if (args.length === 2) {
          out.push(`${pad}for (let ${v} = ${args[0]}; ${v} < ${args[1]}; ${v}++) {`);
        } else {
          out.push(`${pad}for (let ${v} = ${args[0]}; ${v} < ${args[1]}; ${v} += ${args[2]}) {`);
        }
        indentStack.push(indent + 1);
        continue;
      }

      // Top-level or first variable assignment
      m = trimmed.match(/^([a-zA-Z_]\w*)\s*=\s*(.+)$/);
      if (m && !trimmed.startsWith('return ')) {
        const varName = m[1];
        const rhs = convertExpr(m[2]);
        if (indent === 0 && !declaredVars.has(varName)) {
          declaredVars.add(varName);
          out.push(`${pad}var ${varName} = ${rhs};`);
        } else {
          out.push(`${pad}${varName} = ${rhs};`);
        }
        continue;
      }

      out.push(`${pad}${convertExpr(trimmed)};`);
    }

    while (indentStack.length > 1) {
      indentStack.pop();
      out.push('}');
    }

    return out.join('\n');
  }

  /**
   * Advance index past a JS string literal or comment if starting at one.
   */
  function skipStringOrComment(src, i) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      return i;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      return Math.min(src.length, i + 2);
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i++;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === quote) return i + 1;
        i++;
      }
      return src.length;
    }
    return -1;
  }

  function findMatchingDelim(src, openIdx, openCh, closeCh) {
    let depth = 0;
    let i = openIdx;
    while (i < src.length) {
      const skipped = skipStringOrComment(src, i);
      if (skipped !== -1) { i = skipped; continue; }
      if (src[i] === openCh) depth++;
      else if (src[i] === closeCh) {
        depth--;
        if (depth === 0) return i;
      }
      i++;
    }
    return -1;
  }

  function isIdentChar(ch) {
    return !!ch && /[a-zA-Z0-9_$]/.test(ch);
  }

  function isPrecededByWord(src, idx, word) {
    let j = idx - 1;
    while (j >= 0 && /\s/.test(src[j])) j--;
    const start = j - word.length + 1;
    if (start < 0) return false;
    if (src.slice(start, j + 1) !== word) return false;
    return !isIdentChar(src[start - 1]);
  }

  function isPrecededByChar(src, idx, ch) {
    let j = idx - 1;
    while (j >= 0 && /\s/.test(src[j])) j--;
    return j >= 0 && src[j] === ch;
  }

  /**
   * Check whether a function body { ... } contains an `await` at its own scope
   * (skipping strings, comments, and nested function bodies).
   */
  function bodyContainsDirectAwait(src, openBrace, closeBrace) {
    let i = openBrace + 1;
    while (i < closeBrace) {
      const skipped = skipStringOrComment(src, i);
      if (skipped !== -1) { i = skipped; continue; }

      // Skip nested function(...) { ... }
      if (src.startsWith('function', i) && !isIdentChar(src[i - 1]) && !isIdentChar(src[i + 8])) {
        const paren = src.indexOf('(', i + 8);
        if (paren !== -1 && paren < closeBrace) {
          const closeParen = findMatchingDelim(src, paren, '(', ')');
          if (closeParen !== -1 && closeParen < closeBrace) {
            let b = closeParen + 1;
            while (b < closeBrace && /\s/.test(src[b])) b++;
            if (src[b] === '{') {
              const endB = findMatchingDelim(src, b, '{', '}');
              if (endB !== -1) { i = endB + 1; continue; }
            }
          }
        }
      }

      // Skip nested arrow (...) => { ... }
      if (src[i] === '(') {
        const closeParen = findMatchingDelim(src, i, '(', ')');
        if (closeParen !== -1 && closeParen < closeBrace) {
          let k = closeParen + 1;
          while (k < closeBrace && /\s/.test(src[k])) k++;
          if (src.startsWith('=>', k)) {
            k += 2;
            while (k < closeBrace && /\s/.test(src[k])) k++;
            if (src[k] === '{') {
              const endB = findMatchingDelim(src, k, '{', '}');
              if (endB !== -1) { i = endB + 1; continue; }
            }
          }
        }
      }

      if (src.startsWith('await', i) && !isIdentChar(src[i - 1]) && !isIdentChar(src[i + 5])) {
        return true;
      }
      i++;
    }
    return false;
  }

  /**
   * Promote ONLY functions whose bodies actually contain `await` to `async`,
   * and await calls to promoted named user functions (iteratively to fixed point).
   * Synchronous helpers (e.g. lire(), arrondir(), moteurs()) remain synchronous!
   */
  function promoteAsyncFunctions(code) {
    const asyncFuncNames = new Set();

    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      const insertAsyncAt = [];

      let i = 0;
      while (i < code.length) {
        const skipped = skipStringOrComment(code, i);
        if (skipped !== -1) { i = skipped; continue; }

        // 1. function [name](...) { ... }
        if (code.startsWith('function', i) && !isIdentChar(code[i - 1]) && !isIdentChar(code[i + 8])) {
          const alreadyAsync = isPrecededByWord(code, i, 'async');
          let k = i + 8;
          while (k < code.length && /\s/.test(code[k])) k++;
          let fnName = '';
          const nameStart = k;
          while (k < code.length && isIdentChar(code[k])) k++;
          if (k > nameStart) fnName = code.slice(nameStart, k);
          while (k < code.length && /\s/.test(code[k])) k++;
          if (code[k] === '(') {
            const closeParen = findMatchingDelim(code, k, '(', ')');
            if (closeParen !== -1) {
              let b = closeParen + 1;
              while (b < code.length && /\s/.test(code[b])) b++;
              if (code[b] === '{') {
                const closeBrace = findMatchingDelim(code, b, '{', '}');
                if (closeBrace !== -1 && bodyContainsDirectAwait(code, b, closeBrace)) {
                  if (!alreadyAsync) {
                    insertAsyncAt.push(i);
                  }
                  if (fnName && !asyncFuncNames.has(fnName)) {
                    asyncFuncNames.add(fnName);
                    changed = true;
                  }
                }
              }
            }
          }
          i += 8;
          continue;
        }

        // 2. (...) => { ... }
        if (code[i] === '(') {
          const closeParen = findMatchingDelim(code, i, '(', ')');
          if (closeParen !== -1) {
            let k = closeParen + 1;
            while (k < code.length && /\s/.test(code[k])) k++;
            if (code.startsWith('=>', k)) {
              const alreadyAsync = isPrecededByWord(code, i, 'async');
              k += 2;
              while (k < code.length && /\s/.test(code[k])) k++;
              if (code[k] === '{') {
                const closeBrace = findMatchingDelim(code, k, '{', '}');
                if (closeBrace !== -1 && !alreadyAsync && bodyContainsDirectAwait(code, k, closeBrace)) {
                  insertAsyncAt.push(i);
                }
              }
            }
          }
        }

        i++;
      }

      if (insertAsyncAt.length > 0) {
        insertAsyncAt.sort((a, b) => b - a);
        for (const pos of insertAsyncAt) {
          code = code.slice(0, pos) + 'async ' + code.slice(pos);
        }
        changed = true;
      }

      // Insert `await ` before calls to any promoted named user functions
      if (asyncFuncNames.size > 0) {
        const insertAwaitAt = [];
        let j = 0;
        while (j < code.length) {
          const skipped = skipStringOrComment(code, j);
          if (skipped !== -1) { j = skipped; continue; }
          if (isIdentChar(code[j]) && !isIdentChar(code[j - 1])) {
            let end = j;
            while (end < code.length && isIdentChar(code[end])) end++;
            const ident = code.slice(j, end);
            if (asyncFuncNames.has(ident)) {
              let after = end;
              while (after < code.length && /\s/.test(code[after])) after++;
              if (
                code[after] === '(' &&
                !isPrecededByChar(code, j, '.') &&
                !isPrecededByWord(code, j, 'function') &&
                !isPrecededByWord(code, j, 'await') &&
                !isPrecededByWord(code, j, 'new')
              ) {
                insertAwaitAt.push(j);
              }
            }
            j = end;
            continue;
          }
          j++;
        }
        if (insertAwaitAt.length > 0) {
          insertAwaitAt.sort((a, b) => b - a);
          for (const pos of insertAwaitAt) {
            code = code.slice(0, pos) + 'await ' + code.slice(pos);
          }
          changed = true;
        }
      }

      if (!changed) break;
    }

    return code;
  }

  /**
   * Transform MakeCode TypeScript / JS into cooperative async JS so
   * basic.pause(), loops, and music.playTone() yield cleanly without blocking 60fps.
   */
  function transformMakeCodeToAsyncJS(source, language = 'ts') {
    let code = source || '';
    if (language === 'py' || (!code.includes('{') && /^\s*def\s+\w+\s*\(/m.test(code))) {
      code = transpilePythonToJS(code);
    }

    // 1. Strip TypeScript type annotations safely
    // Variable annotations: let foo: number = ... -> let foo = ...
    code = code.replace(/\b(let|const|var)\s+([a-zA-Z_$]\w*)\s*:\s*[a-zA-Z0-9_$.\[\]<>| ]+(?=\s*[=;,)])/g, '$1 $2');
    // Function parameter & return type annotations: function f(a: number, b: string): void
    code = code.replace(/(function\s*[a-zA-Z_$]?\w*\s*\()([^)]*)(\))\s*(?::\s*[a-zA-Z0-9_$.\[\]<>| ]+)?/g, (_, pre, params, post) => {
      const cleanParams = params.replace(/([a-zA-Z_$]\w*)\s*\??\s*:\s*[^,)=]+/g, '$1');
      return `${pre}${cleanParams}${post}`;
    });
    // Arrow function params: (x: number, y: number): number =>
    code = code.replace(/\(([^()]*:[a-zA-Z0-9_$.\[\]<>| ]+[^()]*)\)\s*(?::\s*[a-zA-Z0-9_$.\[\]<>| ]+)?\s*=>/g, (_, params) => {
      const cleanParams = params.replace(/([a-zA-Z_$]\w*)\s*\??\s*:\s*[^,)=]+/g, '$1');
      return `(${cleanParams}) =>`;
    });

    // 2. Await cooperative blocking MakeCode calls (avoid double-await)
    code = code.replace(/(?<!await\s+)\b(basic\.(?:pause|showNumber|show_number|showString|show_string|showLeds|show_leds|showIcon|show_icon))\s*\(/g, 'await $1(');
    code = code.replace(/(?<!await\s+)\b(music\.(?:playTone|play_tone|rest|play))\s*\(/g, 'await $1(');
    code = code.replace(/(?<!await\s+)\b(joystickbit\.Vibration_Motor)\s*\(/g, 'await $1(');

    // 3. Inject cooperative yield inside while/for loops so tight loops never hang the browser
    code = code.replace(/\b(while\s*\([^)]*\)\s*\{)/g, '$1 await __yield();');
    code = code.replace(/\b(for\s*\([^)]*\)\s*\{)/g, '$1 await __yield();');

    // 4. Promote ONLY functions that contain await (directly or via async user calls) to async
    code = promoteAsyncFunctions(code);

    return code;
  }

  /**
   * Individual BBC micro:bit V2 Virtual Board Runtime
   */
  class MicrobitRuntime {
    constructor(config, radioBus, onSerialCallback) {
      this.id = config.id;
      this.name = config.name || 'micro:bit';
      this.role = config.role || 'robot'; // 'robot' | 'gamepad' | 'standalone'
      this.radioBus = radioBus;
      this.onSerialCallback = onSerialCallback;

      // Linked physics instance (for robot role) or gamepad state (for gamepad role)
      this.physics = config.physics || null;
      this.gamepadState = config.gamepadState || null;

      // Board Hardware State
      this.state = {
        leds: new Uint8Array(25), // 0..255 brightness per pixel
        brightness: 255,
        btnA: false,
        btnB: false,
        logoPressed: false,
        pinsDigital: {},
        pinsAnalog: { P0: 0, P1: 512, P2: 512 },
        vibrating: false,
        gamepadLed: false,
        neopixels: [0, 0, 0, 0]
      };

      // Execution state
      this.running = false;
      this.paused = false;
      this.runToken = 0;
      this.startTimeMs = 0;
      this.simTimeMs = 0;
      this.radioGroup = 1;
      this.radioPower = 7;
      this.lastRadioPacket = { number: 0, string: '', name: '', value: 0, signal: -55 };

      // Registered handlers
      this.foreverHandlers = [];
      this.buttonHandlers = { A: [], B: [], AB: [] };
      this.logoHandlers = { pressed: [], released: [] };
      this.radioHandlers = { number: [], string: [], value: [] };
      this.gamepadEventHandlers = [];
      this.patrolEventHandlers = [];
      this.irEventHandlers = [];

      // Tempo / Audio
      this.tempoBpm = 120;
      this.lastError = null;
      this.stepResolvers = [];

      if (this.radioBus) this.radioBus.register(this);
    }

    resetHardware() {
      this.state.leds.fill(0);
      this.state.brightness = 255;
      this.state.vibrating = false;
      this.state.gamepadLed = false;
      this.state.neopixels = [0, 0, 0, 0];
      this.radioGroup = 1;
      this.radioPower = 7;
      this.lastError = null;
      this.foreverHandlers = [];
      this.buttonHandlers = { A: [], B: [], AB: [] };
      this.logoHandlers = { pressed: [], released: [] };
      this.radioHandlers = { number: [], string: [], value: [] };
      this.gamepadEventHandlers = [];
      this.patrolEventHandlers = [];
      this.irEventHandlers = [];
      if (this.physics) {
        this.physics.stopMotor(2);
        this.physics.ledLeft = false;
        this.physics.ledRight = false;
        this.physics.neopixels = [0, 0, 0, 0];
      }
      if (global.MicrobitAudio) global.MicrobitAudio.stopTone(this.id);
    }

    stop() {
      this.runToken++;
      this.running = false;
      this.paused = false;
      this._flushSteppers();
      this.resetHardware();
    }

    setPaused(p) {
      this.paused = !!p;
      if (!this.paused) this._flushSteppers();
    }

    stepOnce() {
      this._flushSteppers();
    }

    _flushSteppers() {
      const list = this.stepResolvers.splice(0);
      for (const r of list) r();
    }

    setButton(btn, pressed) {
      if (btn === 'A') {
        const was = this.state.btnA;
        this.state.btnA = !!pressed;
        if (pressed && !was && this.running) {
          if (this.state.btnB) this._fireHandlers(this.buttonHandlers.AB);
          else this._fireHandlers(this.buttonHandlers.A);
        }
      } else if (btn === 'B') {
        const was = this.state.btnB;
        this.state.btnB = !!pressed;
        if (pressed && !was && this.running) {
          if (this.state.btnA) this._fireHandlers(this.buttonHandlers.AB);
          else this._fireHandlers(this.buttonHandlers.B);
        }
      } else if (btn === 'LOGO') {
        const was = this.state.logoPressed;
        this.state.logoPressed = !!pressed;
        if (this.running) {
          if (pressed && !was) this._fireHandlers(this.logoHandlers.pressed);
          if (!pressed && was) this._fireHandlers(this.logoHandlers.released);
        }
      }
    }

    notifyGamepadPinEvent(pinNum, isDown) {
      if (!this.running) return;
      const evType = isDown ? 1 : 2; // Down = 1, Up = 2
      for (const h of this.gamepadEventHandlers) {
        if (h.pin === pinNum && h.event === evType) {
          this._runSafely(h.fn);
        }
      }
    }

    _receiveRadioPacket(packet, txPower) {
      this.lastRadioPacket.signal = -95 + (txPower || 7) * 6;
      if (packet.kind === 'number') {
        this.lastRadioPacket.number = packet.value;
        for (const fn of this.radioHandlers.number) this._runSafely(() => fn(packet.value));
      } else if (packet.kind === 'string') {
        this.lastRadioPacket.string = packet.value;
        for (const fn of this.radioHandlers.string) this._runSafely(() => fn(packet.value));
      } else if (packet.kind === 'value') {
        this.lastRadioPacket.name = packet.name;
        this.lastRadioPacket.value = packet.value;
        for (const fn of this.radioHandlers.value) this._runSafely(() => fn(packet.name, packet.value));
      }
    }

    _fireHandlers(list) {
      for (const fn of list) this._runSafely(fn);
    }

    _runSafely(fn) {
      const token = this.runToken;
      Promise.resolve().then(() => fn()).catch((err) => {
        if (err && err.message === '__ABORT__') return;
        if (token === this.runToken) {
          this.lastError = err ? err.message : String(err);
          this._emitSerial(`[ERR] ${this.lastError}`);
        }
      });
    }

    _emitSerial(msg) {
      if (this.onSerialCallback) this.onSerialCallback(this.id, this.name, String(msg));
    }

    _readDigitalPin(pinNum) {
      // Maqueen IR sensors: P13 = Left, P14 = Right (0 = black line, 1 = white)
      if (this.physics) {
        if (pinNum === 13) return this.physics.irLeft;
        if (pinNum === 14) return this.physics.irRight;
      }
      // Gamepad V4.0 (DFR0536): active-low (0 = pressed, 1 = released)
      if (this.gamepadState) {
        if (pinNum === 5) return this.state.btnA ? 0 : 1;
        if (pinNum === 11) return this.state.btnB ? 0 : 1;
        if (pinNum === 8) return this.gamepadState.btnZ ? 0 : 1;
        if (pinNum === 13) return this.gamepadState.btnC ? 0 : 1; // Red
        if (pinNum === 14) return this.gamepadState.btnD ? 0 : 1; // Green
        if (pinNum === 15) return this.gamepadState.btnE ? 0 : 1; // Blue
        if (pinNum === 16) return this.gamepadState.btnF ? 0 : 1; // Yellow
      }
      return this.state.pinsDigital[pinNum] ?? 1;
    }

    _readAnalogPin(pinNum) {
      if (this.gamepadState) {
        if (pinNum === 1) return Math.round(this.gamepadState.joyX); // 0..1023
        if (pinNum === 2) return Math.round(this.gamepadState.joyY); // 0..1023
      }
      return this.state.pinsAnalog['P' + pinNum] ?? 0;
    }

    _writeDigitalPin(pinNum, val) {
      const v = val ? 1 : 0;
      this.state.pinsDigital[pinNum] = v;
      if (this.physics) {
        if (pinNum === 8) this.physics.ledLeft = v === 1;
        if (pinNum === 12) this.physics.ledRight = v === 1;
      }
      if (this.gamepadState) {
        if (pinNum === 12) {
          this.state.vibrating = v === 1;
          this.state.gamepadLed = v === 1;
          this.gamepadState.vibrating = v === 1;
          this.gamepadState.ledOn = v === 1;
        }
      }
    }

    _drawBitmap(str25) {
      this.state.leds.fill(0);
      for (let i = 0; i < 25 && i < str25.length; i++) {
        this.state.leds[i] = str25[i] === '1' || str25[i] === '#' ? this.state.brightness : 0;
      }
    }

    _drawChar(ch) {
      const glyph = FONT_5X5[(ch || ' ').toUpperCase()] || FONT_5X5[' '];
      this.state.leds.fill(0);
      for (let r = 0; r < 5; r++) {
        const bits = glyph[r];
        for (let c = 0; c < 5; c++) {
          if (bits & (1 << (4 - c))) {
            this.state.leds[r * 5 + c] = this.state.brightness;
          }
        }
      }
    }

    /**
     * Build the MakeCode API sandbox object for this board
     */
    _createApi(token) {
      const self = this;

      const checkAlive = () => {
        if (!self.running || token !== self.runToken) throw new Error('__ABORT__');
      };

      const waitIfPaused = async () => {
        while (self.paused && self.running && token === self.runToken) {
          await new Promise(resolve => {
            self.stepResolvers.push(resolve);
          });
          // Break after a single step if still paused
          if (self.paused) break;
        }
        checkAlive();
      };

      let lastYieldTime = performance.now();
      const __yield = async () => {
        checkAlive();
        if (self.paused) {
          await waitIfPaused();
          return;
        }
        const now = performance.now();
        if (now - lastYieldTime > 4) {
          lastYieldTime = now;
          await new Promise(r => setTimeout(r, 0));
          checkAlive();
        }
      };

      const __pause = async (ms) => {
        checkAlive();
        const dur = Math.max(0, Number(ms) || 0);
        if (dur <= 0) {
          await __yield();
          return;
        }
        const target = performance.now() + dur;
        while (performance.now() < target) {
          checkAlive();
          if (self.paused) {
            await waitIfPaused();
            return;
          }
          const rem = Math.min(20, target - performance.now());
          await new Promise(r => setTimeout(r, Math.max(1, rem)));
        }
        checkAlive();
      };

      // Enums
      const DigitalPin = { P0: 0, P1: 1, P2: 2, P3: 3, P4: 4, P5: 5, P6: 6, P7: 7, P8: 8, P9: 9, P10: 10, P11: 11, P12: 12, P13: 13, P14: 14, P15: 15, P16: 16, P19: 19, P20: 20 };
      const AnalogPin = { ...DigitalPin };
      const AnalogReadWritePin = { ...DigitalPin };
      const TouchPin = { P0: 0, P1: 1, P2: 2 };
      const SerialPin = { ...DigitalPin, USB_TX: 32, USB_RX: 33 };
      const PinPullMode = { PullDown: 0, PullUp: 1, PullNone: 2 };
      const NumberFormat = { Int8LE: 1, UInt8LE: 2, Int16LE: 3, UInt16LE: 4, Int32LE: 5, Int8BE: 6, UInt8BE: 7, Int16BE: 8, UInt16BE: 9, Int32BE: 10, UInt32LE: 11, UInt32BE: 12 };
      const Button = { A: 'A', B: 'B', AB: 'AB' };
      const TouchButtonEvent = { Pressed: 'pressed', Released: 'released', LongPressed: 'pressed', Touched: 'pressed' };
      const Gesture = { Shake: 'shake', LogoUp: 'logoUp', LogoDown: 'logoDown', ScreenUp: 'screenUp', ScreenDown: 'screenDown', TiltLeft: 'tiltLeft', TiltRight: 'tiltRight' };
      const IconNames = {};
      for (const k of Object.keys(ICONS)) IconNames[k] = k;
      const NeoPixelMode = { RGB: 0, RGBW: 1, RGB_RGB: 2 };
      const NeoPixelColors = {
        Red: 0xff0000, Orange: 0xffa500, Yellow: 0xffff00, Green: 0x00ff00,
        Blue: 0x0000ff, Indigo: 0x4b0082, Violet: 0x8a2be2, Purple: 0xff00ff,
        White: 0xffffff, Black: 0x000000
      };
      const PingUnit = { Centimeters: 0, Inches: 1, MicroSeconds: 2 };
      const Note = {
        C: 262, CSharp: 277, D: 294, Eb: 311, E: 330, F: 349, FSharp: 370, G: 392, GSharp: 415, A: 440, Bb: 466, B: 494,
        C3: 131, D3: 147, E3: 165, F3: 175, G3: 196, A3: 220, B3: 247,
        C4: 262, D4: 294, E4: 330, F4: 349, G4: 392, A4: 440, B4: 494,
        C5: 523, D5: 587, E5: 659, F5: 698, G5: 784, A5: 880, B5: 988
      };
      const BeatFraction = { Whole: 1, Half: 0.5, Quarter: 0.25, Eighth: 0.125, Sixteenth: 0.0625, Double: 2, Breve: 4 };
      const Melodies = { Dadadadum: 'dadadadum', Entertainer: 'entertainer', Prelude: 'prelude', Ode: 'ode', PowerUp: 'powerup', PowerDown: 'powerdown', BaDing: 'bading', JumpUp: 'jumpup', JumpDown: 'jumpdown' };

      // basic namespace
      const basic = {
        forever(fn) {
          self.foreverHandlers.push(fn);
          // Spawn fiber immediately (just like MakeCode/CODAL), so forever loops
          // also run even if top-level contains pauses or a while(true) loop
          Promise.resolve().then(() => {
            if (self.running && token === self.runToken) {
              self._spawnForeverLoop(fn, token, __pause);
            }
          });
        },
        async pause(ms) {
          await __pause(ms);
        },
        clearScreen() {
          self.state.leds.fill(0);
        },
        async showLeds(pattern, interval = 400) {
          const clean = String(pattern || '').replace(/[^.#]/g, '');
          self._drawBitmap(clean);
          await __pause(Math.min(interval, 120));
        },
        async showIcon(iconName, interval = 350) {
          const map = ICONS[iconName] || ICONS.Heart;
          self._drawBitmap(map);
          await __pause(Math.min(interval, 100));
        },
        async showString(text, interval = 120) {
          const s = String(text ?? '');
          if (s.length <= 1) {
            self._drawChar(s);
            await __pause(60);
            return;
          }
          for (let i = 0; i < s.length; i++) {
            self._drawChar(s[i]);
            await __pause(Math.min(interval, 140));
          }
        },
        async showNumber(num, interval = 120) {
          const s = String(Math.round(Number(num) * 100) / 100);
          await basic.showString(s, interval);
        }
      };
      basic.clear_screen = basic.clearScreen;
      basic.show_leds = basic.showLeds;
      basic.show_icon = basic.showIcon;
      basic.show_string = basic.showString;
      basic.show_number = basic.showNumber;

      // led namespace
      const led = {
        plot(x, y) {
          if (x >= 0 && x < 5 && y >= 0 && y < 5) self.state.leds[y * 5 + x] = self.state.brightness;
        },
        unplot(x, y) {
          if (x >= 0 && x < 5 && y >= 0 && y < 5) self.state.leds[y * 5 + x] = 0;
        },
        toggle(x, y) {
          if (x >= 0 && x < 5 && y >= 0 && y < 5) self.state.leds[y * 5 + x] = self.state.leds[y * 5 + x] ? 0 : self.state.brightness;
        },
        point(x, y) {
          return x >= 0 && x < 5 && y >= 0 && y < 5 ? self.state.leds[y * 5 + x] > 0 : false;
        },
        plotBrightness(x, y, b) {
          if (x >= 0 && x < 5 && y >= 0 && y < 5) self.state.leds[y * 5 + x] = Math.max(0, Math.min(255, b));
        },
        setBrightness(b) {
          self.state.brightness = Math.max(0, Math.min(255, b));
        },
        brightness() { return self.state.brightness; },
        plotBarGraph(val, high) {
          self.state.leds.fill(0);
          const ratio = Math.max(0, Math.min(1, high ? Math.abs(val) / high : 0));
          const rows = Math.round(ratio * 5);
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < 5; c++) self.state.leds[(4 - r) * 5 + c] = self.state.brightness;
          }
        }
      };
      led.plot_brightness = led.plotBrightness;
      led.set_brightness = led.setBrightness;
      led.plot_bar_graph = led.plotBarGraph;

      // input namespace
      const input = {
        onButtonPressed(btn, fn) {
          if (self.buttonHandlers[btn]) self.buttonHandlers[btn].push(fn);
        },
        buttonIsPressed(btn) {
          if (btn === 'A') return self.state.btnA;
          if (btn === 'B') return self.state.btnB;
          if (btn === 'AB') return self.state.btnA && self.state.btnB;
          return false;
        },
        onLogoEvent(ev, fn) {
          const key = ev === 'released' ? 'released' : 'pressed';
          self.logoHandlers[key].push(fn);
        },
        logoIsPressed() { return self.state.logoPressed; },
        onGesture(_g, _fn) {},
        runningTime() { return Math.round(performance.now() - self.startTimeMs); },
        temperature() { return 24; },
        lightLevel() { return 180; },
        compassHeading() {
          if (self.physics) {
            return Math.round((((self.physics.theta * 180) / Math.PI) % 360 + 360) % 360);
          }
          return 0;
        },
        acceleration(_dim) { return 0; }
      };
      input.on_button_pressed = input.onButtonPressed;
      input.button_is_pressed = input.buttonIsPressed;
      input.on_logo_event = input.onLogoEvent;
      input.logo_is_pressed = input.logoIsPressed;
      input.running_time = input.runningTime;

      // pins namespace
      const pins = {
        digitalReadPin(pin) { return self._readDigitalPin(pin); },
        digitalWritePin(pin, val) { self._writeDigitalPin(pin, val); },
        analogReadPin(pin) { return self._readAnalogPin(pin); },
        analogWritePin(pin, val) {
          self.state.pinsAnalog['P' + pin] = Math.max(0, Math.min(1023, val));
          self._writeDigitalPin(pin, val > 512 ? 1 : 0);
        },
        setPull(_pin, _pull) {},
        servoWritePin(pin, angle) {
          if (self.physics && pin === 1) self.physics.servo1 = angle;
          if (self.physics && pin === 2) self.physics.servo2 = angle;
        },
        analogPitch(freq, ms) {
          if (global.MicrobitAudio) global.MicrobitAudio.playTone(self.id, freq, ms);
        },
        createBuffer(len) { return new Uint8Array(len); },
        i2cWriteBuffer(addr, buf) {
          if (addr === 0x10 && self.physics && buf.length >= 2) {
            const reg = buf[0];
            if (reg === 0x00 && buf.length >= 3) self.physics.setMotor(0, buf[1], buf[2]);
            else if (reg === 0x02 && buf.length >= 3) self.physics.setMotor(1, buf[1], buf[2]);
            else if (reg === 0x14) self.physics.servo1 = buf[1];
            else if (reg === 0x15) self.physics.servo2 = buf[1];
          }
        },
        i2cWriteNumber(_addr, _val, _fmt) {},
        i2cReadNumber(_addr, _fmt) { return 0; },
        i2cReadBuffer(_addr, len) { return new Uint8Array(len); }
      };
      pins.digital_read_pin = pins.digitalReadPin;
      pins.digital_write_pin = pins.digitalWritePin;
      pins.analog_read_pin = pins.analogReadPin;
      pins.analog_write_pin = pins.analogWritePin;
      pins.set_pull = pins.setPull;
      pins.servo_write_pin = pins.servoWritePin;

      // radio namespace (connected to shared VirtualRadioBus!)
      const radio = {
        setGroup(g) { self.radioGroup = Math.max(0, Math.min(255, Math.round(g || 0))); },
        setTransmitPower(p) { self.radioPower = Math.max(0, Math.min(7, Math.round(p || 7))); },
        sendNumber(val) {
          if (self.radioBus) self.radioBus.broadcast(self, { kind: 'number', value: Number(val) });
        },
        sendString(str) {
          if (self.radioBus) self.radioBus.broadcast(self, { kind: 'string', value: String(str ?? '') });
        },
        sendValue(name, val) {
          if (self.radioBus) self.radioBus.broadcast(self, { kind: 'value', name: String(name ?? ''), value: Number(val) });
        },
        onReceivedNumber(fn) { self.radioHandlers.number.push(fn); },
        onReceivedString(fn) { self.radioHandlers.string.push(fn); },
        onReceivedValue(fn) { self.radioHandlers.value.push(fn); },
        receivedPacket(_prop) { return self.lastRadioPacket.signal; }
      };
      radio.set_group = radio.setGroup;
      radio.set_transmit_power = radio.setTransmitPower;
      radio.send_number = radio.sendNumber;
      radio.send_string = radio.sendString;
      radio.send_value = radio.sendValue;
      radio.on_received_number = radio.onReceivedNumber;
      radio.on_received_string = radio.onReceivedString;
      radio.on_received_value = radio.onReceivedValue;

      // music namespace
      const music = {
        beat(fraction = 1) { return Math.round((60000 / self.tempoBpm) * (fraction || 1)); },
        setTempo(bpm) { self.tempoBpm = Math.max(40, Math.min(400, bpm || 120)); },
        setVolume(v) { if (global.MicrobitAudio) global.MicrobitAudio.setVolume((v || 128) / 255); },
        ringTone(freq) { if (global.MicrobitAudio) global.MicrobitAudio.ringTone(self.id, freq); },
        async playTone(freq, ms) {
          const dur = ms || music.beat(0.5);
          if (global.MicrobitAudio) global.MicrobitAudio.playTone(self.id, freq, dur);
          await __pause(dur);
        },
        async rest(ms) {
          if (global.MicrobitAudio) global.MicrobitAudio.stopTone(self.id);
          await __pause(ms || music.beat(0.5));
        },
        stopAllSounds() { if (global.MicrobitAudio) global.MicrobitAudio.stopTone(self.id); },
        tonePlayable(freq, dur) { return { freq, dur }; },
        async play(playable) {
          if (playable && playable.freq) await music.playTone(playable.freq, playable.dur);
        },
        startMelody(melody) {
          const seq = melody === 'powerup' ? [330, 440, 587, 784] : [523, 659, 784];
          (async () => {
            for (const f of seq) {
              if (!self.running || token !== self.runToken) return;
              if (global.MicrobitAudio) global.MicrobitAudio.playTone(self.id, f, 110);
              await __pause(120);
            }
          })().catch(() => {});
        }
      };
      music.play_tone = music.playTone;
      music.ring_tone = music.ringTone;
      music.stop_all_sounds = music.stopAllSounds;
      music.set_tempo = music.setTempo;
      music.start_melody = music.startMelody;

      // serial namespace
      const serial = {
        writeLine(s) { self._emitSerial(String(s ?? '')); },
        writeString(s) { self._emitSerial(String(s ?? '')); },
        writeNumber(n) { self._emitSerial(String(n)); },
        writeValue(name, val) { self._emitSerial(`${name}: ${val}`); }
      };
      serial.write_line = serial.writeLine;
      serial.write_string = serial.writeString;
      serial.write_number = serial.writeNumber;
      serial.write_value = serial.writeValue;

      // neopixel namespace (controls Maqueen's 4 underglow RGB LEDs on P15!)
      const neopixel = {
        colors(c) { return c || 0; },
        rgb(r, g, b) {
          return ((Math.max(0, Math.min(255, Math.round(r))) << 16) |
                  (Math.max(0, Math.min(255, Math.round(g))) << 8) |
                  Math.max(0, Math.min(255, Math.round(b))));
        },
        hsl(h, s, l) {
          h = ((h % 360) + 360) % 360 / 360;
          s = Math.max(0, Math.min(100, s)) / 100;
          l = Math.max(0, Math.min(100, l)) / 100;
          const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1; if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
          };
          const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
          const p = 2 * l - q;
          return neopixel.rgb(hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255);
        },
        create(_pin, numLeds = 4, _mode = 0) {
          const count = Math.max(1, Math.min(16, numLeds || 4));
          const buf = new Array(count).fill(0);
          let brightness = 255;
          const apply = () => {
            const scale = brightness / 255;
            for (let i = 0; i < 4; i++) {
              const c = buf[i] || 0;
              const r = Math.round(((c >> 16) & 0xff) * scale);
              const g = Math.round(((c >> 8) & 0xff) * scale);
              const b = Math.round((c & 0xff) * scale);
              const packed = (r << 16) | (g << 8) | b;
              self.state.neopixels[i] = packed;
              if (self.physics) self.physics.neopixels[i] = packed;
            }
          };
          const strip = {
            showColor(rgb) { buf.fill(rgb || 0); apply(); },
            setPixelColor(idx, rgb) { if (idx >= 0 && idx < count) buf[idx] = rgb || 0; },
            showRainbow(startHue = 1, endHue = 360) {
              for (let i = 0; i < count; i++) {
                const h = startHue + ((endHue - startHue) * i) / Math.max(1, count - 1);
                buf[i] = neopixel.hsl(h, 100, 50);
              }
              apply();
            },
            rotate(offset = 1) {
              const step = ((offset % count) + count) % count;
              for (let s = 0; s < step; s++) buf.unshift(buf.pop());
            },
            shift(offset = 1) {
              if (offset > 0) { buf.pop(); buf.unshift(0); }
              else { buf.shift(); buf.push(0); }
            },
            setBrightness(b) { brightness = Math.max(0, Math.min(255, b)); },
            clear() { buf.fill(0); },
            show() { apply(); }
          };
          strip.show_color = strip.showColor;
          strip.set_pixel_color = strip.setPixelColor;
          strip.show_rainbow = strip.showRainbow;
          strip.set_brightness = strip.setBrightness;
          return strip;
        }
      };

      // DFRobot/pxt-maqueen EXACT API (verified from maqueen.ts)
      const maqueen = {
        Motors: { M1: 0, M2: 1, All: 2, M_1: 0, M_2: 1, ALL: 2 },
        Dir: { CW: 0x0, CCW: 0x1 },
        Patrol: { PatrolLeft: 13, PatrolRight: 14, PATROL_LEFT: 13, PATROL_RIGHT: 14 },
        Patrol1: { PatrolLeft: 0x10, PatrolRight: 0x20 },
        Voltage: { High: 0x01, Low: 0x00 },
        LED: { LEDLeft: 8, LEDRight: 12, LED_LEFT: 8, LED_RIGHT: 12 },
        LEDswitch: { turnOn: 0x01, turnOff: 0x00, TURN_ON: 0x01, TURN_OFF: 0x00 },
        Servos: { S1: 0, S2: 1 },
        motorRun(index, direction, speed) {
          if (self.physics) self.physics.setMotor(index, direction, speed);
        },
        motorStop(motors) {
          if (self.physics) self.physics.stopMotor(motors);
        },
        readPatrol(patrol) {
          if (!self.physics) return 1;
          if (patrol === 13) return self.physics.irLeft;
          if (patrol === 14) return self.physics.irRight;
          return 1;
        },
        Ultrasonic(unit = 0) {
          if (!self.physics) return 500;
          const cm = self.physics.ultrasonicCm;
          if (unit === 1) return Math.round(cm / 2.54);
          return cm;
        },
        writeLED(ledPin, state) {
          if (!self.physics) return;
          if (ledPin === 8) self.physics.ledLeft = !!state;
          if (ledPin === 12) self.physics.ledRight = !!state;
        },
        servoRun(index, angle) {
          if (!self.physics) return;
          const a = Math.max(0, Math.min(180, Number(angle) || 90));
          if (index === 0) self.physics.servo1 = a;
          if (index === 1) self.physics.servo2 = a;
        },
        ltEvent(patrol1, voltage, fn) {
          self.patrolEventHandlers.push({ patrol1, voltage, fn, lastMatched: false });
        },
        IR_read() { return 0; },
        IR_read_version() { return 'ROB0148-EN'; },
        IR_callbackUser(fn) { self.irEventHandlers.push(fn); }
      };
      // Python snake_case aliases for pxt-maqueen
      maqueen.motor_run = maqueen.motorRun;
      maqueen.motor_stop = maqueen.motorStop;
      maqueen.read_patrol = maqueen.readPatrol;
      maqueen.ultrasonic = maqueen.Ultrasonic;
      maqueen.write_led = maqueen.writeLED;
      maqueen.servo_run = maqueen.servoRun;

      // DFRobot Gamepad V4.0 (DFR0536) & pxt-gamePad API
      const GamerBitPin = {
        P0: 0, P1: 1, P2: 2, P5: 5, P8: 8, P11: 11, P12: 12,
        P13: 13, P14: 14, P15: 15, P16: 16
      };
      const GamerBitEvent = { Down: 1, Up: 2, Click: 1 };
      const Vibrator = { V1: 1, V0: 0 };
      const Led = { ON: 1, OFF: 0 };

      const gamePad = {
        GamerBitPin,
        GamerBitEvent,
        Vibrator,
        Led,
        keyState(pin) {
          return self._readDigitalPin(pin) === 0;
        },
        onEvent(pin, event, fn) {
          self.gamepadEventHandlers.push({ pin, event, fn });
        },
        vibratorMotor(state) {
          self._writeDigitalPin(12, state ? 1 : 0);
        },
        led(state) {
          self._writeDigitalPin(12, state ? 1 : 0);
        },
        joystickX() {
          return self._readAnalogPin(1);
        },
        joystickY() {
          return self._readAnalogPin(2);
        }
      };
      gamePad.key_state = gamePad.keyState;
      gamePad.on_event = gamePad.onEvent;
      gamePad.vibrator_motor = gamePad.vibratorMotor;

      // ELECFREAKS joystickbit compatibility namespace
      const RockerType = { X: 1, Y: 2 };
      const ButtonType = { down: 1, up: 2 };
      const JoystickBitPin = { P12: 12, P13: 13, P14: 14, P15: 15, P16: 16 };
      const joystickbit = {
        RockerType,
        ButtonType,
        JoystickBitPin,
        initJoystickBit() {},
        getRockerValue(axis) {
          return axis === 1 ? self._readAnalogPin(1) : self._readAnalogPin(2);
        },
        getButton(pin) {
          return self._readDigitalPin(pin) === 0;
        },
        onButtonEvent(pin, ev, fn) {
          self.gamepadEventHandlers.push({ pin, event: ev, fn });
        },
        async Vibration_Motor(ms) {
          self._writeDigitalPin(12, 1);
          await __pause(ms || 150);
          self._writeDigitalPin(12, 0);
        }
      };

      const control = {
        inBackground(fn) { self._runSafely(fn); },
        waitMicros(_us) {},
        millis() { return input.runningTime(); }
      };

      // Extend Math with MakeCode helpers
      const MakeCodeMath = Object.create(Math);
      MakeCodeMath.map = (val, fromLow, fromHigh, toLow, toHigh) => {
        if (fromHigh === fromLow) return toLow;
        return ((val - fromLow) * (toHigh - toLow)) / (fromHigh - fromLow) + toLow;
      };
      MakeCodeMath.constrain = (val, low, high) => Math.max(low, Math.min(high, val));
      MakeCodeMath.idiv = (a, b) => Math.trunc(a / b);

      const randint = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

      return {
        basic, led, input, pins, radio, music, serial, neopixel,
        maqueen, gamePad, joystickbit, control,
        DigitalPin, AnalogPin, AnalogReadWritePin, TouchPin, SerialPin, PinPullMode, NumberFormat,
        Button, TouchButtonEvent, Gesture, IconNames,
        NeoPixelMode, NeoPixelColors, PingUnit, Note, BeatFraction, Melodies,
        GamerBitPin, GamerBitEvent, Vibrator, Led, RockerType, ButtonType, JoystickBitPin,
        Math: MakeCodeMath, randint,
        __pause, __yield
      };
    }

    /**
     * Compile and launch MakeCode TS/JS/Python program on this virtual micro:bit
     */
    start(sourceCode, language = 'ts') {
      this.stop();
      const token = ++this.runToken;
      this.running = true;
      this.paused = false;
      this.startTimeMs = performance.now();
      this.lastError = null;

      let jsCode;
      try {
        jsCode = transformMakeCodeToAsyncJS(sourceCode, language);
      } catch (err) {
        this.lastError = 'Erreur de transpilation : ' + err.message;
        this._emitSerial(`[ERR] ${this.lastError}`);
        return { ok: false, error: this.lastError };
      }

      const api = this._createApi(token);
      const paramNames = Object.keys(api);
      const paramValues = Object.values(api);

      let runner;
      try {
        // Wrap in async function so top-level pauses & declarations work identically to MakeCode "on start"
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        runner = new AsyncFunction(...paramNames, jsCode);
      } catch (err) {
        this.lastError = 'Erreur de syntaxe : ' + err.message;
        this._emitSerial(`[ERR] ${this.lastError}`);
        return { ok: false, error: this.lastError };
      }

      // Execute top-level ("on start"); basic.forever loops spawn immediately upon registration
      runner(...paramValues)
        .then(() => {
          if (!this.running || token !== this.runToken) return;
          if (this.patrolEventHandlers.length) {
            this._spawnPatrolPoller(token, api.__pause);
          }
        })
        .catch((err) => {
          if (err && err.message === '__ABORT__') return;
          if (token === this.runToken) {
            this.lastError = err ? err.message : String(err);
            this._emitSerial(`[ERR] ${this.lastError}`);
          }
        });

      return { ok: true, transpiledJs: jsCode };
    }

    _spawnForeverLoop(fn, token, __pause) {
      const loop = async () => {
        while (this.running && token === this.runToken) {
          try {
            await fn();
          } catch (err) {
            if (err && err.message === '__ABORT__') return;
            this.lastError = err ? err.message : String(err);
            this._emitSerial(`[ERR] ${this.lastError}`);
            return;
          }
          // MakeCode fiber yields ~15-20ms per forever iteration
          try {
            await __pause(16);
          } catch (_) {
            return;
          }
        }
      };
      loop();
    }

    _spawnPatrolPoller(token, __pause) {
      const poll = async () => {
        while (this.running && token === this.runToken) {
          if (this.physics) {
            for (const h of this.patrolEventHandlers) {
              const cur = h.patrol1 === 0x10 ? this.physics.irLeft : this.physics.irRight;
              const matched = (cur === h.voltage);
              if (matched && !h.lastMatched) {
                this._runSafely(h.fn);
              }
              h.lastMatched = matched;
            }
          }
          try { await __pause(25); } catch (_) { return; }
        }
      };
      poll();
    }
  }

  global.VirtualRadioBus = VirtualRadioBus;
  global.MicrobitRuntime = MicrobitRuntime;
  global.transformMakeCodeToAsyncJS = transformMakeCodeToAsyncJS;
})(window);
