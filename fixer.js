(() => {
  "use strict";

  class UserError extends Error {}
  const damaged = () => new UserError("This zip file looks damaged.");
  const tooBig = () => new UserError("This project is too big to open here.");
  const unsupported = () => new UserError("This app cannot open a zip packed this way.");
  const zip64 = () => new UserError("This app cannot open ZIP64 files.");
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const encode = text => new TextEncoder().encode(text);
  const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const copy = bytes => new Uint8Array(bytes); // Buffer.slice in Node would share storage.

  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }

  const crcTable = Uint32Array.from({length: 256}, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n;
  });

  function crc(bytes) {
    let n = -1;
    for (let i = 0; i < bytes.length; i++) n = crcTable[(n ^ bytes[i]) & 255] ^ (n >>> 8);
    return (n ^ -1) >>> 0;
  }

  async function inflate(bytes, size, format) {
    // Feed small pieces so even a highly compressed file can be stopped early.
    let pos = 0;
    const input = new ReadableStream({
      pull(controller) {
        if (pos >= bytes.length) return controller.close();
        const step = Math.min(32768, Math.max(256, Math.ceil(size / 1024)));
        controller.enqueue(bytes.subarray(pos, pos + step));
        pos += step;
      }
    });
    const reader = input.pipeThrough(new DecompressionStream(format)).getReader();
    const out = new Uint8Array(size);
    let at = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (at + value.length > size) {
        await reader.cancel();
        throw damaged();
      }
      out.set(value, at);
      at += value.length;
    }
    if (at !== size) throw damaged();
    return out;
  }

  async function deflate(bytes, format) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function decodeName(bytes, flags) {
    try {
      return utf8.decode(bytes);
    } catch {
      if (flags & 2048) throw damaged();
      // Preserve distinct legacy bytes without guessing a regional code page.
      return Array.from(bytes, b => String.fromCharCode(b)).join("");
    }
  }

  function checkPacking(flags, method) {
    if (flags & 1) throw new UserError("Please choose a zip without a password.");
    if (method !== 0 && method !== 8) throw unsupported();
  }

  function readZip(bytes) {
    if (bytes.length > 200_000_000) throw tooBig();
    const data = view(bytes);
    const u16 = at => data.getUint16(at, true);
    const u32 = at => data.getUint32(at, true);
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557)) {
      if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
      end--;
    }
    if (end < Math.max(0, bytes.length - 65557)) {
      if (bytes.length >= 2 && u16(0) === 0x4b50) throw damaged();
      throw new UserError("Please choose a zip file.");
    }
    const count = u16(end + 10), start = u32(end + 16), length = u32(end + 12);
    if ((end >= 20 && u32(end - 20) === 0x07064b50) ||
        [0, 2, 4, 6].some(i => u16(end + 4 + i) === 65535) ||
        start === 0xffffffff || length === 0xffffffff) throw zip64();
    if (count > 5000 || u16(end + 8) > 5000) throw tooBig();
    if (u32(end + 4) || u16(end + 8) !== count) throw unsupported();
    if (start + length !== end) throw damaged();

    const entries = [], names = new Set();
    let at = start, total = 0;
    for (let i = 0; i < count; i++) {
      if (at + 46 > end || u32(at) !== 0x02014b50) throw damaged();
      const flags = u16(at + 8), method = u16(at + 10), checksum = u32(at + 16);
      const packed = u32(at + 20), size = u32(at + 24), local = u32(at + 42);
      const n = u16(at + 28), next = at + 46 + n + u16(at + 30) + u16(at + 32);
      if ([packed, size, local].includes(0xffffffff) || u16(at + 34) === 65535) throw zip64();
      checkPacking(flags, method);
      if (u16(at + 34)) throw unsupported();
      total += size;
      if (total > 500_000_000) throw tooBig();
      if (!n || next > end || local + 30 > start || u32(local) !== 0x04034b50) throw damaged();
      const raw = bytes.subarray(at + 46, at + 46 + n);
      const name = decodeName(raw, flags);
      if (names.has(name) || name.includes("\0")) throw damaged();
      names.add(name);

      const body = local + 30 + n + u16(local + 28);
      let limit = body + packed;
      checkPacking(u16(local + 6), u16(local + 8));
      if (u32(local + 18) === 0xffffffff || u32(local + 22) === 0xffffffff) throw zip64();
      if (limit > start || (method === 0 && size !== packed) ||
          u16(local + 6) !== flags || u16(local + 8) !== method || u16(local + 26) !== n ||
          raw.some((b, j) => b !== bytes[local + 30 + j])) throw damaged();
      const matches = p => u32(p) === checksum && u32(p + 4) === packed && u32(p + 8) === size;
      if (flags & 8) {
        if ([checksum, packed, size].some((value, j) => {
          const field = u32(local + 14 + j * 4);
          return field !== 0 && field !== value;
        })) throw damaged();
        if (limit + 12 > start) throw damaged();
        if (!matches(limit) && u32(limit) === 0x08074b50) limit += 4;
        if (limit + 12 > start || !matches(limit)) throw damaged();
        limit += 12;
      } else if (!matches(local + 14)) throw damaged();
      entries.push({name, flags, method, checksum, size, local, limit,
        header: bytes.subarray(local, body), directory: bytes.subarray(at, next),
        packed: bytes.subarray(body, body + packed)});
      at = next;
    }
    if (at !== end) throw damaged();
    let previous = 0;
    for (const entry of [...entries].sort((a, b) => a.local - b.local)) {
      if (entry.local < previous) throw damaged();
      previous = entry.limit;
    }
    if (!entries.some(e => /\.tex$/i.test(e.name))) throw new UserError("This zip has no .tex file.");
    return {entries, tail: bytes.subarray(end)};
  }

  function writeZip(entries, tail) {
    const local = [], directory = [];
    let offset = 0;
    for (const e of entries) {
      const header = copy(e.header), record = copy(e.directory);
      // The two headers share the fields starting at the general flags.
      for (const [d, p] of [[view(header), 6], [view(record), 8]]) {
        d.setUint16(p, e.flags & ~8, true);
        d.setUint16(p + 2, e.method, true);
        d.setUint32(p + 8, e.checksum, true);
        d.setUint32(p + 12, e.packed.length, true);
        d.setUint32(p + 16, e.size, true);
      }
      view(record).setUint32(42, offset, true);
      local.push(header, e.packed);
      directory.push(record);
      offset += header.length + e.packed.length;
    }
    const end = copy(tail);
    view(end).setUint32(16, offset, true);
    return join([...local, ...directory, end]);
  }

  const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const widthOut = 1500;
  const transparent = "This picture has see-through areas.";
  const otherPng = "This type of PNG is not supported yet.";

  function chunk(type, body) {
    const bytes = new Uint8Array(body.length + 12);
    view(bytes).setUint32(0, body.length);
    bytes.set(encode(type), 4);
    bytes.set(body, 8);
    view(bytes).setUint32(bytes.length - 4, crc(bytes.subarray(4, -4)));
    return bytes;
  }

  function readPng(bytes, info) {
    if (signature.some((v, i) => bytes[i] !== v)) throw damaged();
    const d = view(bytes), colors = [], parts = [];
    let w, h, channels, density, endedPixels = false, x = 2835, y = 2835;
    const seen = new Set();
    for (let at = 8; at + 12 <= bytes.length;) {
      const size = d.getUint32(at), p = at + 8, end = p + size;
      if (end + 4 > bytes.length || crc(bytes.subarray(at + 4, end)) !== d.getUint32(end)) throw damaged();
      const type = String.fromCharCode(...bytes.subarray(at + 4, p));
      const body = bytes.subarray(p, end);
      if (!/^[A-Za-z]{4}$/.test(type)) throw damaged();
      if (parts.length && type !== "IDAT") endedPixels = true;
      if (type === "IHDR") {
        if (at !== 8 || size !== 13) throw damaged();
        w = d.getUint32(p);
        h = d.getUint32(p + 4);
        if (!w || !h) throw damaged();
        info.detail = w + " x " + h + " pixels";
        if (w * h > 80_000_000) return "This picture has more than 80 million pixels.";
        if (body[8] !== 8 || ![2, 6].includes(body[9]) || body[10] || body[11] || body[12]) return otherPng;
        channels = body[9] === 2 ? 3 : 4;
      } else if (!w) throw damaged();
      else if (type === "tRNS") return transparent;
      else if (type === "acTL") return "Animated pictures are left alone.";
      else if (type === "pHYs") {
        if (density || size !== 9 || body[8] > 1 || parts.length) throw damaged();
        density = true;
        const a = d.getUint32(p), b = d.getUint32(p + 4);
        if (!a || !b) throw damaged();
        if (body[8]) {
          x = a;
          y = b;
        } else y = x * b / a;
      } else if (["gAMA", "cHRM", "sRGB", "iCCP"].includes(type)) {
        const expected = {gAMA: 4, cHRM: 32, sRGB: 1}[type];
        if (parts.length || seen.has(type) || !size || (expected && size !== expected)) throw damaged();
        seen.add(type);
        colors.push(bytes.subarray(at, end + 4));
      } else if (type === "IDAT") {
        if (endedPixels) throw damaged();
        parts.push(body);
      } else if (type === "IEND") {
        if (size || !parts.length || end + 4 !== bytes.length) throw damaged();
        return {w, h, channels, x, y, colors, parts};
      } else if (type !== "PLTE" && !(bytes[at + 4] & 32)) return otherPng;
      at = end + 4;
    }
    throw damaged();
  }

  function paeth(a, b, c) {
    const da = Math.abs(b - c), db = Math.abs(a - c), dc = Math.abs(a + b - 2 * c);
    return da <= db && da <= dc ? a : db <= dc ? b : c;
  }

  async function unfilter(raw, stride, channels) {
    for (let row = 0; row < raw.length; row += stride) {
      const filter = raw[row];
      if (filter > 4) throw damaged();
      if (filter === 2 && row) {
        for (let i = row + 1; i < row + stride; i++) raw[i] += raw[i - stride];
      } else if (filter !== 0 && filter !== 2) {
        for (let i = row + 1; i < row + stride; i++) {
          const left = i > row + channels ? raw[i - channels] : 0;
          const above = row ? raw[i - stride] : 0;
          if (filter === 1) raw[i] += left;
          if (filter === 3) raw[i] += (left + above) >> 1;
          if (filter === 4) {
            const corner = row && i > row + channels ? raw[i - stride - channels] : 0;
            raw[i] += paeth(left, above, corner);
          }
        }
      }
      if (channels === 4) {
        for (let i = row + 4; i < row + stride; i += 4) if (raw[i] !== 255) return false;
      }
      if (row % (stride * 512) === 0) await pause();
    }
    return true;
  }

  async function resize(raw, w, h, channels, heightOut) {
    // Use a common integer grid. Each output pixel spans w by h units,
    // and each source pixel spans widthOut by heightOut units.
    const stride = w * channels + 1, area = w * h, half = Math.floor(area / 2);
    const out = new Uint8Array((widthOut * 3 + 1) * heightOut);
    const above = new Uint8Array(widthOut * 3);
    let pos = 0;
    for (let y = 0; y < heightOut; y++) {
      const top = y * h, bottom = top + h;
      out[pos++] = 2; // Up filter
      for (let x = 0; x < widthOut; x++) {
        const left = x * w, right = left + w;
        let r = 0, g = 0, b = 0;
        for (let j = Math.floor(top / heightOut); j * heightOut < bottom; j++) {
          const dy = Math.min(bottom, (j + 1) * heightOut) - Math.max(top, j * heightOut);
          for (let i = Math.floor(left / widthOut); i * widthOut < right; i++) {
            const dx = Math.min(right, (i + 1) * widthOut) - Math.max(left, i * widthOut);
            const weight = dx * dy, src = j * stride + 1 + i * channels;
            r += raw[src] * weight;
            g += raw[src + 1] * weight;
            b += raw[src + 2] * weight;
          }
        }
        r = Math.floor((r + half) / area);
        g = Math.floor((g + half) / area);
        b = Math.floor((b + half) / area);
        const k = x * 3;
        out[pos++] = r - above[k];
        out[pos++] = g - above[k + 1];
        out[pos++] = b - above[k + 2];
        above[k] = r;
        above[k + 1] = g;
        above[k + 2] = b;
      }
      if (y % 128 === 0) await pause();
    }
    return out;
  }

  async function picture(bytes, info) {
    let png, raw, height;
    try {
      png = readPng(bytes, info);
      if (typeof png === "string") return png;
      const {w, h, channels, parts} = png;
      if (w <= widthOut) return "This picture is already small enough.";
      if (h * widthOut < w) return "This picture is too flat to make smaller.";
      const scaled = h * widthOut;
      height = Math.round(scaled / w);
      if (100 * Math.abs(height * w - scaled) > scaled) {
        return "Making this picture smaller would change its shape.";
      }
      const stride = w * channels + 1;
      raw = await inflate(join(parts), h * stride, "deflate");
      if (!await unfilter(raw, stride, channels)) return transparent;
    } catch {
      return "This picture looks damaged.";
    }
    const {w, h, channels, colors, x, y} = png;
    const head = new Uint8Array(13), density = new Uint8Array(9);
    view(head).setUint32(0, widthOut);
    view(head).setUint32(4, height);
    head.set([8, 2], 8);
    view(density).setUint32(0, Math.max(1, Math.round(x * widthOut / w)));
    view(density).setUint32(4, Math.max(1, Math.round(y * widthOut / w)));
    density[8] = 1;
    const filtered = await resize(raw, w, h, channels, height);
    const packed = await deflate(filtered, "deflate");
    return join([signature, chunk("IHDR", head), ...colors, chunk("pHYs", density),
      chunk("IDAT", packed), chunk("IEND", new Uint8Array())]);
  }

  // Python treats a leading byte order mark as text, not whitespace.
  const space = /[\p{White_Space}\x1c-\x1f]+/u;
  const number = /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|inf(?:inity)?|nan)$/i;
  function numbers(line, comma) {
    const values = comma ? line.split(",", 3) : line.split(space, 4).filter(Boolean);
    if (values.length !== 2) return null;
    for (let i = 0; i < 2; i++) {
      if (values[i].includes("\ufeff")) return null;
      const v = values[i].replaceAll("\x85", " ").trim().replace(/(\d)_(?=\d)/g, "$1");
      if (!number.test(v)) return null;
      values[i] = /inf/i.test(v) ? (v.startsWith("-") ? -Infinity : Infinity) : Number(v);
    }
    return values;
  }

  function thin(bytes, info) {
    let text;
    try {
      text = utf8.decode(bytes);
    } catch {
      return "This file is not readable as UTF-8 text.";
    }
    const invalid = "This file needs two columns of numbers sorted by the first column.";
    // Count first so we only need to keep the selected lines in memory.
    const lines = /[^\r\n\v\f\x1c-\x1e\x85\u2028\u2029]+/g;
    const blank = /^[\p{White_Space}\x1c-\x1f]*$/u;
    const gap = "This table has gaps or missing values that could change the line.";
    let count = 0, first, end;
    for (const match of text.matchAll(lines)) {
      const line = match[0];
      if (blank.test(line)) continue;
      if (end !== undefined && match.index !== end) return gap;
      end = match.index + line.length;
      end += text.startsWith("\r\n", end) ? 2 : 1;
      first ??= line;
      count++;
    }
    if (!first) return invalid;
    const comma = first.includes(","), header = !numbers(first, comma);
    if (header) count--;
    if (!count) return invalid;
    const keep = header ? [first] : [];
    let previous = -Infinity, i = 0, stretch = 1, low, high;
    for (const [line] of text.matchAll(lines)) {
      if (blank.test(line)) continue;
      if (header && first !== undefined) {
        first = undefined;
        continue;
      }
      const pair = numbers(line, comma);
      if (pair && !pair.every(Number.isFinite)) return gap;
      if (!pair || previous > pair[0]) return invalid;
      previous = pair[0];
      if (count > 1200) {
        const y = pair[1];
        if (!low || y < low.y) low = {i, y, line};
        if (!high || y > high.y) high = {i, y, line};
        if (i === 0) keep.push(line);
        if (i + 1 === Math.floor(stretch * count / 599)) {
          if (low.i > high.i) [low, high] = [high, low];
          if (low.i !== 0) keep.push(low.line);
          if (high.i !== low.i) keep.push(high.line);
          if (i === count - 1 && high.i !== i) keep.push(line);
          low = high = null;
          stretch++;
        }
      }
      i++;
    }
    info.detail = count.toLocaleString("en-US") + " points";
    if (count <= 1200) return "This table already has 1,200 points or fewer.";
    return encode(keep.join("\n") + "\n");
  }

  const dataName = /\.(dat|csv|txt)$/i;

  // Keep small picture replacements only while the chosen input is still in use.
  const previews = new WeakMap();

  async function processZip(bytes, selected, onProgress) {
    const {entries, tail} = readZip(bytes);
    const files = [], changed = [];
    const count = entries.filter(e => !e.name.endsWith("/")).length;
    const cache = selected ? previews.get(bytes) : new Map();
    let cachedSize = 0;
    let total = 0;
    for (const e of entries) {
      const {name, size} = e;
      let data;
      try {
        data = e.method === 0 ? e.packed : await inflate(e.packed, size, "deflate-raw");
      } catch {
        throw damaged();
      }
      if (crc(data) !== e.checksum) throw damaged();
      if (name.endsWith("/")) continue;
      total += size;
      const kind = dataName.test(name) ? "data" : /\.(png|jpe?g|pdf|eps)$/i.test(name) ? "picture" : "other";
      const info = {name, kind, size, saving: 0, detail: "", reason: "", canFix: false, suggested: false};
      if (!selected || selected.has(name)) {
        let result;
        if (/\.png$/i.test(name)) {
          const saved = cache?.get(name);
          result = saved?.checksum === e.checksum ? saved.result : await picture(data, info);
        } else if (kind === "data") result = thin(data, info);
        else if (kind === "picture") info.reason = "Not changed by this app yet.";
        if (typeof result === "string") info.reason = result;
        else if (result && result.length >= size) info.reason = "The new file would not be smaller.";
        else if (result) {
          info.canFix = true;
          info.saving = size - result.length;
          if (kind === "picture") {
            if (!selected && cachedSize + result.length <= 32_000_000) {
              cache.set(name, {checksum: e.checksum, result});
              cachedSize += result.length;
            }
            info.suggested = true;
            info.reason = "Make this picture 1,500 pixels wide.";
          } else info.reason = "Keep up to 1,200 points, including the highs and lows.";
          if (selected) {
            e.packed = await deflate(result, "deflate-raw");
            e.method = 8;
            e.size = result.length;
            e.checksum = crc(result);
            changed.push({name, before: size, after: e.size});
          }
        }
      }
      files.push(info);
      onProgress?.(files.length, count, name);
      await pause();
    }
    if (selected) return {zip: writeZip(entries, tail), changed};
    previews.set(bytes, cache);
    return {files, total};
  }

  globalThis.Fixer = {
    UserError,
    inspect: (bytes, onProgress) => processZip(bytes, null, onProgress),
    fix: (bytes, names, onProgress) => processZip(bytes, new Set(names), onProgress)
  };
})();
